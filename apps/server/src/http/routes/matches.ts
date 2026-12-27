import { and, asc, desc, eq, gt, lt, lte } from 'drizzle-orm';
import { Router } from 'express';
import {
  AppError,
  AskRequestSchema,
  BallsQuerySchema,
  BallsResponseSchema,
  ChatListResponseSchema,
  CreateChatRequestSchema,
  CreateChatResponseSchema,
  CreatePredictionRequestSchema,
  CreatePredictionResponseSchema,
  formatCompletedOvers,
  LeaderboardResponseSchema,
  MatchDetailResponseSchema,
  MatchScorecardResponseSchema,
  MatchesListResponseSchema,
  MyPredictionsResponseSchema,
  SimulateRequestSchema,
  SimulateResponseSchema,
  WsChatEventSchema,
  type WsServerEvent,
} from '@krikbuzz/shared';
import type { ServerEnv } from '../../config/env.js';
import type { AppDatabase } from '../../db/client.js';
import { chatMessages, deliveries, innings } from '../../db/schema.js';
import { createLlmAdapter, type LlmAdapter } from '../../lib/llmAdapter.js';
import type { RealtimePublisher } from '../../lib/realtimeBus.js';
import type { RedisHandle } from '../../lib/redis.js';
import {
  advanceMatchDelivery,
  dispatchCommittedBallEvent,
} from '../../services/deliveryService.js';
import { answerMatchQuestion } from '../../services/askService.js';
import {
  generateAndStoreInningsHighlights,
  listEditionHighlights,
} from '../../services/highlightsService.js';
import { getMatchById, listMatches } from '../../services/matchService.js';
import { moderateChatMessage } from '../../services/moderationService.js';
import {
  dispatchLeaderboardUpdate,
  getEditionLeaderboard,
  listUserMatchPredictions,
  submitPredictionSerialized,
} from '../../services/predictionService.js';
import {
  createOptionalAuthMiddleware,
  createRequireAuthMiddleware,
  requireRole,
} from '../middleware/auth.js';
import { createSlidingWindowRateLimiter, getClientIp } from '../middleware/rateLimit.js';

export interface MatchesRouterOptions {
  db: AppDatabase;
  redis: RedisHandle;
  env: ServerEnv;
  rateLimitNamespace: string;
  publisher?: RealtimePublisher;
  llm?: LlmAdapter;
  localBroadcast?: (matchId: string, event: WsServerEvent) => void;
}

function readMatchId(param: string | string[] | undefined): string {
  const raw = Array.isArray(param) ? param[0] : param;
  const trimmed = raw?.trim();
  if (!trimmed) {
    throw new AppError('VALIDATION_ERROR', 'Match id is required.');
  }
  return trimmed;
}

export function createMatchesRouter(options: MatchesRouterOptions): Router {
  const { db, redis, env, rateLimitNamespace, publisher, localBroadcast } = options;
  const llm = options.llm ?? createLlmAdapter(env);
  const router = Router();
  const optionalAuth = createOptionalAuthMiddleware(db);
  const requireAuth = createRequireAuthMiddleware(db);

  const askQuotaLimiter = createSlidingWindowRateLimiter({
    prefix: `${rateLimitNamespace}:ask`,
    windowMs: env.ASK_QUOTA_WINDOW_MS,
    maxRequests: env.ASK_QUOTA_MAX,
    message: 'Ask the match quota exceeded. Please try again shortly.',
    redis,
    keyExtractor: (req) => (req.auth ? `user:${req.auth.user.id}` : `ip:${getClientIp(req)}`),
  });

  // Sliding window: 5 messages per user per match in 10 seconds across API replicas
  const chatRateLimiter = createSlidingWindowRateLimiter({
    prefix: `${rateLimitNamespace}:chat`,
    windowMs: 10_000,
    maxRequests: 5,
    message: 'Chat rate limit reached (max 5 messages per 10 seconds). Please wait a moment.',
    redis,
    keyExtractor: (req) => `user:${req.auth!.user.id}:match:${readMatchId(req.params.id)}`,
  });

  // --- Public Read Endpoints (no auth wall) ---

  router.get('/matches', async (_req, res, next) => {
    try {
      const items = await listMatches(db);
      const payload = MatchesListResponseSchema.parse({ matches: items });
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  });

  router.get('/matches/:id', async (req, res, next) => {
    try {
      const matchId = req.params.id?.trim();
      if (!matchId) {
        throw new AppError('VALIDATION_ERROR', 'Match id is required.');
      }

      const match = await getMatchById(db, matchId);
      if (!match) {
        throw new AppError('NOT_FOUND', `Match "${matchId}" was not found.`);
      }

      const payload = MatchDetailResponseSchema.parse({ match });
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  });

  router.get('/matches/:id/scorecard', async (req, res, next) => {
    try {
      const matchId = readMatchId(req.params.id);
      const match = await getMatchById(db, matchId);
      if (!match) {
        throw new AppError('NOT_FOUND', `Match "${matchId}" was not found.`);
      }

      const rawEdition = req.query.edition;
      const edition =
        rawEdition !== undefined && String(rawEdition).trim().length > 0
          ? Number(rawEdition)
          : match.currentEdition;

      if (!Number.isInteger(edition) || edition < 1) {
        throw new AppError('VALIDATION_ERROR', 'Edition must be a positive integer.');
      }

      const rows = await db
        .select()
        .from(innings)
        .where(and(eq(innings.matchId, matchId), eq(innings.edition, edition)))
        .orderBy(asc(innings.inningsNumber));

      const payload = MatchScorecardResponseSchema.parse({
        matchId: match.id,
        edition,
        lastSeq: match.lastSeq,
        innings: rows.map((row) => ({
          inningsNumber: row.inningsNumber,
          battingTeamCode: row.battingTeamCode,
          bowlingTeamCode: row.bowlingTeamCode,
          runs: row.runs,
          wickets: row.wickets,
          legalBalls: row.legalBalls,
          oversDisplay: formatCompletedOvers(row.legalBalls),
          targetRuns: row.targetRuns,
          status: row.status,
          strikerId: row.strikerId,
          nonStrikerId: row.nonStrikerId,
          bowlerId: row.bowlerId,
          extras: {
            wide: row.extrasWide,
            noBall: row.extrasNoBall,
            bye: row.extrasBye,
            legBye: row.extrasLegBye,
            total: row.extrasWide + row.extrasNoBall + row.extrasBye + row.extrasLegBye,
          },
          batting: row.scorecard.batting,
          bowling: row.scorecard.bowling,
          fallOfWickets: row.scorecard.fallOfWickets,
          overs: row.scorecard.overs,
        })),
      });

      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  });

  router.get('/matches/:id/highlights', async (req, res, next) => {
    try {
      const matchId = readMatchId(req.params.id);
      const match = await getMatchById(db, matchId);
      if (!match) {
        throw new AppError('NOT_FOUND', `Match "${matchId}" was not found.`);
      }
      const rawEdition = req.query.edition;
      const edition =
        rawEdition !== undefined && String(rawEdition).trim().length > 0
          ? Number(rawEdition)
          : match.currentEdition;

      const items = await listEditionHighlights(db, match.id, edition);
      res.status(200).json({ matchId: match.id, edition, highlights: items });
    } catch (err) {
      next(err);
    }
  });

  router.get('/matches/:id/balls', async (req, res, next) => {
    try {
      const matchId = req.params.id?.trim();
      if (!matchId) {
        throw new AppError('VALIDATION_ERROR', 'Match id is required.');
      }

      const query = BallsQuerySchema.parse({
        since: req.query.since,
        until: req.query.until,
      });

      const match = await getMatchById(db, matchId);
      if (!match) {
        throw new AppError('NOT_FOUND', `Match "${matchId}" was not found.`);
      }

      const conditions = [eq(deliveries.matchId, matchId), gt(deliveries.seq, query.since)];
      if (query.until !== undefined) {
        conditions.push(lte(deliveries.seq, query.until));
      }

      const rows = await db
        .select()
        .from(deliveries)
        .where(and(...conditions))
        .orderBy(asc(deliveries.seq));

      const balls = rows.map((row) => ({
        id: row.id,
        matchId: row.matchId,
        seq: row.seq,
        edition: row.edition,
        innings: row.innings,
        over: row.over,
        ballInOver: row.ballInOver,
        deliveryInOver: row.deliveryInOver,
        legalBall: row.legalBall,
        strikerId: row.strikerId,
        nonStrikerId: row.nonStrikerId,
        bowlerId: row.bowlerId,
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
        createdAt: row.createdAt.toISOString(),
      }));

      const payload = BallsResponseSchema.parse({ balls });
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  });

  router.get('/matches/:id/leaderboard', async (req, res, next) => {
    try {
      const matchId = req.params.id?.trim();
      if (!matchId) {
        throw new AppError('VALIDATION_ERROR', 'Match id is required.');
      }

      const match = await getMatchById(db, matchId);
      if (!match) {
        throw new AppError('NOT_FOUND', `Match "${matchId}" was not found.`);
      }

      const rawEdition = req.query.edition;
      const edition =
        rawEdition !== undefined && String(rawEdition).trim().length > 0
          ? Number(rawEdition)
          : match.currentEdition;

      if (!Number.isInteger(edition) || edition < 1) {
        throw new AppError('VALIDATION_ERROR', 'Edition must be a positive integer.');
      }

      const entries = await getEditionLeaderboard(db, matchId, edition);

      const payload = LeaderboardResponseSchema.parse({
        matchId: match.id,
        edition,
        entries,
      });
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  });

  router.get('/matches/:id/chat', async (req, res, next) => {
    try {
      const matchId = req.params.id?.trim();
      if (!matchId) {
        throw new AppError('VALIDATION_ERROR', 'Match id is required.');
      }

      const match = await getMatchById(db, matchId);
      if (!match) {
        throw new AppError('NOT_FOUND', `Match "${matchId}" was not found.`);
      }

      const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : 50;
      const limit = Number.isInteger(rawLimit) && rawLimit >= 1 && rawLimit <= 100 ? rawLimit : 50;
      const rawBefore = typeof req.query.before === 'string' ? req.query.before.trim() : '';
      const beforeDate = rawBefore ? new Date(rawBefore) : null;
      if (beforeDate && Number.isNaN(beforeDate.getTime())) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Query parameter "before" must be a valid ISO timestamp.',
        );
      }

      const conditions = [
        eq(chatMessages.matchId, matchId),
        eq(chatMessages.moderationStatus, 'approved'),
      ];
      if (beforeDate) {
        conditions.push(lt(chatMessages.createdAt, beforeDate));
      }

      const rows = await db
        .select({
          id: chatMessages.id,
          matchId: chatMessages.matchId,
          userId: chatMessages.userId,
          authorName: chatMessages.authorName,
          text: chatMessages.text,
          createdAt: chatMessages.createdAt,
        })
        .from(chatMessages)
        .where(and(...conditions))
        .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
        .limit(limit);

      const messages = rows.reverse().map((row) => ({
        id: row.id,
        matchId: row.matchId,
        userId: row.userId,
        authorName: row.authorName,
        text: row.text,
        createdAt: row.createdAt.toISOString(),
      }));

      const payload = ChatListResponseSchema.parse({
        matchId: match.id,
        messages,
      });
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  });

  // --- Authenticated Fan or Admin Endpoints ---

  router.get(
    '/matches/:id/predictions/me',
    requireAuth,
    requireRole('fan', 'admin'),
    async (req, res, next) => {
      try {
        const matchId = readMatchId(req.params.id);
        const match = await getMatchById(db, matchId);
        if (!match) {
          throw new AppError('NOT_FOUND', `Match "${matchId}" was not found.`);
        }

        const items = await listUserMatchPredictions(
          db,
          req.auth!.user.id,
          match.id,
          match.currentEdition,
        );

        const payload = MyPredictionsResponseSchema.parse({
          matchId: match.id,
          edition: match.currentEdition,
          predictions: items,
        });
        res.status(200).json(payload);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/matches/:id/predictions',
    requireAuth,
    requireRole('fan', 'admin'),
    async (req, res, next) => {
      try {
        const matchId = readMatchId(req.params.id);
        const body = CreatePredictionRequestSchema.parse(req.body);

        const prediction = await submitPredictionSerialized(db, {
          userId: req.auth!.user.id,
          matchId,
          innings: body.innings,
          over: body.over,
          bucket: body.bucket,
          edition: body.edition,
        });

        const payload = CreatePredictionResponseSchema.parse({ prediction });
        res.status(201).json(payload);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/matches/:id/chat',
    requireAuth,
    requireRole('fan', 'admin'),
    chatRateLimiter,
    async (req, res, next) => {
      try {
        const matchId = readMatchId(req.params.id);

        const body = CreateChatRequestSchema.parse(req.body);
        const match = await getMatchById(db, matchId);
        if (!match) {
          throw new AppError('NOT_FOUND', `Match "${matchId}" was not found.`);
        }

        const moderation = await moderateChatMessage(body.text, llm);

        const [inserted] = await db
          .insert(chatMessages)
          .values({
            matchId: match.id,
            userId: req.auth!.user.id,
            authorName: req.auth!.user.name,
            text: body.text,
            moderationStatus: 'approved',
            moderationSource: moderation.source,
          })
          .returning();

        if (!inserted) {
          throw new AppError('INTERNAL_ERROR', 'Unable to persist chat message.');
        }

        const payload = CreateChatResponseSchema.parse({
          message: {
            id: inserted.id,
            matchId: inserted.matchId,
            userId: inserted.userId,
            authorName: inserted.authorName,
            text: inserted.text,
            createdAt: inserted.createdAt.toISOString(),
          },
        });

        const wsChatEvent = WsChatEventSchema.parse({
          type: 'chat',
          matchId: match.id,
          message: payload.message,
          serverTime: new Date().toISOString(),
        });
        if (localBroadcast) {
          localBroadcast(match.id, wsChatEvent);
        }
        if (publisher) {
          void publisher.publish(match.id, wsChatEvent);
        }

        res.status(201).json(payload);
      } catch (err) {
        next(err);
      }
    },
  );

  // --- Admin-Only Endpoint (uses the exact same serialized transactional write path as SimulatorWorker) ---

  router.post(
    '/matches/:id/simulate',
    requireAuth,
    requireRole('admin'),
    async (req, res, next) => {
      try {
        const matchId = readMatchId(req.params.id);
        const body = SimulateRequestSchema.parse(
          req.body && Object.keys(req.body as Record<string, unknown>).length > 0
            ? req.body
            : undefined,
        );

        const result = await advanceMatchDelivery(db, {
          matchId,
          intervalMs: env.SIMULATOR_INTERVAL_MS,
          respectDueTime: false,
          overrideOutcome: body?.outcome,
        });

        if (result.status === 'not_found') {
          throw new AppError('NOT_FOUND', `Match "${matchId}" was not found.`);
        }
        if (result.status !== 'advanced') {
          throw new AppError('CONFLICT', 'Unable to advance simulation tick.');
        }

        // Broadcast committed ball immediately without blocking on any model call
        await dispatchCommittedBallEvent({
          db,
          event: result.wsBallEvent,
          publisher,
          localBroadcast,
        });

        // Broadcast updated leaderboard post-commit whenever an over settled or innings ended
        if (result.overSettlement || result.inningsCompleted) {
          await dispatchLeaderboardUpdate({
            db,
            matchId: result.matchId,
            edition: result.edition,
            settledInnings: result.overSettlement?.innings ?? result.inningsCompleted?.innings,
            settledOver: result.overSettlement?.over,
            publisher,
            localBroadcast,
          });
        }

        if (result.inningsCompleted) {
          await generateAndStoreInningsHighlights({
            db,
            matchId: result.matchId,
            edition: result.inningsCompleted.edition,
            inningsNumber: result.inningsCompleted.innings,
            finalSeq: result.inningsCompleted.finalSeq,
            llm,
            publisher,
            localBroadcast,
          });
        }

        const payload = SimulateResponseSchema.parse({
          accepted: true,
          matchId: result.matchId,
          edition: result.edition,
          lastSeq: result.lastSeq,
          delivery: result.delivery,
          snapshot: result.snapshot,
          message: `Simulated seq ${result.lastSeq} (${result.delivery.outcome.outcomeCode}).`,
        });
        res.status(200).json(payload);
      } catch (err) {
        next(err);
      }
    },
  );

  // --- Publicly Accessible Quota-Protected Grounded Ask Endpoint ---

  router.post('/matches/:id/ask', optionalAuth, askQuotaLimiter, async (req, res, next) => {
    try {
      const matchId = readMatchId(req.params.id);
      const body = AskRequestSchema.parse(req.body);
      const match = await getMatchById(db, matchId);
      if (!match) {
        throw new AppError('NOT_FOUND', `Match "${matchId}" was not found.`);
      }

      const payload = await answerMatchQuestion({
        db,
        match,
        question: body.question,
        llm,
      });
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
