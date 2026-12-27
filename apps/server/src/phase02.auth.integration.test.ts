import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ApiErrorResponseSchema,
  AskResponseSchema,
  AuthMeResponseSchema,
  AuthResponseSchema,
  BallsResponseSchema,
  ChatListResponseSchema,
  CreateChatResponseSchema,
  CreatePredictionResponseSchema,
  LeaderboardResponseSchema,
  SimulateResponseSchema,
} from '@krikbuzz/shared';
import { createHubApp, type RunningHubApp } from './app.js';
import { parseProvisionAdminArgs } from './cli/provisionAdmin.js';
import { loadEnv } from './config/env.js';
import { sessions, users } from './db/schema.js';
import { seedDatabase } from './db/seed.js';
import { createLogger } from './lib/logger.js';
import { createRedisHandle, type RedisHandle } from './lib/redis.js';
import { hashSessionToken, provisionAdminUser } from './services/authService.js';
import { setupIsolatedTestDb, type IsolatedTestDb } from './test/testDb.js';

function assertNoCredentialLeaks(payload: unknown): void {
  const serialized = JSON.stringify(payload);
  expect(serialized).not.toContain('passwordHash');
  expect(serialized).not.toContain('password_hash');
  expect(serialized).not.toContain('tokenHash');
  expect(serialized).not.toContain('token_hash');
  expect(serialized).not.toContain('$argon2id$');
}

describe('Phase 02 · Authentication, sessions, RBAC, rate limiting, and Ask quotas', () => {
  let testDb: IsolatedTestDb;
  let redis: RedisHandle;
  let hub: RunningHubApp;

  beforeAll(async () => {
    const env = loadEnv({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      AUTH_RATE_LIMIT_MAX: '100',
      ASK_QUOTA_MAX: '5',
      ASK_QUOTA_WINDOW_MS: '60000',
    });
    const logger = createLogger('test-phase02', 'silent');
    testDb = await setupIsolatedTestDb();
    redis = createRedisHandle(env.REDIS_URL, logger);

    hub = createHubApp({
      db: testDb.handle.db,
      redis,
      env,
      logger,
      serveStaticWeb: false,
      rateLimitNamespace: `test-p2-${crypto.randomBytes(4).toString('hex')}`,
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

  it('signs up a fan with Argon2id hash, opaque token hash, normalized email, and usable Bearer token', async () => {
    const signupRes = await request(hub.app)
      .post('/api/auth/signup')
      .send({
        email: '  Aarav.Fan@Example.COM  ',
        password: 'StrongPassword!123',
        name: '  Aarav Sharma  ',
      })
      .expect(201);

    const parsed = AuthResponseSchema.parse(signupRes.body);
    expect(parsed.user.email).toBe('aarav.fan@example.com');
    expect(parsed.user.name).toBe('Aarav Sharma');
    expect(parsed.user.role).toBe('fan');
    expect(parsed.token.length).toBeGreaterThanOrEqual(40);
    assertNoCredentialLeaks(signupRes.body);

    // Verify DB stores Argon2id hash and SHA-256 token hash (never raw password or raw token)
    const [dbUser] = await testDb.handle.db
      .select()
      .from(users)
      .where(eq(users.id, parsed.user.id))
      .limit(1);
    expect(dbUser).toBeDefined();
    expect(dbUser!.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(dbUser!.passwordHash).not.toContain('StrongPassword!123');

    const [dbSession] = await testDb.handle.db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, parsed.user.id))
      .limit(1);
    expect(dbSession).toBeDefined();
    expect(dbSession!.tokenHash).toBe(hashSessionToken(parsed.token));
    expect(dbSession!.tokenHash).not.toBe(parsed.token);
    expect(dbSession!.expiresAt.getTime()).toBeGreaterThan(Date.now());

    // Token works on GET /api/auth/me
    const meRes = await request(hub.app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${parsed.token}`)
      .expect(200);
    const meParsed = AuthMeResponseSchema.parse(meRes.body);
    expect(meParsed.user).toEqual(parsed.user);
    assertNoCredentialLeaks(meRes.body);
  });

  it('rejects duplicate emails across different casing and whitespace with 409', async () => {
    await request(hub.app)
      .post('/api/auth/signup')
      .send({
        email: 'fan@example.com',
        password: 'ValidPassword123',
        name: 'First Fan',
      })
      .expect(201);

    const dupRes = await request(hub.app)
      .post('/api/auth/signup')
      .send({
        email: '  FAN@EXAMPLE.COM ',
        password: 'AnotherPassword123',
        name: 'Second Fan',
      })
      .expect(409);

    const parsedErr = ApiErrorResponseSchema.parse(dupRes.body);
    expect(parsedErr.error.code).toBe('CONFLICT');
    assertNoCredentialLeaks(dupRes.body);
  });

  it('logs in valid users and returns identical generic 401 failures for wrong password or unknown email', async () => {
    await request(hub.app)
      .post('/api/auth/signup')
      .send({
        email: 'cricket.fan@example.com',
        password: 'CorrectPassword!99',
        name: 'Priya',
      })
      .expect(201);

    const loginRes = await request(hub.app)
      .post('/api/auth/login')
      .send({
        email: '  CRICKET.FAN@example.com ',
        password: 'CorrectPassword!99',
      })
      .expect(200);
    const parsedLogin = AuthResponseSchema.parse(loginRes.body);
    expect(parsedLogin.user.role).toBe('fan');
    assertNoCredentialLeaks(loginRes.body);

    const wrongPwRes = await request(hub.app)
      .post('/api/auth/login')
      .send({
        email: 'cricket.fan@example.com',
        password: 'WrongPassword!00',
      })
      .expect(401);

    const unknownEmailRes = await request(hub.app)
      .post('/api/auth/login')
      .send({
        email: 'nobody@example.com',
        password: 'WrongPassword!00',
      })
      .expect(401);

    expect(wrongPwRes.body).toEqual(unknownEmailRes.body);
    expect(ApiErrorResponseSchema.parse(wrongPwRes.body).error).toMatchObject({
      code: 'UNAUTHORIZED',
      message: 'Invalid email or password.',
    });
  });

  it('rejects expired and revoked (logged-out) Bearer tokens with 401', async () => {
    const signupRes = await request(hub.app)
      .post('/api/auth/signup')
      .send({
        email: 'session.test@example.com',
        password: 'SessionPassword123',
        name: 'Session Fan',
      })
      .expect(201);
    const tokenA = signupRes.body.token as string;

    // Logout revokes tokenA
    await request(hub.app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(204);

    // Revoked token is immediately rejected
    await request(hub.app).get('/api/auth/me').set('Authorization', `Bearer ${tokenA}`).expect(401);

    // Fresh login produces tokenB; expire it in DB and confirm 401
    const loginRes = await request(hub.app)
      .post('/api/auth/login')
      .send({
        email: 'session.test@example.com',
        password: 'SessionPassword123',
      })
      .expect(200);
    const tokenB = loginRes.body.token as string;

    await testDb.handle.db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(sessions.tokenHash, hashSessionToken(tokenB)));

    await request(hub.app).get('/api/auth/me').set('Authorization', `Bearer ${tokenB}`).expect(401);
  });

  it('prevents role injection on public signup and enforces fan 403 on admin simulate', async () => {
    const injectedSignup = await request(hub.app)
      .post('/api/auth/signup')
      .send({
        email: 'attacker@example.com',
        password: 'AttackerPassword123',
        name: 'Role Escalator',
        role: 'admin',
      })
      .expect(201);

    const parsed = AuthResponseSchema.parse(injectedSignup.body);
    expect(parsed.user.role).toBe('fan');

    const [dbUser] = await testDb.handle.db
      .select()
      .from(users)
      .where(eq(users.id, parsed.user.id))
      .limit(1);
    expect(dbUser!.role).toBe('fan');

    // Fan token receives 403 FORBIDDEN on admin simulate endpoint
    const simRes = await request(hub.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${parsed.token}`)
      .expect(403);
    expect(ApiErrorResponseSchema.parse(simRes.body).error.code).toBe('FORBIDDEN');
  });

  it('allows public readers on match/balls/leaderboard/chat and enforces 401 for anonymous writes', async () => {
    // Public reads succeed without auth
    await request(hub.app).get('/api/matches').expect(200);
    const ballsRes = await request(hub.app).get('/api/matches/demo/balls?since=0').expect(200);
    expect(BallsResponseSchema.parse(ballsRes.body).balls).toEqual([]);

    const lbRes = await request(hub.app).get('/api/matches/demo/leaderboard').expect(200);
    expect(LeaderboardResponseSchema.parse(lbRes.body).entries).toEqual([]);

    const chatRes = await request(hub.app).get('/api/matches/demo/chat').expect(200);
    expect(ChatListResponseSchema.parse(chatRes.body).messages).toEqual([]);

    // Anonymous protected writes return 401
    await request(hub.app)
      .post('/api/matches/demo/predictions')
      .send({ innings: 1, over: 1, bucket: '6-10' })
      .expect(401);

    await request(hub.app)
      .post('/api/matches/demo/chat')
      .send({ text: 'Hello everyone!' })
      .expect(401);

    await request(hub.app).post('/api/matches/demo/simulate').expect(401);
    await request(hub.app).get('/api/auth/me').expect(401);
    await request(hub.app).post('/api/auth/logout').expect(401);
  });

  it('allows authenticated fans to submit predictions and chat without exposing emails or credential hashes', async () => {
    const fanAuth = await request(hub.app)
      .post('/api/auth/signup')
      .send({
        email: 'private.fan.email@example.com',
        password: 'FanPassword123',
        name: 'Vikram',
      })
      .expect(201);
    const fanToken = fanAuth.body.token as string;

    const predRes = await request(hub.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: '6-10' })
      .expect(201);
    expect(CreatePredictionResponseSchema.parse(predRes.body).prediction).toMatchObject({
      matchId: 'demo',
      edition: 1,
      innings: 1,
      over: 1,
      bucket: '6-10',
    });
    assertNoCredentialLeaks(predRes.body);

    const chatPostRes = await request(hub.app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'Come on India!' })
      .expect(201);
    const createdChat = CreateChatResponseSchema.parse(chatPostRes.body).message;
    expect(createdChat.authorName).toBe('Vikram');
    assertNoCredentialLeaks(chatPostRes.body);
    expect(JSON.stringify(chatPostRes.body)).not.toContain('private.fan.email@example.com');

    // Public chat history must also never expose email or credential hashes
    const publicChatRes = await request(hub.app).get('/api/matches/demo/chat').expect(200);
    expect(publicChatRes.body.messages).toHaveLength(1);
    assertNoCredentialLeaks(publicChatRes.body);
    expect(JSON.stringify(publicChatRes.body)).not.toContain('private.fan.email@example.com');
  });

  it('provisions admins via server-side CLI helper and authorizes admin on POST /api/matches/:id/simulate', async () => {
    expect(
      parseProvisionAdminArgs([
        '--email',
        'ops@example.com',
        '--name',
        'Match Ops',
        '--password',
        'OpsPassword!123',
        '--test',
      ]),
    ).toEqual({
      email: 'ops@example.com',
      name: 'Match Ops',
      password: 'OpsPassword!123',
      testDb: true,
      help: false,
    });

    const provisioned = await provisionAdminUser(testDb.handle.db, {
      email: 'Match.Ops@Example.com',
      name: 'Match Ops',
      password: 'AdminSecretPassword!123',
    });
    expect(provisioned.action).toBe('created');
    expect(provisioned.user.role).toBe('admin');
    expect(provisioned.user.email).toBe('match.ops@example.com');
    assertNoCredentialLeaks(provisioned);

    const loginRes = await request(hub.app)
      .post('/api/auth/login')
      .send({
        email: 'match.ops@example.com',
        password: 'AdminSecretPassword!123',
      })
      .expect(200);
    const adminAuth = AuthResponseSchema.parse(loginRes.body);
    expect(adminAuth.user.role).toBe('admin');
    assertNoCredentialLeaks(loginRes.body);

    const simRes = await request(hub.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminAuth.token}`)
      .expect(200);
    const simParsed = SimulateResponseSchema.parse(simRes.body);
    expect(simParsed).toMatchObject({
      accepted: true,
      matchId: 'demo',
      edition: 1,
      lastSeq: 1,
    });
    expect(simParsed.delivery?.seq).toBe(1);
    expect(simParsed.snapshot?.lastSeq).toBe(1);
  });

  it('keeps Ask publicly accessible while enforcing server-side quotas (429 + Retry-After)', async () => {
    // ASK_QUOTA_MAX is 5 in this suite
    for (let i = 0; i < 5; i++) {
      const res = await request(hub.app)
        .post('/api/matches/demo/ask')
        .send({ question: 'What is the current score?' })
        .expect(200);
      const parsed = AskResponseSchema.parse(res.body);
      expect(parsed.answer).toContain('India vs Australia');
      assertNoCredentialLeaks(res.body);
    }

    const blockedRes = await request(hub.app)
      .post('/api/matches/demo/ask')
      .send({ question: 'One more question beyond quota' })
      .expect(429);
    expect(ApiErrorResponseSchema.parse(blockedRes.body).error.code).toBe('RATE_LIMITED');
    expect(Number(blockedRes.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('enforces auth rate limits and request body size limits cleanly', async () => {
    // Oversized body on auth route (> 8kb) returns structured 413 JSON
    const hugeBodyRes = await request(hub.app)
      .post('/api/auth/login')
      .send({
        email: 'big@example.com',
        password: 'x'.repeat(12_000),
      })
      .expect(413);
    expect(ApiErrorResponseSchema.parse(hugeBodyRes.body).error.code).toBe('PAYLOAD_TOO_LARGE');

    // Dedicated strict rate-limited hub instance (max 3 auth calls / min)
    const strictEnv = loadEnv({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      AUTH_RATE_LIMIT_MAX: '3',
      AUTH_RATE_LIMIT_WINDOW_MS: '60000',
    });
    const strictHub = createHubApp({
      db: testDb.handle.db,
      redis,
      env: strictEnv,
      logger: createLogger('test-rl', 'silent'),
      serveStaticWeb: false,
      rateLimitNamespace: `test-rl-${crypto.randomBytes(4).toString('hex')}`,
    });

    try {
      for (let i = 0; i < 3; i++) {
        await request(strictHub.app)
          .post('/api/auth/login')
          .send({ email: 'nobody@example.com', password: 'WrongPassword123' })
          .expect(401);
      }

      const rateLimitedRes = await request(strictHub.app)
        .post('/api/auth/login')
        .send({ email: 'nobody@example.com', password: 'WrongPassword123' })
        .expect(429);
      expect(ApiErrorResponseSchema.parse(rateLimitedRes.body).error.code).toBe('RATE_LIMITED');
      expect(Number(rateLimitedRes.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    } finally {
      await strictHub.close();
    }
  });
});
