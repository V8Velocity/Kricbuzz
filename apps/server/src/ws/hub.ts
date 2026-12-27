import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { and, asc, eq, gt, lte } from 'drizzle-orm';
import type { Logger } from 'pino';
import { WebSocket, WebSocketServer } from 'ws';
import {
  WS_CLOSE_CODES,
  WsBallEventSchema,
  WsClientEventSchema,
  WsErrorEventSchema,
  WsHelloEventSchema,
  WsPongEventSchema,
  WsQuerySchema,
  type WsBallEvent,
  type WsServerEvent,
} from '@krikbuzz/shared';
import type { AppDatabase } from '../db/client.js';
import { deliveries, matches } from '../db/schema.js';
import { getMatchById } from '../services/matchService.js';

interface TrackedSocket extends WebSocket {
  isAlive: boolean;
}

type SessionMode = 'buffering' | 'live' | 'closed';

interface ClientSession {
  socket: TrackedSocket;
  matchId: string;
  mode: SessionMode;
  lastSentSeq: number;
  buffer: WsServerEvent[];
  sendQueue: string[];
  drainingSendQueue: boolean;
  replaying: boolean;
}

export interface WebSocketHubMetrics {
  activeConnections: number;
  slowConsumerCloses: number;
  gapRepairs: number;
}

export interface WebSocketHubOptions {
  server: HttpServer;
  db: AppDatabase;
  allowedOrigins: string[];
  logger: Logger;
  heartbeatMs?: number;
  /** Maximum deliveries read per PostgreSQL replay batch. Default: 100. */
  replayBatchSize?: number;
  /** Maximum buffered live events allowed while replaying before closing with 4008. Default: 500. */
  maxBufferEvents?: number;
  /** Maximum serialized frames queued per connection before closing with 4008. Default: 512. */
  maxSendQueueSize?: number;
  /** Maximum socket.bufferedAmount in bytes before closing with 4008. Default: 2 MiB. */
  maxBufferedBytes?: number;
  /**
   * Optional test-only hook invoked AFTER registering the socket in buffering mode and reading H,
   * right BEFORE querying PostgreSQL for (since, H]. Enables deterministic replay-race verification.
   */
  onBeforeReplayQuery?: (info: {
    matchId: string;
    since: number;
    highWaterSeq: number;
  }) => Promise<void>;
}

const DEFAULT_REPLAY_BATCH_SIZE = 100;
const DEFAULT_MAX_BUFFER_EVENTS = 500;
const DEFAULT_MAX_SEND_QUEUE_SIZE = 512;
const DEFAULT_MAX_BUFFERED_BYTES = 2 * 1024 * 1024;

function deliveryRowToWsBallEvent(row: typeof deliveries.$inferSelect): WsBallEvent {
  return WsBallEventSchema.parse({
    type: 'ball',
    matchId: row.matchId,
    seq: row.seq,
    edition: row.edition,
    innings: row.innings,
    over: row.over,
    ballInOver: row.ballInOver,
    deliveryInOver: row.deliveryInOver,
    legalBall: row.legalBall,
    outcome: {
      runsBat: row.runsBat,
      runsExtra: row.runsExtra,
      runsTotal: row.runsTotal,
      extraType: row.extraType,
      isWicket: row.isWicket,
      wicketType: row.wicketType,
      dismissedPlayerId: row.dismissedPlayerId,
      isBoundary: row.isBoundary,
      boundaryType: row.boundaryType,
      isFreeHit: row.isFreeHit,
      outcomeCode: row.outcomeCode,
    },
    commentaryText: row.commentaryText,
    commentarySource: row.commentarySource,
    snapshot: row.snapshot,
    serverTime: row.createdAt.toISOString(),
  });
}

export class WebSocketHub {
  private readonly wss: WebSocketServer;
  private readonly rooms = new Map<string, Set<ClientSession>>();
  private readonly socketToSession = new Map<TrackedSocket, ClientSession>();
  private readonly heartbeatTimer: NodeJS.Timeout;
  private readonly replayBatchSize: number;
  private readonly maxBufferEvents: number;
  private readonly maxSendQueueSize: number;
  private readonly maxBufferedBytes: number;
  private slowConsumerCloses = 0;
  private gapRepairs = 0;

  constructor(private readonly options: WebSocketHubOptions) {
    this.replayBatchSize = options.replayBatchSize ?? DEFAULT_REPLAY_BATCH_SIZE;
    this.maxBufferEvents = options.maxBufferEvents ?? DEFAULT_MAX_BUFFER_EVENTS;
    this.maxSendQueueSize = options.maxSendQueueSize ?? DEFAULT_MAX_SEND_QUEUE_SIZE;
    this.maxBufferedBytes = options.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;

    this.wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

    options.server.on('upgrade', this.handleUpgrade);
    this.wss.on('connection', (socket, req) => {
      void this.handleConnection(socket as TrackedSocket, req);
    });

    const intervalMs = options.heartbeatMs ?? 30_000;
    this.heartbeatTimer = setInterval(() => {
      for (const client of this.wss.clients) {
        const tracked = client as TrackedSocket;
        if (!tracked.isAlive) {
          tracked.terminate();
          continue;
        }
        tracked.isAlive = false;
        tracked.ping();
      }
    }, intervalMs);
    this.heartbeatTimer.unref();
  }

  public getConnectionCount(matchId?: string): number {
    if (matchId) {
      return this.rooms.get(matchId)?.size ?? 0;
    }
    return this.wss.clients.size;
  }

  public getMetrics(): WebSocketHubMetrics {
    return {
      activeConnections: this.wss.clients.size,
      slowConsumerCloses: this.slowConsumerCloses,
      gapRepairs: this.gapRepairs,
    };
  }

  /**
   * Publishes a committed match event to all sockets subscribed to matchId.
   * - Buffering sockets collect the event in session.buffer (closed with 4008 if bounded buffer overflows).
   * - Live sockets receive balls strictly in contiguous order (auto-repairing any gap from PostgreSQL
   *   and discarding duplicates); non-ball events (commentary, chat, leaderboard, summary) pass
   *   directly without touching the delivery sequence cursor.
   */
  public broadcast(matchId: string, event: WsServerEvent): void {
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) {
      return;
    }

    for (const session of Array.from(room)) {
      if (session.mode === 'closed' || session.socket.readyState !== WebSocket.OPEN) {
        continue;
      }

      if (session.mode === 'buffering') {
        if (session.buffer.length >= this.maxBufferEvents) {
          this.closeOverloadedSession(session, 'Replay buffer limit exceeded; reconnect to resume');
          continue;
        }
        session.buffer.push(event);
        continue;
      }

      // Live mode
      if (event.type === 'ball') {
        if (event.seq <= session.lastSentSeq) {
          // Deduplicate repeated deliveries
          continue;
        }
        if (event.seq > session.lastSentSeq + 1) {
          // Gap detected in live stream: never skip a ball! Switch back to buffering and repair from DB.
          session.mode = 'buffering';
          session.buffer.push(event);
          if (!session.replaying) {
            void this.drainBufferAndSwitchToLive(session);
          }
          continue;
        }

        session.lastSentSeq = event.seq;
        this.enqueueEvent(session, event);
      } else {
        // Non-ball events stay strictly outside the delivery cursor
        this.enqueueEvent(session, event);
      }
    }
  }

  public async close(): Promise<void> {
    clearInterval(this.heartbeatTimer);
    this.options.server.off('upgrade', this.handleUpgrade);

    for (const session of Array.from(this.socketToSession.values())) {
      session.mode = 'closed';
      session.sendQueue.length = 0;
      session.buffer.length = 0;
    }

    for (const client of this.wss.clients) {
      client.close(WS_CLOSE_CODES.GOING_AWAY, 'Server shutting down');
    }

    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
    this.rooms.clear();
    this.socketToSession.clear();
  }

  private readonly handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    const url = this.parseRequestUrl(req);
    if (!url || url.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (!this.isOriginAllowed(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.wss.emit('connection', ws, req);
    });
  };

  private async handleConnection(socket: TrackedSocket, req: IncomingMessage): Promise<void> {
    socket.isAlive = true;
    socket.on('pong', () => {
      socket.isAlive = true;
    });

    const url = this.parseRequestUrl(req);
    const parsedQuery = WsQuerySchema.safeParse({
      matchId: url?.searchParams.get('matchId') ?? undefined,
      since: url?.searchParams.get('since') ?? undefined,
    });

    if (!parsedQuery.success) {
      const errorFrame = WsErrorEventSchema.parse({
        type: 'error',
        code: 'VALIDATION_ERROR',
        message:
          'Invalid WebSocket query parameters. Expected ?matchId=<id>&since=<non-negative-int>.',
        retryable: false,
        serverTime: new Date().toISOString(),
      });
      this.sendRawImmediate(socket, errorFrame);
      socket.close(WS_CLOSE_CODES.INVALID_PARAMS, 'Invalid query parameters');
      return;
    }

    const { matchId, since } = parsedQuery.data;

    try {
      const match = await getMatchById(this.options.db, matchId);
      if (!match) {
        const errorFrame = WsErrorEventSchema.parse({
          type: 'error',
          code: 'NOT_FOUND',
          message: `Match "${matchId}" was not found.`,
          retryable: false,
          serverTime: new Date().toISOString(),
        });
        this.sendRawImmediate(socket, errorFrame);
        socket.close(WS_CLOSE_CODES.MATCH_NOT_FOUND, 'Match not found');
        return;
      }

      if (socket.readyState !== WebSocket.OPEN) {
        return;
      }

      // STEP 1: Register socket in BUFFERING mode BEFORE reading the committed high-water seq H.
      // This explicitly closes the replay race: every live event committed during DB replay is buffered.
      const session: ClientSession = {
        socket,
        matchId,
        mode: 'buffering',
        lastSentSeq: since,
        buffer: [],
        sendQueue: [],
        drainingSendQueue: false,
        replaying: true,
      };

      let room = this.rooms.get(matchId);
      if (!room) {
        room = new Set<ClientSession>();
        this.rooms.set(matchId, room);
      }
      room.add(session);
      this.socketToSession.set(socket, session);

      socket.on('close', () => {
        this.detachSession(session);
      });
      socket.on('error', (err) => {
        this.options.logger.warn({ err: err.message, matchId }, 'WebSocket client error');
        this.detachSession(session);
      });
      socket.on('message', (raw) => {
        this.handleClientMessage(session, raw.toString());
      });

      // STEP 2: Read authoritative committed high-water sequence H from PostgreSQL.
      const [hwRow] = await this.options.db
        .select({ lastSeq: matches.lastSeq })
        .from(matches)
        .where(eq(matches.id, matchId))
        .limit(1);

      if (this.isSessionClosed(session)) {
        return;
      }

      const highWaterSeq = hwRow?.lastSeq ?? match.lastSeq;

      const hello = WsHelloEventSchema.parse({
        type: 'hello',
        matchId: match.id,
        edition: match.currentEdition,
        lastSeq: highWaterSeq,
        since,
        nextPrediction: match.nextPrediction,
        serverTime: new Date().toISOString(),
      });
      this.enqueueEvent(session, hello);

      if (this.options.onBeforeReplayQuery) {
        await this.options.onBeforeReplayQuery({ matchId, since, highWaterSeq });
        if (this.isSessionClosed(session)) {
          return;
        }
      }

      // STEP 3: Replay (since, H] ascending in bounded PostgreSQL batches, sending each ball individually.
      if (highWaterSeq > since) {
        await this.replayRangeFromDb(session, since, highWaterSeq);
      }

      // STEP 4: Flush buffered events above H in order, repair any gap from PostgreSQL,
      // and switch atomically to live mode.
      await this.drainBufferAndSwitchToLive(session);
    } catch (err) {
      this.options.logger.error(
        { err: err instanceof Error ? err.message : String(err), matchId },
        'Failed to initialize WebSocket connection',
      );
      const existing = this.socketToSession.get(socket);
      if (existing) {
        this.detachSession(existing);
      }
      const errorFrame = WsErrorEventSchema.parse({
        type: 'error',
        code: 'INTERNAL_ERROR',
        message: 'Unable to initialize match stream.',
        retryable: true,
        serverTime: new Date().toISOString(),
      });
      this.sendRawImmediate(socket, errorFrame);
      socket.close(1011, 'Internal server error');
    }
  }

  /**
   * Reads deliveries strictly in (afterSeq, upToSeq] ascending in bounded batches
   * and enqueues each ball individually while advancing session.lastSentSeq.
   */
  private async replayRangeFromDb(
    session: ClientSession,
    afterSeq: number,
    upToSeq: number,
  ): Promise<void> {
    let cursor = Math.max(afterSeq, session.lastSentSeq);

    while (cursor < upToSeq) {
      if (this.isSessionClosed(session)) {
        return;
      }

      const batch = await this.options.db
        .select()
        .from(deliveries)
        .where(
          and(
            eq(deliveries.matchId, session.matchId),
            gt(deliveries.seq, cursor),
            lte(deliveries.seq, upToSeq),
          ),
        )
        .orderBy(asc(deliveries.seq))
        .limit(this.replayBatchSize);

      if (this.isSessionClosed(session)) {
        return;
      }

      if (batch.length === 0) {
        break;
      }

      for (const row of batch) {
        if (this.isSessionClosed(session)) {
          return;
        }
        if (row.seq <= session.lastSentSeq) {
          continue;
        }
        const ballEvent = deliveryRowToWsBallEvent(row);
        session.lastSentSeq = row.seq;
        this.enqueueEvent(session, ballEvent);
        cursor = row.seq;
      }
    }
  }

  /**
   * Drains buffered live events above H, deduplicates by seq, fetches any missing seq gap from
   * PostgreSQL, and switches atomically to live mode once session.buffer is empty.
   */
  private async drainBufferAndSwitchToLive(session: ClientSession): Promise<void> {
    session.replaying = true;
    try {
      while (!this.isSessionClosed(session) && session.mode === 'buffering') {
        if (session.buffer.length === 0) {
          // Atomic switch in single-threaded JS turn: no await between empty check and mode change.
          session.mode = 'live';
          return;
        }

        const drained = session.buffer.splice(0, session.buffer.length);
        const ballEvents: WsBallEvent[] = [];
        const nonBallEvents: WsServerEvent[] = [];

        for (const ev of drained) {
          if (ev.type === 'ball') {
            ballEvents.push(ev);
          } else {
            nonBallEvents.push(ev);
          }
        }

        ballEvents.sort((a, b) => a.seq - b.seq);

        for (const ball of ballEvents) {
          if (this.isSessionClosed(session)) {
            return;
          }
          if (ball.seq <= session.lastSentSeq) {
            continue;
          }
          if (ball.seq > session.lastSentSeq + 1) {
            this.gapRepairs += 1;
            await this.replayRangeFromDb(session, session.lastSentSeq, ball.seq - 1);
            if (this.isSessionClosed(session)) {
              return;
            }
          }
          if (ball.seq > session.lastSentSeq) {
            session.lastSentSeq = ball.seq;
            this.enqueueEvent(session, ball);
          }
        }

        for (const ev of nonBallEvents) {
          if (this.isSessionClosed(session)) {
            return;
          }
          this.enqueueEvent(session, ev);
        }
      }
    } finally {
      session.replaying = false;
    }
  }

  private isSessionClosed(session: ClientSession): boolean {
    return session.mode === 'closed' || session.socket.readyState !== WebSocket.OPEN;
  }

  private enqueueEvent(session: ClientSession, event: WsServerEvent): void {
    if (session.mode === 'closed' || session.socket.readyState !== WebSocket.OPEN) {
      return;
    }

    if (
      session.sendQueue.length >= this.maxSendQueueSize ||
      session.socket.bufferedAmount > this.maxBufferedBytes
    ) {
      this.closeOverloadedSession(session, 'Client send queue exceeded bound; reconnect to resume');
      return;
    }

    session.sendQueue.push(JSON.stringify(event));
    this.pumpSendQueue(session);
  }

  private pumpSendQueue(session: ClientSession): void {
    if (
      session.drainingSendQueue ||
      session.mode === 'closed' ||
      session.socket.readyState !== WebSocket.OPEN
    ) {
      return;
    }

    const nextFrame = session.sendQueue.shift();
    if (nextFrame === undefined) {
      return;
    }

    session.drainingSendQueue = true;
    session.socket.send(nextFrame, (err) => {
      session.drainingSendQueue = false;
      if (err) {
        this.options.logger.warn(
          { err: err.message, matchId: session.matchId },
          'WebSocket frame write failed; detaching session',
        );
        this.detachSession(session);
        return;
      }
      if (session.sendQueue.length > 0) {
        this.pumpSendQueue(session);
      }
    });
  }

  private closeOverloadedSession(session: ClientSession, reason: string): void {
    if (session.mode === 'closed') {
      return;
    }
    this.slowConsumerCloses += 1;
    this.options.logger.warn(
      {
        matchId: session.matchId,
        queueLength: session.sendQueue.length,
        bufferLength: session.buffer.length,
        bufferedAmount: session.socket.bufferedAmount,
      },
      'Closing slow WebSocket consumer with retryable code 4008',
    );
    this.detachSession(session);
    try {
      session.socket.close(WS_CLOSE_CODES.SLOW_CONSUMER_RETRY, reason);
    } catch {
      session.socket.terminate();
    }
  }

  private handleClientMessage(session: ClientSession, rawText: string): void {
    try {
      const parsedJson = JSON.parse(rawText) as unknown;
      const parsed = WsClientEventSchema.safeParse(parsedJson);
      if (!parsed.success) {
        return;
      }
      if (parsed.data.type === 'ping') {
        const pong = WsPongEventSchema.parse({
          type: 'pong',
          serverTime: new Date().toISOString(),
        });
        this.enqueueEvent(session, pong);
      }
    } catch {
      // Ignore malformed client frames without disrupting the stream.
    }
  }

  private detachSession(session: ClientSession): void {
    session.mode = 'closed';
    session.sendQueue.length = 0;
    session.buffer.length = 0;
    this.socketToSession.delete(session.socket);

    const room = this.rooms.get(session.matchId);
    if (!room) {
      return;
    }
    room.delete(session);
    if (room.size === 0) {
      this.rooms.delete(session.matchId);
    }
  }

  private sendRawImmediate(socket: WebSocket, event: WsServerEvent): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(event));
    }
  }

  private parseRequestUrl(req: IncomingMessage): URL | null {
    try {
      const host = req.headers.host ?? 'localhost';
      return new URL(req.url ?? '/', `http://${host}`);
    } catch {
      return null;
    }
  }

  private isOriginAllowed(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (!origin) {
      return true;
    }

    if (this.options.allowedOrigins.includes(origin)) {
      return true;
    }

    try {
      const originUrl = new URL(origin);
      const hostHeader = req.headers.host;
      if (hostHeader && originUrl.host === hostHeader) {
        return true;
      }
    } catch {
      return false;
    }

    return false;
  }
}
