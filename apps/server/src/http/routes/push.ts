import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '@krikbuzz/shared';
import type { RedisHandle } from '../../lib/redis.js';

const PushSubscriptionSchema = z.object({
  matchId: z.string().trim().min(1).max(64).default('demo'),
  subscription: z.object({
    endpoint: z.string().url(),
    keys: z.object({
      p256dh: z.string().min(1),
      auth: z.string().min(1),
    }),
  }),
});

const UnsubscribeSchema = z.object({
  matchId: z.string().trim().min(1).max(64).default('demo'),
  endpoint: z.string().url(),
});

function subscriptionKey(matchId: string): string {
  return `krikbuzz:push:subs:${matchId}`;
}

function hashEndpoint(endpoint: string): string {
  return crypto.createHash('sha256').update(endpoint).digest('hex');
}

export function createPushRouter(redis: RedisHandle): Router {
  const router = Router();
  const vapidPublicKey = process.env.VAPID_PUBLIC_KEY?.trim() || null;
  const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY?.trim() || null;
  const pushConfigured = Boolean(vapidPublicKey && vapidPrivateKey);

  router.get('/push/vapid-public-key', (_req, res) => {
    res.status(200).json({
      enabled: pushConfigured,
      publicKey: pushConfigured ? vapidPublicKey : null,
    });
  });

  router.post('/push/subscribe', async (req, res, next) => {
    try {
      const body = PushSubscriptionSchema.parse(req.body);
      const id = hashEndpoint(body.subscription.endpoint);
      await redis.client.hset(
        subscriptionKey(body.matchId),
        id,
        JSON.stringify({
          ...body.subscription,
          matchId: body.matchId,
          createdAt: new Date().toISOString(),
        }),
      );
      res.status(201).json({ subscribed: true, matchId: body.matchId });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/push/subscribe', async (req, res, next) => {
    try {
      const body = UnsubscribeSchema.parse(req.body);
      const id = hashEndpoint(body.endpoint);
      const removed = await redis.client.hdel(subscriptionKey(body.matchId), id);
      if (removed === 0) {
        throw new AppError('NOT_FOUND', 'Push subscription not found.');
      }
      res.status(200).json({ unsubscribed: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
