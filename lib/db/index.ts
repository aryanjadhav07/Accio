import { neon } from '@neondatabase/serverless';
import { drizzle, type NeonHttpDatabase } from 'drizzle-orm/neon-http';
import * as schema from './schema';

type DbInstance = NeonHttpDatabase<typeof schema>;

let cachedDb: DbInstance | null = null;

// Lazily initialize so `next build` can import routes without DATABASE_URL set.
export function getDb(): DbInstance {
  if (cachedDb) return cachedDb;
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is not configured.');
  }
  const sql = neon(url);
  cachedDb = drizzle({ client: sql, schema });
  return cachedDb;
}
