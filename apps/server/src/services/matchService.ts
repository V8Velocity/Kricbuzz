import { asc, eq } from 'drizzle-orm';
import { computeNextPrediction, MatchSummarySchema, type MatchSummary } from '@krikbuzz/shared';
import type { AppDatabase } from '../db/client.js';
import { matches } from '../db/schema.js';

type MatchRow = typeof matches.$inferSelect;

export function mapMatchRowToSummary(row: MatchRow): MatchSummary {
  const nextPrediction = computeNextPrediction({
    edition: row.currentEdition,
    innings: row.currentInnings,
    matchStatus: row.status,
    inningsStatus: row.snapshot.score.status,
    legalBalls: row.snapshot.score.legalBalls,
    deliveriesInCurrentOver: row.snapshot.score.deliveriesInCurrentOver,
    oversLimit: row.oversLimit,
  });

  const snapshot = {
    ...row.snapshot,
    lastSeq: row.lastSeq,
    edition: row.currentEdition,
    innings: row.currentInnings,
    status: row.status,
    nextPrediction,
  };

  return MatchSummarySchema.parse({
    id: row.id,
    slug: row.slug,
    title: row.title,
    format: row.format,
    status: row.status,
    isSimulation: row.isSimulation,
    simulationLabel: row.simulationLabel,
    oversLimit: row.oversLimit,
    venue: row.venue,
    teams: row.teams,
    currentEdition: row.currentEdition,
    currentInnings: row.currentInnings,
    lastSeq: row.lastSeq,
    nextPrediction,
    snapshot,
    updatedAt: row.updatedAt.toISOString(),
  });
}

export async function listMatches(db: AppDatabase): Promise<MatchSummary[]> {
  const rows = await db.select().from(matches).orderBy(asc(matches.createdAt));
  return rows.map(mapMatchRowToSummary);
}

export async function getMatchById(db: AppDatabase, matchId: string): Promise<MatchSummary | null> {
  const rows = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  const row = rows[0];
  if (!row) {
    return null;
  }
  return mapMatchRowToSummary(row);
}
