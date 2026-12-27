import crypto from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BallsResponseSchema,
  MatchDetailResponseSchema,
  MatchScorecardResponseSchema,
  SimulateResponseSchema,
} from '@krikbuzz/shared';
import { createHubApp, type RunningHubApp } from './app.js';
import { loadEnv } from './config/env.js';
import { DEMO_MATCH_ID } from './db/demoFixture.js';
import { commentaryJobs, deliveries, eventOutbox, matchEditions, matches } from './db/schema.js';
import { seedDatabase } from './db/seed.js';
import { reconstructEditionSnapshot, type OverSettlementSignal } from './engine/cricketReducer.js';
import { createLogger } from './lib/logger.js';
import { createRedisHandle, type RedisHandle } from './lib/redis.js';
import { provisionAdminUser } from './services/authService.js';
import { advanceMatchDelivery } from './services/deliveryService.js';
import { setupIsolatedTestDb, type IsolatedTestDb } from './test/testDb.js';
import { SimulatorWorker } from './worker/simulator.js';

describe('Phase 03 · Transactional delivery engine, concurrency lock, restart, looping & interval', () => {
  let testDb: IsolatedTestDb;
  let redis: RedisHandle;
  let hub: RunningHubApp;

  beforeAll(async () => {
    const env = loadEnv({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      SIMULATOR_INTERVAL_MS: '2400',
    });
    const logger = createLogger('test-phase03', 'silent');
    testDb = await setupIsolatedTestDb();
    redis = createRedisHandle(env.REDIS_URL, logger);

    hub = createHubApp({
      db: testDb.handle.db,
      redis,
      env,
      logger,
      serveStaticWeb: false,
      rateLimitNamespace: `test-p3-${crypto.randomBytes(4).toString('hex')}`,
    });
  });

  afterAll(async () => {
    if (hub) {
      await hub.close();
    }
    if (redis) {
      await redis.close();
    }
    if (testDb) {
      await testDb.close();
    }
  });

  beforeEach(async () => {
    await testDb.truncateAll();
    await seedDatabase(testDb.handle.db);
  });

  it('commits delivery, snapshot, commentary_jobs, event_outbox, and invokes Phase 06 settlement hook atomically', async () => {
    const settledEvents: OverSettlementSignal[] = [];
    const baseTime = Date.UTC(2026, 11, 27, 12, 0, 0);

    // Bowl a complete over with 1 wide + 6 legal balls (total 9 runs: 1Wd + 0 + 1 + 4 + 0 + 2 + 1 = 9)
    const scripted = [
      { runsBat: 0, runsExtra: 1, extraType: 'wide' as const, isWicket: false },
      { runsBat: 0, runsExtra: 0, extraType: 'none' as const, isWicket: false },
      { runsBat: 1, runsExtra: 0, extraType: 'none' as const, isWicket: false },
      { runsBat: 4, runsExtra: 0, extraType: 'none' as const, isWicket: false },
      { runsBat: 0, runsExtra: 0, extraType: 'none' as const, isWicket: false },
      { runsBat: 2, runsExtra: 0, extraType: 'none' as const, isWicket: false },
      { runsBat: 1, runsExtra: 0, extraType: 'none' as const, isWicket: false },
    ];

    for (let i = 0; i < scripted.length; i++) {
      const res = await advanceMatchDelivery(testDb.handle.db, {
        matchId: DEMO_MATCH_ID,
        intervalMs: 2400,
        respectDueTime: false,
        overrideOutcome: scripted[i],
        now: new Date(baseTime + i * 2400),
        hooks: {
          onOverSettlement: async (_tx, signal) => {
            settledEvents.push(signal);
          },
        },
      });
      expect(res.status).toBe('advanced');
    }

    // Settlement hook fired exactly once at the 6th legal ball (seq 7) with exact 9 runs
    expect(settledEvents).toEqual([
      {
        matchId: 'demo',
        edition: 1,
        innings: 1,
        over: 1,
        actualRuns: 9,
        legalBallsInOver: 6,
        completedNaturally: true,
        finalSeq: 7,
      },
    ]);

    // Verify durable commentary_jobs and event_outbox rows exist for every seq 1..7
    const jobs = await testDb.handle.db
      .select()
      .from(commentaryJobs)
      .where(eq(commentaryJobs.matchId, DEMO_MATCH_ID))
      .orderBy(asc(commentaryJobs.seq));
    expect(jobs.map((j) => j.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);

    const outboxRows = await testDb.handle.db
      .select()
      .from(eventOutbox)
      .where(eq(eventOutbox.matchId, DEMO_MATCH_ID))
      .orderBy(asc(eventOutbox.seq));
    expect(outboxRows.map((o) => o.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(outboxRows[0]?.eventType).toBe('ball');
    expect(outboxRows[0]?.dedupeKey).toBe('ball:demo:1');

    // Verify GET /api/matches/demo/balls?since=<seq> returns ascending seq > since
    const allBallsRes = await request(hub.app).get('/api/matches/demo/balls?since=0').expect(200);
    const allBalls = BallsResponseSchema.parse(allBallsRes.body).balls;
    expect(allBalls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);

    const deltaBallsRes = await request(hub.app).get('/api/matches/demo/balls?since=4').expect(200);
    const deltaBalls = BallsResponseSchema.parse(deltaBallsRes.body).balls;
    expect(deltaBalls.map((b) => b.seq)).toEqual([5, 6, 7]);

    // Verify consistent snapshot on GET /api/matches/demo without needing full history
    const detailRes = await request(hub.app).get('/api/matches/demo').expect(200);
    const matchDetail = MatchDetailResponseSchema.parse(detailRes.body).match;
    expect(matchDetail.lastSeq).toBe(7);
    expect(matchDetail.snapshot.score).toMatchObject({
      runs: 9,
      wickets: 0,
      legalBalls: 6,
      oversDisplay: '1.0',
    });
    expect(matchDetail.snapshot.crr).toBe(9);
    expect(matchDetail.nextPrediction).toMatchObject({
      open: true,
      edition: 1,
      innings: 1,
      over: 2,
    });

    // Verify GET /api/matches/demo/scorecard returns full batting, bowling, extras, and over breakdown
    const scRes = await request(hub.app).get('/api/matches/demo/scorecard').expect(200);
    const sc = MatchScorecardResponseSchema.parse(scRes.body);
    expect(sc.edition).toBe(1);
    expect(sc.lastSeq).toBe(7);
    expect(sc.innings).toHaveLength(1);
    expect(sc.innings[0]!.runs).toBe(9);
    expect(sc.innings[0]!.extras.wide).toBe(1);
    expect(sc.innings[0]!.overs).toHaveLength(1);
    expect(sc.innings[0]!.overs[0]!.runs).toBe(9);
  });

  it('prevents duplicate workers from double-advancing the same tick using DB row lock + next_due_at', async () => {
    const logger = createLogger('test-dup-workers', 'silent');
    const workerA = new SimulatorWorker({
      db: testDb.handle.db,
      redis,
      logger,
      matchId: DEMO_MATCH_ID,
      intervalMs: 2400,
      heartbeatMs: 5000,
    });
    const workerB = new SimulatorWorker({
      db: testDb.handle.db,
      redis,
      logger,
      matchId: DEMO_MATCH_ID,
      intervalMs: 2400,
      heartbeatMs: 5000,
    });

    const tickTime = new Date(Date.now() + 1000);
    const [resA, resB] = await Promise.all([
      workerA.tick({ now: tickTime }),
      workerB.tick({ now: tickTime }),
    ]);

    const advancedCount = [resA, resB].filter((r) => r.advanced).length;
    expect(advancedCount).toBe(1);

    const [matchRow] = await testDb.handle.db
      .select()
      .from(matches)
      .where(eq(matches.id, DEMO_MATCH_ID));
    expect(matchRow?.lastSeq).toBe(1);

    const committed = await testDb.handle.db
      .select()
      .from(deliveries)
      .where(eq(deliveries.matchId, DEMO_MATCH_ID));
    expect(committed).toHaveLength(1);
    expect(committed[0]?.seq).toBe(1);
  });

  it('resumes seamlessly from committed state after worker restart mid-over', async () => {
    const logger = createLogger('test-restart', 'silent');
    const startMs = Date.now() + 1000;

    // Worker 1 advances 9 deliveries (stops mid-over 2)
    const worker1 = new SimulatorWorker({
      db: testDb.handle.db,
      redis,
      logger,
      matchId: DEMO_MATCH_ID,
      intervalMs: 2400,
      heartbeatMs: 5000,
    });
    for (let i = 0; i < 9; i++) {
      const r = await worker1.tick({ now: new Date(startMs + i * 2400) });
      expect(r.advanced).toBe(true);
    }
    worker1.stop();

    // Simulate process restart: instantiate brand-new Worker 2 and advance 9 more deliveries
    const worker2 = new SimulatorWorker({
      db: testDb.handle.db,
      redis,
      logger,
      matchId: DEMO_MATCH_ID,
      intervalMs: 2400,
      heartbeatMs: 5000,
    });
    for (let i = 9; i < 18; i++) {
      const r = await worker2.tick({ now: new Date(startMs + i * 2400) });
      expect(r.advanced).toBe(true);
    }
    worker2.stop();

    const ballsRes = await request(hub.app).get('/api/matches/demo/balls?since=0').expect(200);
    const balls = BallsResponseSchema.parse(ballsRes.body).balls;
    expect(balls.map((b) => b.seq)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));

    // Verify persisted snapshot matches full pure reconstruction from stored deliveries
    const [matchRow] = await testDb.handle.db
      .select()
      .from(matches)
      .where(eq(matches.id, DEMO_MATCH_ID));

    const reconstructed = reconstructEditionSnapshot({
      matchId: DEMO_MATCH_ID,
      title: matchRow!.title,
      oversLimit: matchRow!.oversLimit,
      edition: 1,
      startSeq: 0,
      homeTeam: matchRow!.teams.home,
      awayTeam: matchRow!.teams.away,
      battingFirstCode: 'IND',
      deliveries: balls,
    });

    expect(reconstructed.snapshot).toEqual(matchRow!.snapshot);
  });

  it('maintains monotonic seq across two complete 20-over simulated matches into edition 3 with historic balls queryable', async () => {
    let clockMs = Date.now() + 1000;
    let reachedEdition3 = false;
    let totalTicks = 0;

    // Advance until Edition 1 and Edition 2 both complete and Edition 3 bowls its first 2 balls
    while (totalTicks < 900) {
      totalTicks += 1;
      clockMs += 2400;
      const res = await advanceMatchDelivery(testDb.handle.db, {
        matchId: DEMO_MATCH_ID,
        intervalMs: 2400,
        respectDueTime: true,
        now: new Date(clockMs),
      });
      expect(res.status).toBe('advanced');
      if (res.status === 'advanced' && res.edition === 3 && res.delivery.ballInOver >= 1) {
        reachedEdition3 = true;
        break;
      }
    }

    expect(reachedEdition3).toBe(true);

    // Verify 3 match_editions exist: 1 completed, 2 completed, 3 live
    const editionRows = await testDb.handle.db
      .select()
      .from(matchEditions)
      .where(eq(matchEditions.matchId, DEMO_MATCH_ID))
      .orderBy(asc(matchEditions.edition));

    expect(editionRows.map((e) => ({ edition: e.edition, status: e.status }))).toEqual([
      { edition: 1, status: 'completed' },
      { edition: 2, status: 'completed' },
      { edition: 3, status: 'live' },
    ]);
    expect(editionRows[0]!.endSeq).toBeGreaterThan(0);
    expect(editionRows[1]!.startSeq).toBe(editionRows[0]!.endSeq);
    expect(editionRows[1]!.endSeq).toBeGreaterThan(editionRows[0]!.endSeq!);
    expect(editionRows[2]!.startSeq).toBe(editionRows[1]!.endSeq);

    // Verify ALL historic deliveries across Editions 1, 2, and 3 are queryable & strictly monotonic 1..N
    const ballsRes = await request(hub.app).get('/api/matches/demo/balls?since=0').expect(200);
    const allBalls = BallsResponseSchema.parse(ballsRes.body).balls;
    expect(allBalls.length).toBe(totalTicks);

    for (let i = 0; i < allBalls.length; i++) {
      expect(allBalls[i]!.seq).toBe(i + 1);
    }

    // Verify Edition 2 reconstruction matches Edition 2's final committed delivery snapshot
    const [matchRow] = await testDb.handle.db
      .select()
      .from(matches)
      .where(eq(matches.id, DEMO_MATCH_ID));
    const edition2Balls = allBalls.filter((b) => b.edition === 2);
    expect(edition2Balls.length).toBeGreaterThan(0);

    const ed2Reconstructed = reconstructEditionSnapshot({
      matchId: DEMO_MATCH_ID,
      title: matchRow!.title,
      oversLimit: matchRow!.oversLimit,
      edition: 2,
      startSeq: editionRows[1]!.startSeq,
      homeTeam: matchRow!.teams.home,
      awayTeam: matchRow!.teams.away,
      battingFirstCode: editionRows[1]!.tossWinner,
      deliveries: edition2Balls,
    });
    expect(ed2Reconstructed.snapshot).toEqual(edition2Balls[edition2Balls.length - 1]!.snapshot);
  }, 45_000);

  it('routes admin POST /api/matches/:id/simulate through the exact serialized write path', async () => {
    await provisionAdminUser(testDb.handle.db, {
      email: 'sim-admin@example.com',
      name: 'Sim Admin',
      password: 'AdminPassword!123',
    });

    const loginRes = await request(hub.app)
      .post('/api/auth/login')
      .send({ email: 'sim-admin@example.com', password: 'AdminPassword!123' })
      .expect(200);
    const adminToken = loginRes.body.token as string;

    const simRes = await request(hub.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        outcome: {
          runsBat: 6,
          runsExtra: 0,
          extraType: 'none',
          isWicket: false,
        },
      })
      .expect(200);

    const parsed = SimulateResponseSchema.parse(simRes.body);
    expect(parsed.lastSeq).toBe(1);
    expect(parsed.delivery?.outcome.runsBat).toBe(6);
    expect(parsed.delivery?.outcome.outcomeCode).toBe('6');
    expect(parsed.snapshot?.score.runs).toBe(6);

    // Reject illegal dismissal override cleanly with 400
    await request(hub.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        outcome: {
          runsBat: 0,
          runsExtra: 1,
          extraType: 'no_ball',
          isWicket: true,
          wicketType: 'bowled',
        },
      })
      .expect(400);
  });

  it('delivers actual wall-clock ticks near 2.4 seconds (< 3.0s contract) independently of visitors', async () => {
    const logger = createLogger('test-interval', 'silent');
    const worker = new SimulatorWorker({
      db: testDb.handle.db,
      redis,
      logger,
      matchId: DEMO_MATCH_ID,
      intervalMs: 2400,
      heartbeatMs: 5000,
    });

    await worker.start();
    try {
      // Wait ~5.6 seconds so initial tick (seq 1) + 2 scheduled ticks (seq 2, seq 3) commit
      const deadline = Date.now() + 8500;
      let count = 0;
      while (Date.now() < deadline) {
        const rows = await testDb.handle.db
          .select({ seq: deliveries.seq, createdAt: deliveries.createdAt })
          .from(deliveries)
          .where(eq(deliveries.matchId, DEMO_MATCH_ID))
          .orderBy(asc(deliveries.seq));
        count = rows.length;
        if (count >= 3) {
          const delta1 = rows[1]!.createdAt.getTime() - rows[0]!.createdAt.getTime();
          const delta2 = rows[2]!.createdAt.getTime() - rows[1]!.createdAt.getTime();
          expect(delta1).toBeGreaterThanOrEqual(2100);
          expect(delta1).toBeLessThan(3000);
          expect(delta2).toBeGreaterThanOrEqual(2100);
          expect(delta2).toBeLessThan(3000);
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      expect(count).toBeGreaterThanOrEqual(3);
    } finally {
      worker.stop();
    }
  }, 15_000);
});
