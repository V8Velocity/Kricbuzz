import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { parseAllowedOrigins, type ServerEnv } from './config/env.js';
import type { AppDatabase } from './db/client.js';
import { createErrorHandler, notFoundHandler } from './http/errorHandler.js';
import { createAuthRouter } from './http/routes/auth.js';
import { createHealthRouter } from './http/routes/health.js';
import { createMatchesRouter } from './http/routes/matches.js';
import type { RedisHandle } from './lib/redis.js';
import { WebSocketHub } from './ws/hub.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface CreateAppOptions {
  db: AppDatabase;
  redis: RedisHandle;
  env: ServerEnv;
  logger: Logger;
  serveStaticWeb?: boolean;
  rateLimitNamespace?: string;
}

export interface RunningHubApp {
  app: Express;
  server: http.Server;
  wsHub: WebSocketHub;
  close: () => Promise<void>;
}

export function createHubApp(options: CreateAppOptions): RunningHubApp {
  const { db, redis, env, logger } = options;
  const allowedOrigins = parseAllowedOrigins(env.CORS_ORIGIN);
  const rateLimitNamespace = options.rateLimitNamespace ?? 'krikbuzz';

  const app = express();
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: false,
    }),
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: false,
    }),
  );

  // Mount auth routes with their own stricter 8kb JSON limit and rate limiter
  app.use(
    '/api/auth',
    createAuthRouter({
      db,
      redis,
      env,
      rateLimitNamespace,
    }),
  );

  // General API body size cap (32kb)
  app.use(express.json({ limit: '32kb' }));

  // Public & RBAC-enforced match routes — no /v1 prefix and no auth wall for public scores
  app.use('/api', createHealthRouter(db, redis));
  app.use(
    '/api',
    createMatchesRouter({
      db,
      redis,
      env,
      rateLimitNamespace,
    }),
  );

  // Optional single-origin static SPA serving in production builds
  const webDistDir = path.resolve(__dirname, '../../web/dist');
  const shouldServeStatic =
    options.serveStaticWeb ?? (env.NODE_ENV === 'production' && fs.existsSync(webDistDir));

  if (shouldServeStatic && fs.existsSync(webDistDir)) {
    app.use(express.static(webDistDir));
    app.get(/^(?!\/api\/|\/ws$).*/, (_req, res) => {
      res.sendFile(path.join(webDistDir, 'index.html'));
    });
  }

  app.use('/api', notFoundHandler);
  app.use(createErrorHandler(logger));

  const server = http.createServer(app);
  const wsHub = new WebSocketHub({
    server,
    db,
    allowedOrigins,
    logger,
  });

  const close = async () => {
    await wsHub.close();
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      });
    }
  };

  return { app, server, wsHub, close };
}
