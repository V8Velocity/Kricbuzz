import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { T20_OVERS_LIMIT } from '@krikbuzz/shared';
import { loadEnv } from '../config/env.js';
import { createDatabase, type AppDatabase } from './client.js';
import {
  AUSTRALIA_XI,
  buildInitialDemoSnapshot,
  buildInitialScorecard,
  DEMO_MATCH_ID,
  DEMO_MATCH_SLUG,
  DEMO_MATCH_TITLE,
  DEMO_SIMULATION_LABEL,
  DEMO_SIMULATOR_SEED,
  DEMO_VENUE,
  getOpeningLineup,
  INDIA_XI,
} from './demoFixture.js';
import { innings, matchEditions, matches } from './schema.js';

export interface SeedResult {
  matchId: string;
  createdMatch: boolean;
  createdEdition: boolean;
  createdInnings: boolean;
}

/**
 * Idempotently seeds the clearly labelled T20 simulation "demo" (India vs Australia).
 * Never fabricates users, chat messages, predictions, or viewer counts.
 * Safe to invoke repeatedly without resetting monotonic seq or active match state.
 */
export async function seedDatabase(db: AppDatabase): Promise<SeedResult> {
  const now = new Date();
  const initialSnapshot = buildInitialDemoSnapshot(now.toISOString());
  const { striker, nonStriker, openingBowler } = getOpeningLineup(INDIA_XI, AUSTRALIA_XI);
  const initialScorecard = buildInitialScorecard(INDIA_XI, AUSTRALIA_XI);

  return db.transaction(async (tx) => {
    const insertedMatches = await tx
      .insert(matches)
      .values({
        id: DEMO_MATCH_ID,
        slug: DEMO_MATCH_SLUG,
        title: DEMO_MATCH_TITLE,
        format: 'T20',
        status: 'live',
        isSimulation: true,
        simulationLabel: DEMO_SIMULATION_LABEL,
        venue: DEMO_VENUE,
        teams: {
          home: INDIA_XI,
          away: AUSTRALIA_XI,
        },
        oversLimit: T20_OVERS_LIMIT,
        currentEdition: 1,
        currentInnings: 1,
        lastSeq: 0,
        snapshot: initialSnapshot,
        nextDueAt: now,
        simulatorSeed: DEMO_SIMULATOR_SEED,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: matches.id })
      .returning({ id: matches.id });

    const insertedEditions = await tx
      .insert(matchEditions)
      .values({
        matchId: DEMO_MATCH_ID,
        edition: 1,
        status: 'live',
        tossWinner: INDIA_XI.code,
        tossDecision: 'bat',
        startSeq: 0,
        startedAt: now,
      })
      .onConflictDoNothing({ target: [matchEditions.matchId, matchEditions.edition] })
      .returning({ id: matchEditions.id });

    const insertedInnings = await tx
      .insert(innings)
      .values({
        matchId: DEMO_MATCH_ID,
        edition: 1,
        inningsNumber: 1,
        battingTeamCode: INDIA_XI.code,
        bowlingTeamCode: AUSTRALIA_XI.code,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        totalDeliveries: 0,
        extrasWide: 0,
        extrasNoBall: 0,
        extrasBye: 0,
        extrasLegBye: 0,
        targetRuns: null,
        status: 'live',
        strikerId: striker.id,
        nonStrikerId: nonStriker.id,
        bowlerId: openingBowler.id,
        freeHit: false,
        scorecard: initialScorecard,
        startedAt: now,
      })
      .onConflictDoNothing({
        target: [innings.matchId, innings.edition, innings.inningsNumber],
      })
      .returning({ id: innings.id });

    return {
      matchId: DEMO_MATCH_ID,
      createdMatch: insertedMatches.length > 0,
      createdEdition: insertedEditions.length > 0,
      createdInnings: insertedInnings.length > 0,
    };
  });
}

const isMainModule =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const env = loadEnv();
  const handle = createDatabase(env.DATABASE_URL);

  seedDatabase(handle.db)
    .then((result) => {
      console.log(
        `[db:seed] Complete for match "${result.matchId}" (createdMatch=${result.createdMatch}, createdEdition=${result.createdEdition}, createdInnings=${result.createdInnings}).`,
      );
      return handle.close();
    })
    .then(() => {
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('[db:seed] Failed to seed database:', err);
      await handle.close();
      process.exit(1);
    });
}
