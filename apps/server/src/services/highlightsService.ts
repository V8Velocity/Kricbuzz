import { and, asc, eq } from 'drizzle-orm';
import { formatCompletedOvers, WsSummaryEventSchema, type WsSummaryEvent } from '@krikbuzz/shared';

type HighlightItem = WsSummaryEvent['items'][number];
import type { AppDatabase } from '../db/client.js';
import { deliveries, highlights, innings, matches } from '../db/schema.js';
import type { LlmAdapter } from '../lib/llmAdapter.js';
import type { RealtimePublisher } from '../lib/realtimeBus.js';

export interface StoredHighlightSet {
  matchId: string;
  edition: number;
  innings: number;
  language: 'en' | 'hinglish';
  items: HighlightItem[];
  source: 'deterministic' | 'ai';
  asOfSeq: number;
  createdAt: string;
}

/**
 * Generates exactly 3 grounded highlights for a completed innings in both English and Hinglish,
 * filling all numerical facts strictly in code from persisted innings & delivery rows.
 * Handles short innings cleanly without inventing milestones.
 */
export async function generateAndStoreInningsHighlights(params: {
  db: AppDatabase;
  matchId: string;
  edition: number;
  inningsNumber: 1 | 2;
  finalSeq: number;
  llm?: LlmAdapter;
  publisher?: RealtimePublisher;
  localBroadcast?: (matchId: string, event: WsSummaryEvent) => void;
}): Promise<StoredHighlightSet[]> {
  const { db, matchId, edition, inningsNumber, finalSeq, publisher, localBroadcast } = params;

  const [innRow] = await db
    .select()
    .from(innings)
    .where(
      and(
        eq(innings.matchId, matchId),
        eq(innings.edition, edition),
        eq(innings.inningsNumber, inningsNumber),
      ),
    )
    .limit(1);

  const [matchRow] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!innRow || !matchRow) {
    return [];
  }

  const innDeliveries = await db
    .select({
      seq: deliveries.seq,
      isWicket: deliveries.isWicket,
      isBoundary: deliveries.isBoundary,
      boundaryType: deliveries.boundaryType,
      runsTotal: deliveries.runsTotal,
    })
    .from(deliveries)
    .where(
      and(
        eq(deliveries.matchId, matchId),
        eq(deliveries.edition, edition),
        eq(deliveries.innings, inningsNumber),
      ),
    )
    .orderBy(asc(deliveries.seq));

  const oversDisp = formatCompletedOvers(innRow.legalBalls);
  const totalExtras =
    innRow.extrasWide + innRow.extrasNoBall + innRow.extrasBye + innRow.extrasLegBye;

  const topBatter = [...innRow.scorecard.batting]
    .filter((b) => b.balls > 0 || b.runs > 0)
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];

  const bestBowler = [...innRow.scorecard.bowling]
    .filter((b) => b.legalBalls > 0)
    .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0];

  const boundarySeqs = innDeliveries
    .filter((d) => d.isBoundary)
    .slice(-3)
    .map((d) => d.seq);
  const wicketSeqs = innDeliveries
    .filter((d) => d.isWicket)
    .slice(-3)
    .map((d) => d.seq);
  const fallbackSeqs = finalSeq > 0 ? [finalSeq] : [];

  const enItems: HighlightItem[] = [
    {
      id: `inn${inningsNumber}-total`,
      category: 'innings_total',
      text: `${innRow.battingTeamCode} finished Innings ${inningsNumber} at ${innRow.runs}/${innRow.wickets} in ${oversDisp} overs${innRow.targetRuns ? ` chasing ${innRow.targetRuns}` : ''}.`,
      seqRefs: fallbackSeqs,
    },
    topBatter
      ? {
          id: `inn${inningsNumber}-batting`,
          category: 'batting',
          text: `${topBatter.name} led the batting with ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours}x4, ${topBatter.sixes}x6).`,
          seqRefs: boundarySeqs.length > 0 ? boundarySeqs : fallbackSeqs,
        }
      : {
          id: `inn${inningsNumber}-batting`,
          category: 'batting',
          text: `${innRow.battingTeamCode} recorded ${innRow.runs} total runs across ${innRow.legalBalls} legal deliveries.`,
          seqRefs: fallbackSeqs,
        },
    bestBowler && bestBowler.wickets > 0
      ? {
          id: `inn${inningsNumber}-bowling`,
          category: 'bowling',
          text: `${bestBowler.name} topped the bowling card with ${bestBowler.wickets}/${bestBowler.runsConceded} in ${formatCompletedOvers(bestBowler.legalBalls)} overs.`,
          seqRefs: wicketSeqs.length > 0 ? wicketSeqs : fallbackSeqs,
        }
      : {
          id: `inn${inningsNumber}-extras`,
          category: 'extras',
          text: `Extras contributed ${totalExtras} runs (Wd ${innRow.extrasWide}, Nb ${innRow.extrasNoBall}, B ${innRow.extrasBye}, Lb ${innRow.extrasLegBye}).`,
          seqRefs: fallbackSeqs,
        },
  ];

  const hinglishItems: HighlightItem[] = [
    {
      id: `inn${inningsNumber}-total`,
      category: 'innings_total',
      text: `${innRow.battingTeamCode} ne Innings ${inningsNumber} mein ${oversDisp} overs mein ${innRow.runs}/${innRow.wickets} banaya${innRow.targetRuns ? ` (target ${innRow.targetRuns})` : ''}.`,
      seqRefs: fallbackSeqs,
    },
    topBatter
      ? {
          id: `inn${inningsNumber}-batting`,
          category: 'batting',
          text: `${topBatter.name} ne sabse zyada ${topBatter.runs} runs (${topBatter.balls} balls, ${topBatter.fours} chauke, ${topBatter.sixes} chhakke) banaye.`,
          seqRefs: boundarySeqs.length > 0 ? boundarySeqs : fallbackSeqs,
        }
      : {
          id: `inn${inningsNumber}-batting`,
          category: 'batting',
          text: `${innRow.battingTeamCode} ne ${innRow.legalBalls} legal balls mein total ${innRow.runs} runs jode.`,
          seqRefs: fallbackSeqs,
        },
    bestBowler && bestBowler.wickets > 0
      ? {
          id: `inn${inningsNumber}-bowling`,
          category: 'bowling',
          text: `${bestBowler.name} sabse kaamyab bowler rahe: ${formatCompletedOvers(bestBowler.legalBalls)} overs mein ${bestBowler.wickets}/${bestBowler.runsConceded}.`,
          seqRefs: wicketSeqs.length > 0 ? wicketSeqs : fallbackSeqs,
        }
      : {
          id: `inn${inningsNumber}-extras`,
          category: 'extras',
          text: `Extras se ${totalExtras} runs aaye (Wd ${innRow.extrasWide}, Nb ${innRow.extrasNoBall}, B ${innRow.extrasBye}, Lb ${innRow.extrasLegBye}).`,
          seqRefs: fallbackSeqs,
        },
  ];

  const source: 'deterministic' | 'ai' = 'deterministic';
  const now = new Date();
  const pairs: Array<{ language: 'en' | 'hinglish'; items: HighlightItem[] }> = [
    { language: 'en', items: enItems },
    { language: 'hinglish', items: hinglishItems },
  ];

  const stored: StoredHighlightSet[] = [];
  for (const pair of pairs) {
    await db
      .insert(highlights)
      .values({
        matchId,
        edition,
        innings: inningsNumber,
        language: pair.language,
        items: pair.items,
        source,
        asOfSeq: finalSeq,
        createdAt: now,
      })
      .onConflictDoNothing({
        target: [highlights.matchId, highlights.edition, highlights.innings, highlights.language],
      });

    stored.push({
      matchId,
      edition,
      innings: inningsNumber,
      language: pair.language,
      items: pair.items,
      source,
      asOfSeq: finalSeq,
      createdAt: now.toISOString(),
    });

    const summaryEvent = WsSummaryEventSchema.parse({
      type: 'summary',
      matchId,
      edition,
      innings: inningsNumber,
      language: pair.language,
      items: pair.items,
      source,
      asOfSeq: finalSeq,
      serverTime: now.toISOString(),
    });

    if (localBroadcast) {
      localBroadcast(matchId, summaryEvent);
    }
    if (publisher) {
      await publisher.publish(matchId, summaryEvent);
    }
  }

  return stored;
}

export async function listEditionHighlights(
  db: AppDatabase,
  matchId: string,
  edition: number,
): Promise<StoredHighlightSet[]> {
  const rows = await db
    .select()
    .from(highlights)
    .where(and(eq(highlights.matchId, matchId), eq(highlights.edition, edition)))
    .orderBy(asc(highlights.innings), asc(highlights.language));

  return rows.map((row) => ({
    matchId: row.matchId,
    edition: row.edition,
    innings: row.innings,
    language: row.language,
    items: row.items,
    source: row.source,
    asOfSeq: row.asOfSeq,
    createdAt: row.createdAt.toISOString(),
  }));
}
