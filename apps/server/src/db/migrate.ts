import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';
import { loadEnv } from '../config/env.js';
import { createDatabase } from './client.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_FOLDER = path.resolve(__dirname, '../../drizzle');

export function extractDatabaseName(connectionString: string): string {
  const url = new URL(connectionString);
  return url.pathname.replace(/^\//, '');
}

export function assertIsTestDatabase(connectionString: string): void {
  const dbName = extractDatabaseName(connectionString);
  if (!dbName.toLowerCase().includes('test')) {
    throw new Error(
      `Refusing destructive test operation on non-test database "${dbName}". Configure TEST_DATABASE_URL to end with "_test".`,
    );
  }
}

/**
 * Ensures the target PostgreSQL database exists by connecting to the default "postgres" maintenance DB.
 */
export async function ensureDatabaseExists(connectionString: string): Promise<void> {
  const dbName = extractDatabaseName(connectionString);
  if (!/^[a-zA-Z0-9_]+$/.test(dbName)) {
    throw new Error(`Unsafe PostgreSQL database name: "${dbName}"`);
  }

  const maintenanceUrl = new URL(connectionString);
  maintenanceUrl.pathname = '/postgres';

  const client = new Client({ connectionString: maintenanceUrl.toString() });
  await client.connect();
  try {
    const existing = await client.query<{ exists: boolean }>(
      'SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = $1) AS exists',
      [dbName],
    );
    if (!existing.rows[0]?.exists) {
      await client.query(`CREATE DATABASE "${dbName}"`);
    }
  } finally {
    await client.end();
  }
}

export async function runMigrations(
  connectionString: string,
  options?: { ensureExists?: boolean },
): Promise<void> {
  if (options?.ensureExists) {
    await ensureDatabaseExists(connectionString);
  }

  const handle = createDatabase(connectionString);
  try {
    await migrate(handle.db, { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await handle.close();
  }
}

const isMainModule =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const env = loadEnv();
  const isTestFlag = process.argv.includes('--test');
  const targetUrl = isTestFlag ? env.TEST_DATABASE_URL : env.DATABASE_URL;
  const dbName = extractDatabaseName(targetUrl);

  runMigrations(targetUrl, { ensureExists: isTestFlag })
    .then(() => {
      console.log(`[db:migrate] Migrations applied successfully to database "${dbName}".`);
      process.exit(0);
    })
    .catch((err) => {
      console.error('[db:migrate] Failed to run migrations:', err);
      process.exit(1);
    });
}
