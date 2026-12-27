import { Redis } from 'ioredis';
import type { Logger } from 'pino';

export interface RedisHandle {
  client: Redis;
  ping: () => Promise<boolean>;
  close: () => Promise<void>;
}

export function createRedisHandle(redisUrl: string, logger: Logger): RedisHandle {
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: 2,
    lazyConnect: true,
    enableReadyCheck: true,
    retryStrategy: (times) => Math.min(times * 250, 3000),
  });

  client.on('error', (err) => {
    logger.warn({ err: err.message }, 'Redis connection error');
  });

  return {
    client,
    ping: async () => {
      try {
        if (client.status === 'wait') {
          await client.connect();
        }
        const reply = await client.ping();
        return reply === 'PONG';
      } catch {
        return false;
      }
    },
    close: async () => {
      if (client.status !== 'end') {
        try {
          await client.quit();
        } catch {
          client.disconnect();
        }
      }
    },
  };
}
