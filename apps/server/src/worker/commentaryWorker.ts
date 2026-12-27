import { and, asc, eq, lte } from 'drizzle-orm';
import type { Logger } from 'pino';
import { z } from 'zod';
import { WsCommentaryEventSchema, type WsCommentaryEvent } from '@krikbuzz/shared';
import type { AppDatabase } from '../db/client.js';
import { commentaryJobs, deliveries, matches } from '../db/schema.js';
import type { LlmAdapter } from '../lib/llmAdapter.js';
import type { RealtimePublisher } from '../lib/realtimeBus.js';

const CommentaryChoiceSchema = z.object({
  style: z.enum([
    'crisp_boundary',
    'towering_six',
    'clinical_wicket',
    'tight_dot',
    'smart_rotation',
    'extra_pressure',
  ]),
  tag: z.enum(['electric', 'composed', 'dramatic', 'clinical']),
});

type CommentaryChoice = z.infer<typeof CommentaryChoiceSchema>;

function renderVerifiedCommentaryLine(
  facts: {
    bowlerName: string;
    strikerName: string;
    runsBat: number;
    runsExtra: number;
    runsTotal: number;
    extraType: string;
    isWicket: boolean;
    wicketType: string | null;
    isBoundary: boolean;
    boundaryType: string | null;
    over: number;
    ballInOver: number;
    scoreDisplay: string;
  },
  choice: CommentaryChoice,
): string {
  const { bowlerName, strikerName, scoreDisplay } = facts;

  if (facts.isWicket) {
    const how = facts.wicketType ? facts.wicketType.replace('_', ' ') : 'out';
    const prefix =
      choice.tag === 'dramatic'
        ? 'Huge breakthrough!'
        : choice.tag === 'electric'
          ? 'Timber & roar!'
          : 'Clinical strike!';
    return `${prefix} ${bowlerName} dismisses ${strikerName} (${how}) — ${scoreDisplay}.`;
  }

  if (facts.isBoundary && facts.boundaryType === '6') {
    const lead =
      choice.tag === 'electric'
        ? 'Launched into the night sky!'
        : choice.tag === 'dramatic'
          ? 'Massive maximum!'
          : 'Cleanly struck for SIX!';
    return `${lead} ${strikerName} sends ${bowlerName} over the rope (${scoreDisplay}).`;
  }

  if (facts.isBoundary && facts.boundaryType === '4') {
    const lead =
      choice.tag === 'clinical'
        ? 'Precision timing for FOUR!'
        : choice.tag === 'electric'
          ? 'Cracking boundary!'
          : 'Pierces the infield for FOUR!';
    return `${lead} ${strikerName} takes ${facts.runsBat} off ${bowlerName} (${scoreDisplay}).`;
  }

  if (facts.extraType !== 'none') {
    const extraLabel = facts.extraType.replace('_', ' ');
    return `Extra pressure on ${bowlerName}: ${extraLabel} adds ${facts.runsTotal} run${facts.runsTotal === 1 ? '' : 's'} (${scoreDisplay}).`;
  }

  if (facts.runsTotal === 0) {
    return `Disciplined dot ball from ${bowlerName} to ${strikerName}; pressure builds (${scoreDisplay}).`;
  }

  return `Smart strike rotation: ${strikerName} works ${bowlerName} for ${facts.runsTotal} run${facts.runsTotal === 1 ? '' : 's'} (${scoreDisplay}).`;
}

export interface ProcessCommentaryOptions {
  batchSize?: number;
  publisher?: RealtimePublisher;
  localBroadcast?: (matchId: string, event: WsCommentaryEvent) => void;
  logger?: Logger;
  now?: Date;
}

export interface CommentaryBatchStats {
  processed: number;
  patchedAi: number;
  failed: number;
}

/**
 * Processes pending idempotent commentary jobs keyed by (match_id, seq).
 *
 * Groundedness guarantees:
 * - Sends ONLY structured facts from the persisted delivery to the LLM.
 * - Model chooses only a constrained template style + tone; all player names,
 *   runs, wicket types, and scores are rendered strictly in code.
 * - Publishes a `type: "commentary"` patch keyed by seq (never a second `ball` event).
 * - Runs completely asynchronously from live delivery commits.
 */
export async function processPendingCommentaryJobs(
  db: AppDatabase,
  llm: LlmAdapter,
  options: ProcessCommentaryOptions = {},
): Promise<CommentaryBatchStats> {
  const now = options.now ?? new Date();
  const batchSize = options.batchSize ?? 5;

  const jobs = await db
    .select()
    .from(commentaryJobs)
    .where(and(eq(commentaryJobs.status, 'pending'), lte(commentaryJobs.nextAttemptAt, now)))
    .orderBy(asc(commentaryJobs.createdAt), asc(commentaryJobs.seq))
    .limit(batchSize);

  const stats: CommentaryBatchStats = { processed: 0, patchedAi: 0, failed: 0 };

  for (const job of jobs) {
    stats.processed += 1;

    // Claim job atomically
    const [claimed] = await db
      .update(commentaryJobs)
      .set({
        status: 'processing',
        attempts: job.attempts + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(commentaryJobs.id, job.id), eq(commentaryJobs.status, 'pending')))
      .returning();

    if (!claimed) {
      continue;
    }

    try {
      const [deliveryRow] = await db
        .select()
        .from(deliveries)
        .where(and(eq(deliveries.matchId, job.matchId), eq(deliveries.seq, job.seq)))
        .limit(1);

      const [matchRow] = await db
        .select()
        .from(matches)
        .where(eq(matches.id, job.matchId))
        .limit(1);

      if (!deliveryRow || !matchRow) {
        await db
          .update(commentaryJobs)
          .set({ status: 'failed', lastError: 'Delivery or match not found', updatedAt: new Date() })
          .where(eq(commentaryJobs.id, job.id));
        stats.failed += 1;
        continue;
      }

      if (llm.kind === 'none') {
        // Honest degraded behavior: keep deterministic commentary intact and complete job
        await db
          .update(commentaryJobs)
          .set({
            status: 'completed',
            lastError: 'LLM_PROVIDER=none; kept deterministic commentary',
            completedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(commentaryJobs.id, job.id));
        continue;
      }

      const allPlayers = [...matchRow.teams.home.players, ...matchRow.teams.away.players];
      const findName = (id: string) => allPlayers.find((p) => p.id === id)?.shortName ?? id;
      const strikerName = findName(deliveryRow.strikerId);
      const bowlerName = findName(deliveryRow.bowlerId);
      const snap = deliveryRow.snapshot;
      const scoreDisplay = `${snap.battingTeamCode} ${snap.score.runs}/${snap.score.wickets}`;

      const structuredFacts = {
        over: deliveryRow.over,
        ballInOver: deliveryRow.ballInOver,
        legalBall: deliveryRow.legalBall,
        runsBat: deliveryRow.runsBat,
        runsExtra: deliveryRow.runsExtra,
        runsTotal: deliveryRow.runsTotal,
        extraType: deliveryRow.extraType,
        isWicket: deliveryRow.isWicket,
        wicketType: deliveryRow.wicketType,
        isBoundary: deliveryRow.isBoundary,
        boundaryType: deliveryRow.boundaryType,
        score: `${snap.score.runs}/${snap.score.wickets}`,
      };

      const aiRes = await llm.generateJson({
        systemPrompt:
          'You select a cricket broadcast commentary phrasing style from structured delivery facts. Return ONLY JSON: {"style":"crisp_boundary"|"towering_six"|"clinical_wicket"|"tight_dot"|"smart_rotation"|"extra_pressure","tag":"electric"|"composed"|"dramatic"|"clinical"}.',
        userPrompt: JSON.stringify(structuredFacts),
        schema: CommentaryChoiceSchema,
        timeoutMs: 12_000,
      });

      if (!aiRes.ok) {
        const shouldRetry = aiRes.retryable && claimed.attempts < 3;
        await db
          .update(commentaryJobs)
          .set({
            status: shouldRetry ? 'pending' : 'failed',
            lastError: aiRes.error,
            nextAttemptAt: new Date(Date.now() + claimed.attempts * 3000),
            updatedAt: new Date(),
          })
          .where(eq(commentaryJobs.id, job.id));
        stats.failed += 1;
        continue;
      }

      const renderedText = renderVerifiedCommentaryLine(
        {
          bowlerName,
          strikerName,
          runsBat: deliveryRow.runsBat,
          runsExtra: deliveryRow.runsExtra,
          runsTotal: deliveryRow.runsTotal,
          extraType: deliveryRow.extraType,
          isWicket: deliveryRow.isWicket,
          wicketType: deliveryRow.wicketType,
          isBoundary: deliveryRow.isBoundary,
          boundaryType: deliveryRow.boundaryType,
          over: deliveryRow.over,
          ballInOver: deliveryRow.ballInOver,
          scoreDisplay,
        },
        aiRes.data,
      );

      await db
        .update(deliveries)
        .set({
          commentaryText: renderedText,
          commentarySource: 'ai',
        })
        .where(and(eq(deliveries.matchId, job.matchId), eq(deliveries.seq, job.seq)));

      await db
        .update(commentaryJobs)
        .set({
          status: 'completed',
          lastError: null,
          completedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(commentaryJobs.id, job.id));

      const patchEvent = WsCommentaryEventSchema.parse({
        type: 'commentary',
        matchId: job.matchId,
        seq: job.seq,
        text: renderedText,
        source: 'ai',
        serverTime: new Date().toISOString(),
      });

      if (options.localBroadcast) {
        options.localBroadcast(job.matchId, patchEvent);
      }
      if (options.publisher) {
        await options.publisher.publish(job.matchId, patchEvent);
      }

      stats.patchedAi += 1;
    } catch (err) {
      await db
        .update(commentaryJobs)
        .set({
          status: claimed.attempts < 3 ? 'pending' : 'failed',
          lastError: err instanceof Error ? err.message : 'Commentary worker error',
          nextAttemptAt: new Date(Date.now() + 3000),
          updatedAt: new Date(),
        })
        .where(eq(commentaryJobs.id, job.id));
      stats.failed += 1;
    }
  }

  return stats;
}

export class CommentaryWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private inFlight = false;

  constructor(
    private readonly db: AppDatabase,
    private readonly llm: LlmAdapter,
    private readonly options: ProcessCommentaryOptions & { pollIntervalMs?: number } = {},
  ) {}

  public start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    const interval = this.options.pollIntervalMs ?? 2000;
    this.timer = setInterval(() => {
      if (this.inFlight) {
        return;
      }
      this.inFlight = true;
      void processPendingCommentaryJobs(this.db, this.llm, this.options).finally(() => {
        this.inFlight = false;
      });
    }, interval);
  }

  public stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
