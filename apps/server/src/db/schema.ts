import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { MatchSnapshot, Team, Venue } from '@krikbuzz/shared';

export interface MatchTeamsRecord {
  home: Team;
  away: Team;
}

export interface BattingScorecardRow {
  playerId: string;
  name: string;
  shortName: string;
  battingOrder: number;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  isOut: boolean;
  dismissalText: string | null;
}

export interface BowlingScorecardRow {
  playerId: string;
  name: string;
  shortName: string;
  legalBalls: number;
  maidens: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
}

export interface FallOfWicketRecord {
  wicketNumber: number;
  runs: number;
  oversDisplay: string;
  playerId: string;
  playerName: string;
  seq: number;
}

export interface OverSummaryRecord {
  over: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  bowlerId: string;
}

export interface InningsScorecardRecord {
  batting: BattingScorecardRow[];
  bowling: BowlingScorecardRow[];
  fallOfWickets: FallOfWicketRecord[];
  overs: OverSummaryRecord[];
}

export interface HighlightItemRecord {
  id: string;
  category: string;
  text: string;
  seqRefs: number[];
}

/**
 * 1. Users — normalized lowercase email uniqueness, Argon2id password hash (Phase 02), explicit role.
 */
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text('role').$type<'fan' | 'admin'>().notNull().default('fan'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('users_email_lower_uidx').on(sql`lower(${table.email})`)],
);

/**
 * 2. Sessions — high-entropy opaque Bearer tokens stored strictly as SHA-256 hashes.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('sessions_token_hash_uidx').on(table.tokenHash),
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_expires_at_idx').on(table.expiresAt),
  ],
);

/**
 * 3. Matches — stores match metadata, teams/XIs, venue, latest committed seq, and score snapshot transactionally.
 */
export const matches = pgTable(
  'matches',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    format: text('format').notNull().default('T20'),
    status: text('status')
      .$type<'scheduled' | 'live' | 'innings_break' | 'completed'>()
      .notNull()
      .default('live'),
    isSimulation: boolean('is_simulation').notNull().default(true),
    simulationLabel: text('simulation_label').notNull(),
    venue: jsonb('venue').$type<Venue>().notNull(),
    teams: jsonb('teams').$type<MatchTeamsRecord>().notNull(),
    oversLimit: integer('overs_limit').notNull().default(20),
    currentEdition: integer('current_edition').notNull().default(1),
    currentInnings: integer('current_innings').notNull().default(1),
    lastSeq: integer('last_seq').notNull().default(0),
    snapshot: jsonb('snapshot').$type<MatchSnapshot>().notNull(),
    nextDueAt: timestamp('next_due_at', { withTimezone: true }),
    simulatorSeed: integer('simulator_seed').notNull().default(202601),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('matches_slug_uidx').on(table.slug),
    index('matches_next_due_at_idx').on(table.nextDueAt),
  ],
);

/**
 * 4. Match Editions — tracks every demo simulation loop (edition 1, 2, 3...) while match seq keeps increasing.
 */
export const matchEditions = pgTable(
  'match_editions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    edition: integer('edition').notNull(),
    status: text('status').$type<'live' | 'completed'>().notNull().default('live'),
    tossWinner: text('toss_winner').notNull(),
    tossDecision: text('toss_decision').$type<'bat' | 'bowl'>().notNull(),
    startSeq: integer('start_seq').notNull().default(0),
    endSeq: integer('end_seq'),
    resultSummary: text('result_summary'),
    winnerTeamCode: text('winner_team_code'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [uniqueIndex('match_editions_match_edition_uidx').on(table.matchId, table.edition)],
);

/**
 * 5. Innings — 1-based innings state and full scorecard JSON per match edition.
 */
export const innings = pgTable(
  'innings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    edition: integer('edition').notNull(),
    inningsNumber: integer('innings_number').notNull(),
    battingTeamCode: text('batting_team_code').notNull(),
    bowlingTeamCode: text('bowling_team_code').notNull(),
    runs: integer('runs').notNull().default(0),
    wickets: integer('wickets').notNull().default(0),
    legalBalls: integer('legal_balls').notNull().default(0),
    totalDeliveries: integer('total_deliveries').notNull().default(0),
    extrasWide: integer('extras_wide').notNull().default(0),
    extrasNoBall: integer('extras_no_ball').notNull().default(0),
    extrasBye: integer('extras_bye').notNull().default(0),
    extrasLegBye: integer('extras_leg_bye').notNull().default(0),
    targetRuns: integer('target_runs'),
    status: text('status').$type<'live' | 'completed'>().notNull().default('live'),
    strikerId: text('striker_id').notNull(),
    nonStrikerId: text('non_striker_id').notNull(),
    bowlerId: text('bowler_id').notNull(),
    freeHit: boolean('free_hit').notNull().default(false),
    scorecard: jsonb('scorecard').$type<InningsScorecardRecord>().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('innings_match_edition_number_uidx').on(
      table.matchId,
      table.edition,
      table.inningsNumber,
    ),
  ],
);

/**
 * 6. Deliveries — immutable append-only ball log.
 * Unique on (match_id, seq) for monotonic replay ordering across innings, restarts, and editions.
 */
export const deliveries = pgTable(
  'deliveries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    edition: integer('edition').notNull(),
    innings: integer('innings').notNull(),
    over: integer('over').notNull(),
    ballInOver: integer('ball_in_over').notNull(),
    deliveryInOver: integer('delivery_in_over').notNull(),
    legalBall: boolean('legal_ball').notNull(),
    strikerId: text('striker_id').notNull(),
    nonStrikerId: text('non_striker_id').notNull(),
    bowlerId: text('bowler_id').notNull(),
    runsBat: integer('runs_bat').notNull().default(0),
    runsExtra: integer('runs_extra').notNull().default(0),
    runsTotal: integer('runs_total').notNull().default(0),
    extraType: text('extra_type')
      .$type<'none' | 'wide' | 'no_ball' | 'bye' | 'leg_bye'>()
      .notNull()
      .default('none'),
    isWicket: boolean('is_wicket').notNull().default(false),
    wicketType: text('wicket_type').$type<'bowled' | 'caught' | 'lbw' | 'run_out' | 'stumped'>(),
    dismissedPlayerId: text('dismissed_player_id'),
    isBoundary: boolean('is_boundary').notNull().default(false),
    boundaryType: text('boundary_type').$type<'4' | '6'>(),
    isFreeHit: boolean('is_free_hit').notNull().default(false),
    outcomeCode: text('outcome_code').notNull(),
    commentaryText: text('commentary_text').notNull(),
    commentarySource: text('commentary_source')
      .$type<'deterministic' | 'ai'>()
      .notNull()
      .default('deterministic'),
    snapshot: jsonb('snapshot').$type<MatchSnapshot>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('deliveries_match_seq_uidx').on(table.matchId, table.seq),
    index('deliveries_match_edition_innings_over_seq_idx').on(
      table.matchId,
      table.edition,
      table.innings,
      table.over,
      table.seq,
    ),
  ],
);

/**
 * 7. Predictions — one pick per fan per (match, edition, innings, over).
 */
export const predictions = pgTable(
  'predictions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    edition: integer('edition').notNull(),
    innings: integer('innings').notNull(),
    over: integer('over').notNull(),
    bucket: text('bucket').$type<'0-5' | '6-10' | '11+'>().notNull(),
    status: text('status').$type<'pending' | 'settled' | 'void'>().notNull().default('pending'),
    actualRuns: integer('actual_runs'),
    actualBucket: text('actual_bucket').$type<'0-5' | '6-10' | '11+'>(),
    pointsAwarded: integer('points_awarded'),
    settledAt: timestamp('settled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('predictions_user_match_edition_innings_over_uidx').on(
      table.userId,
      table.matchId,
      table.edition,
      table.innings,
      table.over,
    ),
    index('predictions_settlement_idx').on(
      table.matchId,
      table.edition,
      table.innings,
      table.over,
      table.status,
    ),
    index('predictions_leaderboard_idx').on(table.matchId, table.edition, table.userId),
  ],
);

/**
 * 8. Chat Messages — match-scoped moderated fan chat with descending recent-chat index.
 */
export const chatMessages = pgTable(
  'chat_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    authorName: text('author_name').notNull(),
    text: text('text').notNull(),
    moderationStatus: text('moderation_status')
      .$type<'approved' | 'blocked'>()
      .notNull()
      .default('approved'),
    moderationSource: text('moderation_source').$type<'local' | 'ai'>().notNull().default('local'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('chat_messages_recent_idx').on(table.matchId, table.createdAt.desc(), table.id.desc()),
  ],
);

/**
 * 9. Commentary Jobs — durable idempotent async queue keyed by (match_id, seq).
 */
export const commentaryJobs = pgTable(
  'commentary_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    status: text('status')
      .$type<'pending' | 'processing' | 'completed' | 'failed'>()
      .notNull()
      .default('pending'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    provider: text('provider'),
    model: text('model'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    resultText: text('result_text'),
    lastError: text('last_error'),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('commentary_jobs_match_seq_uidx').on(table.matchId, table.seq),
    index('commentary_jobs_poll_idx').on(table.status, table.nextAttemptAt),
  ],
);

/**
 * 10. Highlights — grounded 3-item innings summaries (en & hinglish) computed once per innings.
 */
export const highlights = pgTable(
  'highlights',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    edition: integer('edition').notNull(),
    innings: integer('innings').notNull(),
    language: text('language').$type<'en' | 'hinglish'>().notNull().default('en'),
    items: jsonb('items').$type<HighlightItemRecord[]>().notNull(),
    source: text('source').$type<'deterministic' | 'ai'>().notNull().default('deterministic'),
    asOfSeq: integer('as_of_seq').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('highlights_match_edition_innings_lang_uidx').on(
      table.matchId,
      table.edition,
      table.innings,
      table.language,
    ),
  ],
);

/**
 * 11. Event Outbox — transactional outbox for reliable post-commit Redis fan-out and recovery.
 */
export const eventOutbox = pgTable(
  'event_outbox',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    eventType: text('event_type')
      .$type<'ball' | 'commentary' | 'chat' | 'leaderboard' | 'summary'>()
      .notNull(),
    seq: integer('seq'),
    dedupeKey: text('dedupe_key').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('event_outbox_dedupe_key_uidx').on(table.dedupeKey),
    index('event_outbox_unpublished_idx').on(table.publishedAt, table.id),
    index('event_outbox_match_id_idx').on(table.matchId, table.id),
  ],
);
