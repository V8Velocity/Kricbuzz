import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Logger } from 'pino';
import { WebSocket, WebSocketServer } from 'ws';
import {
  WS_CLOSE_CODES,
  WsClientEventSchema,
  WsErrorEventSchema,
  WsHelloEventSchema,
  WsPongEventSchema,
  WsQuerySchema,
  type WsServerEvent,
} from '@krikbuzz/shared';
import type { AppDatabase } from '../db/client.js';
import { getMatchById } from '../services/matchService.js';

interface TrackedSocket extends WebSocket {
  isAlive: boolean;
  matchId?: string;
}

export interface WebSocketHubOptions {
  server: HttpServer;
  db: AppDatabase;
  allowedOrigins: string[];
  logger: Logger;
  heartbeatMs?: number;
}

export class WebSocketHub {
  private readonly wss: WebSocketServer;
  private readonly rooms = new Map<string, Set<TrackedSocket>>();
  private readonly heartbeatTimer: NodeJS.Timeout;

  constructor(private readonly options: WebSocketHubOptions) {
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

  public broadcast(matchId: string, event: WsServerEvent): void {
    const sockets = this.rooms.get(matchId);
    if (!sockets || sockets.size === 0) {
      return;
    }
    const serialized = JSON.stringify(event);
    for (const socket of sockets) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(serialized);
      }
    }
  }

  public async close(): Promise<void> {
    clearInterval(this.heartbeatTimer);
    this.options.server.off('upgrade', this.handleUpgrade);

    for (const client of this.wss.clients) {
      client.close(WS_CLOSE_CODES.GOING_AWAY, 'Server shutting down');
    }

    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
    this.rooms.clear();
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
      this.safeSend(socket, errorFrame);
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
        this.safeSend(socket, errorFrame);
        socket.close(WS_CLOSE_CODES.MATCH_NOT_FOUND, 'Match not found');
        return;
      }

      socket.matchId = matchId;
      let room = this.rooms.get(matchId);
      if (!room) {
        room = new Set<TrackedSocket>();
        this.rooms.set(matchId, room);
      }
      room.add(socket);

      socket.on('close', () => {
        this.detachSocket(socket);
      });
      socket.on('error', (err) => {
        this.options.logger.warn({ err: err.message, matchId }, 'WebSocket client error');
        this.detachSocket(socket);
      });
      socket.on('message', (raw) => {
        this.handleClientMessage(socket, raw.toString());
      });

      const hello = WsHelloEventSchema.parse({
        type: 'hello',
        matchId: match.id,
        edition: match.currentEdition,
        lastSeq: match.lastSeq,
        since,
        nextPrediction: match.nextPrediction,
        serverTime: new Date().toISOString(),
      });
      this.safeSend(socket, hello);
    } catch (err) {
      this.options.logger.error(
        { err: err instanceof Error ? err.message : String(err), matchId },
        'Failed to initialize WebSocket connection',
      );
      const errorFrame = WsErrorEventSchema.parse({
        type: 'error',
        code: 'INTERNAL_ERROR',
        message: 'Unable to initialize match stream.',
        retryable: true,
        serverTime: new Date().toISOString(),
      });
      this.safeSend(socket, errorFrame);
      socket.close(1011, 'Internal server error');
    }
  }

  private handleClientMessage(socket: TrackedSocket, rawText: string): void {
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
        this.safeSend(socket, pong);
      }
    } catch {
      // Ignore malformed client frames without disrupting the stream.
    }
  }

  private detachSocket(socket: TrackedSocket): void {
    const matchId = socket.matchId;
    if (!matchId) {
      return;
    }
    const room = this.rooms.get(matchId);
    if (!room) {
      return;
    }
    room.delete(socket);
    if (room.size === 0) {
      this.rooms.delete(matchId);
    }
  }

  private safeSend(socket: WebSocket, event: WsServerEvent): void {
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
      // Non-browser native clients (Node ws, tests, CLI) omit Origin.
      return true;
    }

    if (this.options.allowedOrigins.includes(origin)) {
      return true;
    }

    // Also allow same-host origin automatically when proxied or served on ephemeral test ports.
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
