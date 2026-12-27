import { config } from 'dotenv';
import { defineConfig } from 'drizzle-kit';

// Neon CLI writes credentials to .env.local; fall back to .env if absent.
config({ path: '.env.local' });
config();

export default defineConfig({
  out: './drizzle',
  schema: './lib/db/schema.ts',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? '',
  },
});
