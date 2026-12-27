import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgresql://krikbuzz:krikbuzz@127.0.0.1:5433/krikbuzz',
  },
  strict: true,
  verbose: true,
});
