import { z } from 'zod';
import {
  DeliverySchema,
  ExtraTypeSchema,
  MatchSnapshotSchema,
  MatchSummarySchema,
  PredictionBucketSchema,
  WicketTypeSchema,
} from './cricket.js';

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const UserRoleSchema = z.enum(['fan', 'admin']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const SanitizedUserSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  email: z.string().email(),
  role: UserRoleSchema,
});
export type SanitizedUser = z.infer<typeof SanitizedUserSchema>;

export const SignupRequestSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(2).max(60),
});
export type SignupRequest = z.infer<typeof SignupRequestSchema>;

export const LoginRequestSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const AuthResponseSchema = z.object({
  token: z.string().min(1),
  user: SanitizedUserSchema,
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;

export const AuthMeResponseSchema = z.object({
  user: SanitizedUserSchema,
});
export type AuthMeResponse = z.infer<typeof AuthMeResponseSchema>;

export const MatchesListResponseSchema = z.object({
  matches: z.array(MatchSummarySchema),
});
export type MatchesListResponse = z.infer<typeof MatchesListResponseSchema>;

export const MatchDetailResponseSchema = z.object({
  match: MatchSummarySchema,
});
export type MatchDetailResponse = z.infer<typeof MatchDetailResponseSchema>;

export const BallsQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
});
export type BallsQuery = z.infer<typeof BallsQuerySchema>;

export const BallsResponseSchema = z.object({
  balls: z.array(DeliverySchema),
});
export type BallsResponse = z.infer<typeof BallsResponseSchema>;

export const CreatePredictionRequestSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  bucket: PredictionBucketSchema,
  edition: z.number().int().min(1).optional(),
});
export type CreatePredictionRequest = z.infer<typeof CreatePredictionRequestSchema>;

export const PredictionRecordSchema = z.object({
  id: z.string().uuid(),
  matchId: z.string().min(1),
  edition: z.number().int().min(1),
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  bucket: PredictionBucketSchema,
  status: z.enum(['pending', 'settled', 'void']),
  pointsAwarded: z.number().int().nullable(),
  createdAt: z.string().datetime(),
});
export type PredictionRecord = z.infer<typeof PredictionRecordSchema>;

export const CreatePredictionResponseSchema = z.object({
  prediction: PredictionRecordSchema,
});
export type CreatePredictionResponse = z.infer<typeof CreatePredictionResponseSchema>;

export const LeaderboardEntrySchema = z.object({
  rank: z.number().int().min(1),
  userId: z.string().uuid(),
  name: z.string().min(1),
  points: z.number().int().min(0),
  exactHits: z.number().int().min(0),
  totalPredictions: z.number().int().min(0),
});
export type LeaderboardEntry = z.infer<typeof LeaderboardEntrySchema>;

export const LeaderboardResponseSchema = z.object({
  matchId: z.string().min(1),
  edition: z.number().int().min(1),
  entries: z.array(LeaderboardEntrySchema),
});
export type LeaderboardResponse = z.infer<typeof LeaderboardResponseSchema>;

export const CreateChatRequestSchema = z.object({
  text: z.string().trim().min(1).max(280),
});
export type CreateChatRequest = z.infer<typeof CreateChatRequestSchema>;

export const ChatMessageSchema = z.object({
  id: z.string().uuid(),
  matchId: z.string().min(1),
  userId: z.string().uuid(),
  authorName: z.string().min(1),
  text: z.string().min(1),
  createdAt: z.string().datetime(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

export const ChatListResponseSchema = z.object({
  matchId: z.string().min(1),
  messages: z.array(ChatMessageSchema),
});
export type ChatListResponse = z.infer<typeof ChatListResponseSchema>;

export const CreateChatResponseSchema = z.object({
  message: ChatMessageSchema,
});
export type CreateChatResponse = z.infer<typeof CreateChatResponseSchema>;

export const SimulateDeliveryOverrideSchema = z.object({
  runsBat: z.number().int().min(0).max(6).default(0),
  runsExtra: z.number().int().min(0).max(5).default(0),
  extraType: ExtraTypeSchema.default('none'),
  isWicket: z.boolean().default(false),
  wicketType: WicketTypeSchema.nullable().optional(),
  dismissedEnd: z.enum(['striker', 'non_striker']).optional(),
});
export type SimulateDeliveryOverride = z.infer<typeof SimulateDeliveryOverrideSchema>;

export const SimulateRequestSchema = z
  .object({
    outcome: SimulateDeliveryOverrideSchema.optional(),
  })
  .optional();
export type SimulateRequest = z.infer<typeof SimulateRequestSchema>;

export const SimulateResponseSchema = z.object({
  accepted: z.boolean(),
  matchId: z.string().min(1),
  edition: z.number().int().min(1),
  lastSeq: z.number().int().min(0),
  delivery: DeliverySchema.optional(),
  snapshot: MatchSnapshotSchema.optional(),
  message: z.string().min(1),
});
export type SimulateResponse = z.infer<typeof SimulateResponseSchema>;

export const AskRequestSchema = z.object({
  question: z.string().trim().min(1).max(300),
});
export type AskRequest = z.infer<typeof AskRequestSchema>;

export const AskEvidenceRefSchema = z.object({
  kind: z.enum(['ball', 'scorecard', 'match']),
  label: z.string().min(1),
  seq: z.number().int().min(1).optional(),
  playerId: z.string().min(1).optional(),
});
export type AskEvidenceRef = z.infer<typeof AskEvidenceRefSchema>;

export const AskResponseSchema = z.object({
  answer: z.string().min(1),
  asOfSeq: z.number().int().min(0).optional(),
  source: z.enum(['ai_grounded', 'deterministic', 'refusal']).optional(),
  evidence: z.array(AskEvidenceRefSchema).optional(),
});
export type AskResponse = z.infer<typeof AskResponseSchema>;
