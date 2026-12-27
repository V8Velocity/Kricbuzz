import { z } from 'zod';
import { ChatMessageSchema, LeaderboardEntrySchema } from './api.js';
import { DeliveryOutcomeSchema, MatchSnapshotSchema, NextPredictionSchema } from './cricket.js';
import { AppErrorCodeSchema } from './errors.js';

export const WS_CLOSE_CODES = {
  NORMAL: 1000,
  GOING_AWAY: 1001,
  INVALID_PARAMS: 4000,
  INVALID_ORIGIN: 4003,
  MATCH_NOT_FOUND: 4004,
  SLOW_CONSUMER_RETRY: 4008,
} as const;

export const WsQuerySchema = z.object({
  matchId: z.string().trim().min(1).max(64),
  since: z.coerce.number().int().min(0).default(0),
});
export type WsQuery = z.infer<typeof WsQuerySchema>;

export const WsHelloEventSchema = z.object({
  type: z.literal('hello'),
  matchId: z.string().min(1),
  edition: z.number().int().min(1),
  lastSeq: z.number().int().min(0),
  since: z.number().int().min(0),
  nextPrediction: NextPredictionSchema,
  serverTime: z.string().datetime(),
});
export type WsHelloEvent = z.infer<typeof WsHelloEventSchema>;

export const WsBallEventSchema = z.object({
  type: z.literal('ball'),
  matchId: z.string().min(1),
  seq: z.number().int().min(1),
  edition: z.number().int().min(1),
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  ballInOver: z.number().int().min(0).max(6),
  deliveryInOver: z.number().int().min(1),
  legalBall: z.boolean(),
  outcome: DeliveryOutcomeSchema,
  commentaryText: z.string(),
  commentarySource: z.enum(['deterministic', 'ai']),
  snapshot: MatchSnapshotSchema,
  serverTime: z.string().datetime(),
});
export type WsBallEvent = z.infer<typeof WsBallEventSchema>;

export const WsCommentaryEventSchema = z.object({
  type: z.literal('commentary'),
  matchId: z.string().min(1),
  seq: z.number().int().min(1),
  text: z.string().min(1),
  source: z.enum(['deterministic', 'ai']),
  serverTime: z.string().datetime(),
});
export type WsCommentaryEvent = z.infer<typeof WsCommentaryEventSchema>;

export const WsChatEventSchema = z.object({
  type: z.literal('chat'),
  matchId: z.string().min(1),
  message: ChatMessageSchema,
  serverTime: z.string().datetime(),
});
export type WsChatEvent = z.infer<typeof WsChatEventSchema>;

export const WsLeaderboardEventSchema = z.object({
  type: z.literal('leaderboard'),
  matchId: z.string().min(1),
  edition: z.number().int().min(1),
  settledInnings: z.number().int().min(1).max(2).optional(),
  settledOver: z.number().int().min(1).max(20).optional(),
  entries: z.array(LeaderboardEntrySchema),
  serverTime: z.string().datetime(),
});
export type WsLeaderboardEvent = z.infer<typeof WsLeaderboardEventSchema>;

export const WsHighlightItemSchema = z.object({
  id: z.string().min(1),
  category: z.string().min(1),
  text: z.string().min(1),
  seqRefs: z.array(z.number().int().min(1)),
});

export const WsSummaryEventSchema = z.object({
  type: z.literal('summary'),
  matchId: z.string().min(1),
  edition: z.number().int().min(1),
  innings: z.number().int().min(1).max(2),
  language: z.enum(['en', 'hinglish']),
  items: z.array(WsHighlightItemSchema).length(3),
  source: z.enum(['deterministic', 'ai']),
  asOfSeq: z.number().int().min(0),
  serverTime: z.string().datetime(),
});
export type WsSummaryEvent = z.infer<typeof WsSummaryEventSchema>;

export const WsErrorEventSchema = z.object({
  type: z.literal('error'),
  code: AppErrorCodeSchema,
  message: z.string().min(1),
  retryable: z.boolean(),
  serverTime: z.string().datetime(),
});
export type WsErrorEvent = z.infer<typeof WsErrorEventSchema>;

export const WsPongEventSchema = z.object({
  type: z.literal('pong'),
  serverTime: z.string().datetime(),
});
export type WsPongEvent = z.infer<typeof WsPongEventSchema>;

export const WsServerEventSchema = z.discriminatedUnion('type', [
  WsHelloEventSchema,
  WsBallEventSchema,
  WsCommentaryEventSchema,
  WsChatEventSchema,
  WsLeaderboardEventSchema,
  WsSummaryEventSchema,
  WsErrorEventSchema,
  WsPongEventSchema,
]);
export type WsServerEvent = z.infer<typeof WsServerEventSchema>;

export const WsClientEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('ping'),
  }),
]);
export type WsClientEvent = z.infer<typeof WsClientEventSchema>;
