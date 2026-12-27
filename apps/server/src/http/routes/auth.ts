import express, { Router } from 'express';
import { AuthMeResponseSchema } from '@krikbuzz/shared';
import type { ServerEnv } from '../../config/env.js';
import type { AppDatabase } from '../../db/client.js';
import type { RedisHandle } from '../../lib/redis.js';
import { loginUser, revokeSession, signupFan } from '../../services/authService.js';
import { createRequireAuthMiddleware } from '../middleware/auth.js';
import { createSlidingWindowRateLimiter } from '../middleware/rateLimit.js';

export interface AuthRouterOptions {
  db: AppDatabase;
  redis: RedisHandle;
  env: ServerEnv;
  rateLimitNamespace: string;
}

export function createAuthRouter(options: AuthRouterOptions): Router {
  const { db, redis, env, rateLimitNamespace } = options;
  const router = Router();
  const requireAuth = createRequireAuthMiddleware(db);

  // Stricter JSON payload cap for credential endpoints
  router.use(express.json({ limit: '8kb' }));

  const authRateLimiter = createSlidingWindowRateLimiter({
    prefix: `${rateLimitNamespace}:auth`,
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    maxRequests: env.AUTH_RATE_LIMIT_MAX,
    message: 'Too many authentication attempts. Please wait and try again.',
    redis,
  });

  // Never cache responses containing session tokens or user profile details
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.post('/signup', authRateLimiter, async (req, res, next) => {
    try {
      const result = await signupFan(db, req.body, env.SESSION_TTL_SECONDS);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', authRateLimiter, async (req, res, next) => {
    try {
      const result = await loginUser(db, req.body, env.SESSION_TTL_SECONDS);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', requireAuth, async (req, res, next) => {
    try {
      if (req.auth) {
        await revokeSession(db, req.auth.sessionId);
      }
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth, (req, res) => {
    const payload = AuthMeResponseSchema.parse({ user: req.auth!.user });
    res.status(200).json(payload);
  });

  return router;
}
