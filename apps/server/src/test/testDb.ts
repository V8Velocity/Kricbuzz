import { sql } from 'drizzle-orm';
import { loadEnv } from '../config/env.js';
import { createDatabase, type DatabaseHandle } from '../db/client.js';
import { assertIsTestDatabase, runMigrations } from '../db/migrate.js';

export interface IsolatedTestDb {
  connectionString: string;
  handle: DatabaseHandle;
  resetSchemaAndMigrate: () => Promise<void>;
  truncateAll: () => Promise<void>;
  close: () => Promise<void>;
}

/**
 * Provides strictly isolated access to TEST_DATABASE_URL.
 * Refuses to run any destructive operation if the DB name does not include "test".
 */
export async function setupIsolatedTestDb(): Promise<IsolatedTestDb> {
  const env = loadEnv();
  const connectionString = env.TEST_DATABASE_URL;
  assertIsTestDatabase(connectionString);

  await runMigrations(connectionString, { ensureExists: true });
  const handle = createDatabase(connectionString);

  const resetSchemaAndMigrate = async () => {
    assertIsTestDatabase(connectionString);
    await handle.db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
    await handle.db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
    await handle.db.execute(sql`CREATE SCHEMA public`);
    await runMigrations(connectionString);
  };

  const truncateAll = async () => {
    assertIsTestDatabase(connectionString);
    await handle.db.execute(
      sql`TRUNCATE TABLE event_outbox, highlights, commentary_jobs, chat_messages, predictions, deliveries, innings, match_editions, matches, sessions, users RESTART IDENTITY CASCADE`,
    );
  };

  return {
    connectionString,
    handle,
    resetSchemaAndMigrate,
    truncateAll,
    close: () => handle.close(),
  };
}
