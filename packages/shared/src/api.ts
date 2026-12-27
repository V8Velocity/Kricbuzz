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
  /** Optional inclusive upper bound for deterministic snapshot reads: returns (since, until] ascending. */
  until: z.coerce.number().int().min(1).optional(),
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
  actualRuns: z.number().int().min(0).nullable().optional(),
  actualBucket: PredictionBucketSchema.nullable().optional(),
  pointsAwarded: z.number().int().nullable(),
  createdAt: z.string().datetime(),
});
export type PredictionRecord = z.infer<typeof PredictionRecordSchema>;

export const CreatePredictionResponseSchema = z.object({
  prediction: PredictionRecordSchema,
});
export type CreatePredictionResponse = z.infer<typeof CreatePredictionResponseSchema>;

export const MyPredictionsResponseSchema = z.object({
  matchId: z.string().min(1),
  edition: z.number().int().min(1),
  predictions: z.array(PredictionRecordSchema),
});
export type MyPredictionsResponse = z.infer<typeof MyPredictionsResponseSchema>;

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

export const ScorecardBattingRowSchema = z.object({
  playerId: z.string().min(1),
  name: z.string().min(1),
  shortName: z.string().min(1),
  battingOrder: z.number().int().min(1).max(11),
  runs: z.number().int().min(0),
  balls: z.number().int().min(0),
  fours: z.number().int().min(0),
  sixes: z.number().int().min(0),
  isOut: z.boolean(),
  dismissalText: z.string().nullable(),
});
export type ScorecardBattingRow = z.infer<typeof ScorecardBattingRowSchema>;

export const ScorecardBowlingRowSchema = z.object({
  playerId: z.string().min(1),
  name: z.string().min(1),
  shortName: z.string().min(1),
  legalBalls: z.number().int().min(0),
  maidens: z.number().int().min(0),
  runsConceded: z.number().int().min(0),
  wickets: z.number().int().min(0),
  wides: z.number().int().min(0),
  noBalls: z.number().int().min(0),
});
export type ScorecardBowlingRow = z.infer<typeof ScorecardBowlingRowSchema>;

export const ScorecardFallOfWicketSchema = z.object({
  wicketNumber: z.number().int().min(1).max(10),
  runs: z.number().int().min(0),
  oversDisplay: z.string(),
  playerId: z.string().min(1),
  playerName: z.string().min(1),
  seq: z.number().int().min(1),
});
export type ScorecardFallOfWicket = z.infer<typeof ScorecardFallOfWicketSchema>;

export const ScorecardOverSummarySchema = z.object({
  over: z.number().int().min(1).max(20),
  runs: z.number().int().min(0),
  wickets: z.number().int().min(0),
  legalBalls: z.number().int().min(0).max(6),
  bowlerId: z.string().min(1),
});
export type ScorecardOverSummary = z.infer<typeof ScorecardOverSummarySchema>;

export const InningsScorecardDetailSchema = z.object({
  inningsNumber: z.number().int().min(1).max(2),
  battingTeamCode: z.string().min(2).max(5),
  bowlingTeamCode: z.string().min(2).max(5),
  runs: z.number().int().min(0),
  wickets: z.number().int().min(0).max(10),
  legalBalls: z.number().int().min(0),
  oversDisplay: z.string(),
  targetRuns: z.number().int().min(1).nullable(),
  status: z.enum(['live', 'completed']),
  strikerId: z.string().min(1),
  nonStrikerId: z.string().min(1),
  bowlerId: z.string().min(1),
  extras: z.object({
    wide: z.number().int().min(0),
    noBall: z.number().int().min(0),
    bye: z.number().int().min(0),
    legBye: z.number().int().min(0),
    total: z.number().int().min(0),
  }),
  batting: z.array(ScorecardBattingRowSchema),
  bowling: z.array(ScorecardBowlingRowSchema),
  fallOfWickets: z.array(ScorecardFallOfWicketSchema),
  overs: z.array(ScorecardOverSummarySchema),
});
export type InningsScorecardDetail = z.infer<typeof InningsScorecardDetailSchema>;

export const MatchScorecardResponseSchema = z.object({
  matchId: z.string().min(1),
  edition: z.number().int().min(1),
  lastSeq: z.number().int().min(0),
  innings: z.array(InningsScorecardDetailSchema),
});
export type MatchScorecardResponse = z.infer<typeof MatchScorecardResponseSchema>;
