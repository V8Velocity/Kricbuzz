import { z } from 'zod';

export const T20_OVERS_LIMIT = 20;
export const BALLS_PER_OVER = 6;
export const MAX_WICKETS = 10;

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;
export const PredictionBucketSchema = z.enum(PREDICTION_BUCKETS);
export type PredictionBucket = z.infer<typeof PredictionBucketSchema>;

export const MatchStatusSchema = z.enum(['scheduled', 'live', 'innings_break', 'completed']);
export type MatchStatus = z.infer<typeof MatchStatusSchema>;

export const InningsStatusSchema = z.enum(['live', 'completed']);
export type InningsStatus = z.infer<typeof InningsStatusSchema>;

export const ExtraTypeSchema = z.enum(['none', 'wide', 'no_ball', 'bye', 'leg_bye']);
export type ExtraType = z.infer<typeof ExtraTypeSchema>;

export const WicketTypeSchema = z.enum(['bowled', 'caught', 'lbw', 'run_out', 'stumped']);
export type WicketType = z.infer<typeof WicketTypeSchema>;

export const PlayerRoleSchema = z.enum(['batter', 'bowler', 'all_rounder', 'wicket_keeper']);
export type PlayerRole = z.infer<typeof PlayerRoleSchema>;

export const PlayerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  shortName: z.string().min(1),
  role: PlayerRoleSchema,
  battingOrder: z.number().int().min(1).max(11),
  battingStyle: z.enum(['RHB', 'LHB']),
  bowlingStyle: z.string().nullable(),
  isCaptain: z.boolean().default(false),
  isWicketKeeper: z.boolean().default(false),
});
export type Player = z.infer<typeof PlayerSchema>;

export const TeamSchema = z.object({
  code: z.string().min(2).max(5),
  name: z.string().min(1),
  shortName: z.string().min(1),
  primaryColor: z.string().min(4),
  accentColor: z.string().min(4),
  players: z.array(PlayerSchema).length(11),
});
export type Team = z.infer<typeof TeamSchema>;

export const VenueSchema = z.object({
  name: z.string().min(1),
  city: z.string().min(1),
  country: z.string().min(1),
});
export type Venue = z.infer<typeof VenueSchema>;

export const NextPredictionClosedReasonSchema = z.enum([
  'final_over_in_progress',
  'innings_completed',
  'match_completed',
]);
export type NextPredictionClosedReason = z.infer<typeof NextPredictionClosedReasonSchema>;

/**
 * Server-computed next open prediction window.
 * Uses 1-based innings (1 or 2) and 1-based over (1..oversLimit).
 */
export const NextPredictionSchema = z.object({
  open: z.boolean(),
  edition: z.number().int().min(1),
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(T20_OVERS_LIMIT).nullable(),
  buckets: z.tuple([z.literal('0-5'), z.literal('6-10'), z.literal('11+')]),
  locksAt: z.string(),
  legalBallsUntilOverStarts: z.number().int().min(0).nullable(),
  closedReason: NextPredictionClosedReasonSchema.nullable(),
});
export type NextPrediction = z.infer<typeof NextPredictionSchema>;

export const BatterSnapshotSchema = z.object({
  playerId: z.string().min(1),
  name: z.string().min(1),
  shortName: z.string().min(1),
  runs: z.number().int().min(0),
  balls: z.number().int().min(0),
  fours: z.number().int().min(0),
  sixes: z.number().int().min(0),
  strikeRate: z.number().min(0),
  onStrike: z.boolean(),
});
export type BatterSnapshot = z.infer<typeof BatterSnapshotSchema>;

export const BowlerSnapshotSchema = z.object({
  playerId: z.string().min(1),
  name: z.string().min(1),
  shortName: z.string().min(1),
  overs: z.string(),
  legalBalls: z.number().int().min(0),
  maidens: z.number().int().min(0),
  runsConceded: z.number().int().min(0),
  wickets: z.number().int().min(0),
  economy: z.number().min(0),
});
export type BowlerSnapshot = z.infer<typeof BowlerSnapshotSchema>;

export const OverBallChipSchema = z.object({
  seq: z.number().int().min(1),
  outcomeCode: z.string().min(1),
  runsTotal: z.number().int().min(0),
  legalBall: z.boolean(),
  isWicket: z.boolean(),
  isBoundary: z.boolean(),
});
export type OverBallChip = z.infer<typeof OverBallChipSchema>;

export const InningsScoreSummarySchema = z.object({
  innings: z.number().int().min(1).max(2),
  battingTeamCode: z.string().min(2).max(5),
  bowlingTeamCode: z.string().min(2).max(5),
  runs: z.number().int().min(0),
  wickets: z.number().int().min(0).max(MAX_WICKETS),
  legalBalls: z.number().int().min(0),
  /** Zero-based completed overs display string, e.g. "0.0", "14.3", "20.0". */
  oversDisplay: z.string(),
  completedOvers: z.number().int().min(0),
  ballsInCurrentOver: z.number().int().min(0).max(5),
  /** One-based over currently about to start or in progress (1..oversLimit). */
  currentOver: z.number().int().min(1).max(T20_OVERS_LIMIT),
  deliveriesInCurrentOver: z.number().int().min(0),
  status: InningsStatusSchema,
});
export type InningsScoreSummary = z.infer<typeof InningsScoreSummarySchema>;

export const MatchSnapshotSchema = z.object({
  matchId: z.string().min(1),
  lastSeq: z.number().int().min(0),
  edition: z.number().int().min(1),
  innings: z.number().int().min(1).max(2),
  status: MatchStatusSchema,
  battingTeamCode: z.string().min(2).max(5),
  bowlingTeamCode: z.string().min(2).max(5),
  score: InningsScoreSummarySchema,
  firstInningsSummary: InningsScoreSummarySchema.nullable(),
  target: z.number().int().min(1).nullable(),
  runsNeeded: z.number().int().min(0).nullable(),
  ballsRemaining: z.number().int().min(0).nullable(),
  crr: z.number().min(0),
  rrr: z.number().min(0).nullable(),
  freeHit: z.boolean(),
  batters: z.array(BatterSnapshotSchema),
  bowler: BowlerSnapshotSchema,
  thisOver: z.array(OverBallChipSchema),
  lastDeliveryOutcome: z.string().nullable(),
  situationText: z.string(),
  resultText: z.string().nullable(),
  nextPrediction: NextPredictionSchema,
  updatedAt: z.string().datetime(),
});
export type MatchSnapshot = z.infer<typeof MatchSnapshotSchema>;

export const DeliveryOutcomeSchema = z.object({
  runsBat: z.number().int().min(0),
  runsExtra: z.number().int().min(0),
  runsTotal: z.number().int().min(0),
  extraType: ExtraTypeSchema,
  isWicket: z.boolean(),
  wicketType: WicketTypeSchema.nullable(),
  dismissedPlayerId: z.string().nullable(),
  isBoundary: z.boolean(),
  boundaryType: z.enum(['4', '6']).nullable(),
  isFreeHit: z.boolean(),
  outcomeCode: z.string().min(1),
});
export type DeliveryOutcome = z.infer<typeof DeliveryOutcomeSchema>;

export const DeliverySchema = z.object({
  id: z.string().uuid(),
  matchId: z.string().min(1),
  seq: z.number().int().min(1),
  edition: z.number().int().min(1),
  /** One-based innings number (1 or 2). */
  innings: z.number().int().min(1).max(2),
  /** One-based over number (1..20). */
  over: z.number().int().min(1).max(T20_OVERS_LIMIT),
  /** Legal ball index in the over after this delivery (0..6). */
  ballInOver: z.number().int().min(0).max(BALLS_PER_OVER),
  /** One-based delivery index within the over including extras. */
  deliveryInOver: z.number().int().min(1),
  legalBall: z.boolean(),
  strikerId: z.string().min(1),
  nonStrikerId: z.string().min(1),
  bowlerId: z.string().min(1),
  outcome: DeliveryOutcomeSchema,
  commentaryText: z.string(),
  commentarySource: z.enum(['deterministic', 'ai']),
  snapshot: MatchSnapshotSchema,
  createdAt: z.string().datetime(),
});
export type Delivery = z.infer<typeof DeliverySchema>;

export const MatchSummarySchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  title: z.string().min(1),
  format: z.string().min(1),
  status: MatchStatusSchema,
  isSimulation: z.boolean(),
  simulationLabel: z.string().min(1),
  oversLimit: z.number().int().min(1),
  venue: VenueSchema,
  teams: z.object({
    home: TeamSchema,
    away: TeamSchema,
  }),
  currentEdition: z.number().int().min(1),
  currentInnings: z.number().int().min(1).max(2),
  lastSeq: z.number().int().min(0),
  nextPrediction: NextPredictionSchema,
  snapshot: MatchSnapshotSchema,
  updatedAt: z.string().datetime(),
});
export type MatchSummary = z.infer<typeof MatchSummarySchema>;

/**
 * Formats zero-based completed overs for broadcast display (e.g. 0 -> "0.0", 7 -> "1.1", 120 -> "20.0").
 */
export function formatCompletedOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / BALLS_PER_OVER);
  const ballsInOver = safeBalls % BALLS_PER_OVER;
  return `${completedOvers}.${ballsInOver}`;
}

/**
 * Returns the one-based over number currently starting or in progress (clamped to 1..oversLimit).
 */
export function getCurrentOneBasedOver(
  legalBalls: number,
  oversLimit: number = T20_OVERS_LIMIT,
): number {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const rawOver = Math.floor(safeBalls / BALLS_PER_OVER) + 1;
  return Math.min(oversLimit, rawOver);
}

/**
 * Computes current run rate: 6 * runs / legalBalls with a zero guard.
 */
export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((BALLS_PER_OVER * runs) / legalBalls).toFixed(2));
}

/**
 * Computes required run rate for a chase. Returns null if chase is won or no legal balls remain.
 */
export function computeRequiredRunRate(
  target: number,
  runs: number,
  legalBalls: number,
  oversLimit: number = T20_OVERS_LIMIT,
): number | null {
  const runsNeeded = Math.max(0, target - runs);
  if (runsNeeded === 0) {
    return 0;
  }
  const ballsRemaining = Math.max(0, oversLimit * BALLS_PER_OVER - legalBalls);
  if (ballsRemaining === 0) {
    return null;
  }
  return Number(((BALLS_PER_OVER * runsNeeded) / ballsRemaining).toFixed(2));
}

/**
 * Classifies total runs in an over into the three prediction buckets.
 */
export function classifyRunsBucket(runs: number): PredictionBucket {
  if (runs <= 5) {
    return '0-5';
  }
  if (runs <= 10) {
    return '6-10';
  }
  return '11+';
}

/**
 * Scores a predicted bucket against the actual bucket using bucket index distance:
 * 0 => 10 pts, 1 => 3 pts, 2 => 0 pts.
 */
export function scorePredictionBucket(
  predicted: PredictionBucket,
  actual: PredictionBucket,
): number {
  const predictedIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actual);
  const distance = Math.abs(predictedIdx - actualIdx);
  if (distance === 0) {
    return 10;
  }
  if (distance === 1) {
    return 3;
  }
  return 0;
}

export function scorePredictionForRuns(
  predicted: PredictionBucket,
  actualRuns: number,
): { actualBucket: PredictionBucket; pointsAwarded: number } {
  const actualBucket = classifyRunsBucket(actualRuns);
  return {
    actualBucket,
    pointsAwarded: scorePredictionBucket(predicted, actualBucket),
  };
}

export interface ComputeNextPredictionInput {
  edition: number;
  innings: number;
  matchStatus: MatchStatus;
  inningsStatus: InningsStatus;
  legalBalls: number;
  deliveriesInCurrentOver: number;
  oversLimit?: number;
}

/**
 * Server-authoritative next eligible prediction window.
 *
 * Rules:
 * - Over numbers are 1-based (1..oversLimit).
 * - Only the next eligible over that has NOT yet had its first delivery (including extras) is open.
 * - Before ball 1 of an over (deliveriesInCurrentOver === 0), that over itself is open.
 * - Once any delivery (legal or wide/no-ball) has been bowled in the current over, that over is closed
 *   and the following over (currentOver + 1) becomes open, unless the current over is already the final over.
 */
export function computeNextPrediction(input: ComputeNextPredictionInput): NextPrediction {
  const oversLimit = input.oversLimit ?? T20_OVERS_LIMIT;
  const buckets: ['0-5', '6-10', '11+'] = ['0-5', '6-10', '11+'];

  if (input.matchStatus === 'completed') {
    return {
      open: false,
      edition: input.edition,
      innings: input.innings,
      over: null,
      buckets,
      locksAt: 'Match completed — next simulation edition opens shortly',
      legalBallsUntilOverStarts: null,
      closedReason: 'match_completed',
    };
  }

  if (input.matchStatus === 'innings_break' || input.inningsStatus === 'completed') {
    if (input.innings === 1) {
      return {
        open: true,
        edition: input.edition,
        innings: 2,
        over: 1,
        buckets,
        locksAt: 'Locks on first delivery of innings 2, over 1',
        legalBallsUntilOverStarts: 0,
        closedReason: null,
      };
    }

    return {
      open: false,
      edition: input.edition,
      innings: input.innings,
      over: null,
      buckets,
      locksAt: 'Innings completed',
      legalBallsUntilOverStarts: null,
      closedReason: 'innings_completed',
    };
  }

  const completedOvers = Math.floor(Math.max(0, input.legalBalls) / BALLS_PER_OVER);
  const ballsInCurrentOver = Math.max(0, input.legalBalls) % BALLS_PER_OVER;

  if (completedOvers >= oversLimit) {
    return {
      open: false,
      edition: input.edition,
      innings: input.innings,
      over: null,
      buckets,
      locksAt: 'Innings completed',
      legalBallsUntilOverStarts: null,
      closedReason: 'innings_completed',
    };
  }

  const currentOver = completedOvers + 1;

  if (input.deliveriesInCurrentOver === 0) {
    return {
      open: true,
      edition: input.edition,
      innings: input.innings,
      over: currentOver,
      buckets,
      locksAt: `Locks on first delivery of over ${currentOver}`,
      legalBallsUntilOverStarts: 0,
      closedReason: null,
    };
  }

  const nextOver = currentOver + 1;
  if (nextOver > oversLimit) {
    return {
      open: false,
      edition: input.edition,
      innings: input.innings,
      over: null,
      buckets,
      locksAt: `Final over (${oversLimit}) in progress`,
      legalBallsUntilOverStarts: null,
      closedReason: 'final_over_in_progress',
    };
  }

  const legalBallsRemaining = BALLS_PER_OVER - ballsInCurrentOver;
  return {
    open: true,
    edition: input.edition,
    innings: input.innings,
    over: nextOver,
    buckets,
    locksAt: `Locks on first delivery of over ${nextOver}`,
    legalBallsUntilOverStarts: legalBallsRemaining,
    closedReason: null,
  };
}
