import crypto from 'node:crypto';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { WsServerEventSchema, type WsServerEvent } from '@krikbuzz/shared';
import type { RedisHandle } from './redis.js';

export const MATCH_EVENT_CHANNEL_PREFIX = 'krikbuzz:match-events:';

interface BusEnvelope {
  originId: string;
  event: WsServerEvent;
}

export function getMatchEventChannel(matchId: string, namespace: string = 'default'): string {
  return `${MATCH_EVENT_CHANNEL_PREFIX}${namespace}:${matchId}`;
}

export function getMatchEventPattern(namespace: string = 'default'): string {
  return `${MATCH_EVENT_CHANNEL_PREFIX}${namespace}:*`;
}

export interface RealtimePublisher {
  originId: string;
  publish: (matchId: string, event: WsServerEvent) => Promise<boolean>;
}

/**
 * Publishes committed match events to Redis Pub/Sub for immediate post-commit fan-out
 * across independent worker and hub processes. Never blocks or throws on Redis failure
 * because PostgreSQL remains the durable source of truth.
 */
export function createRedisEventPublisher(
  redis: RedisHandle,
  logger: Logger,
  namespace: string = 'default',
  originId: string = crypto.randomUUID(),
): RealtimePublisher {
  return {
    originId,
    publish: async (matchId: string, event: WsServerEvent): Promise<boolean> => {
      try {
        if (redis.client.status === 'wait') {
          await redis.client.connect();
        }
        if (redis.client.status !== 'ready') {
          return false;
        }
        const channel = getMatchEventChannel(matchId, namespace);
        const envelope: BusEnvelope = { originId, event };
        await redis.client.publish(channel, JSON.stringify(envelope));
        return true;
      } catch (err) {
        logger.warn(
          { err: err instanceof Error ? err.message : String(err), matchId, type: event.type },
          'Failed to publish realtime event to Redis (DB outbox remains durable)',
        );
        return false;
      }
    },
  };
}

export interface RealtimeSubscriber {
  start: () => Promise<boolean>;
  close: () => Promise<void>;
}

/**
 * Dedicated Redis Pub/Sub subscriber that forwards match-scoped events into the WebSocketHub.
 * Skips self-originated echoes when ignoreOriginId matches the publisher's originId.
 */
export function createRedisEventSubscriber(options: {
  redis: RedisHandle;
  logger: Logger;
  namespace?: string;
  ignoreOriginId?: string;
  onEvent: (matchId: string, event: WsServerEvent) => void;
}): RealtimeSubscriber {
  const namespace = options.namespace ?? 'default';
  const pattern = getMatchEventPattern(namespace);
  const prefix = `${MATCH_EVENT_CHANNEL_PREFIX}${namespace}:`;
  let subscriber: Redis | null = null;
  let closed = false;

  return {
    start: async (): Promise<boolean> => {
      if (closed) {
        return false;
      }
      try {
        subscriber = options.redis.client.duplicate({
          lazyConnect: true,
          maxRetriesPerRequest: null,
        });

        subscriber.on('error', (err) => {
          options.logger.warn({ err: err.message }, 'Redis subscriber error');
        });

        subscriber.on('pmessage', (_pat: string, channel: string, message: string) => {
          if (!channel.startsWith(prefix)) {
            return;
          }
          const matchId = channel.slice(prefix.length);
          try {
            const raw = JSON.parse(message) as Partial<BusEnvelope> | WsServerEvent;
            if (
              raw &&
              typeof raw === 'object' &&
              'originId' in raw &&
              'event' in raw &&
              raw.event !== undefined
            ) {
              if (options.ignoreOriginId && raw.originId === options.ignoreOriginId) {
                return;
              }
              const parsed = WsServerEventSchema.safeParse(raw.event);
              if (parsed.success) {
                options.onEvent(matchId, parsed.data);
              }
              return;
            }

            const parsed = WsServerEventSchema.safeParse(raw);
            if (parsed.success) {
              options.onEvent(matchId, parsed.data);
            }
          } catch (err) {
            options.logger.warn(
              { err: err instanceof Error ? err.message : String(err), matchId },
              'Ignoring malformed Redis pub/sub event payload',
            );
          }
        });

        await subscriber.connect();
        await subscriber.psubscribe(pattern);
        return true;
      } catch (err) {
        options.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Redis subscriber failed to start; direct/DB replay remains active',
        );
        return false;
      }
    },

    close: async (): Promise<void> => {
      closed = true;
      if (subscriber) {
        try {
          if (subscriber.status === 'ready') {
            await subscriber.punsubscribe(pattern);
            await subscriber.quit();
          } else {
            subscriber.disconnect();
          }
        } catch {
          subscriber.disconnect();
        }
        subscriber = null;
      }
    },
  };
}
