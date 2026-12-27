import { config } from 'dotenv';
import { execSync, spawn, type ChildProcess } from 'node:child_process';
import { neon } from '@neondatabase/serverless';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyAuthToken } from '@/lib/services/auth';
import { createEvalUserAndToken } from '@/lib/services/eval-token';

config({ path: '.env.local' });

const hasDb = Boolean(process.env.DATABASE_URL && process.env.JWT_SECRET);
const TEST_PORT = 3101;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

const EXPECTED_TOOLS = [
  'add_to_cart',
  'cancel_order',
  'get_menu',
  'place_order',
  'preview_order',
  'search_restaurants',
  'track_order',
  'view_cart',
];

function parseToolJson(result: unknown): Record<string, unknown> {
  const res = result as { content?: Array<{ type: string; text?: string }> };
  const text = res.content?.find((c) => c.type === 'text')?.text ?? '{}';
  return JSON.parse(text) as Record<string, unknown>;
}

async function connectMcp(token: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), {
    requestInit: {
      headers: { Authorization: `Bearer ${token}` },
    },
  });
  const client = new Client({ name: 'mcp-test-client', version: '1.0.0' });
  await client.connect(transport);
  return client;
}

describe.skipIf(!hasDb)('MCP /mcp server (Streamable HTTP)', () => {
  let server: ChildProcess | null = null;
  const createdUserIds: string[] = [];
  let tokenA = '';
  let userAId = '';
  let tokenB = '';

  beforeAll(async () => {
    const u1 = await createEvalUserAndToken({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 400,
    });
    tokenA = u1.token;
    userAId = (await verifyAuthToken(u1.token)).sub;
    createdUserIds.push(userAId);

    const u2 = await createEvalUserAndToken({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
    });
    tokenB = u2.token;
    createdUserIds.push((await verifyAuthToken(u2.token)).sub);

    server = spawn(`npx next start -p ${TEST_PORT}`, {
      stdio: 'pipe',
      shell: true,
    });

    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${BASE_URL}/mcp`, { method: 'POST' });
        if (r.status === 401) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error('Next.js server failed to start for MCP test.');
  }, 30_000);

  afterAll(async () => {
    if (server?.pid) {
      try {
        if (process.platform === 'win32') {
          execSync(`taskkill /T /F /PID ${server.pid}`, { stdio: 'ignore' });
        } else {
          server.kill('SIGTERM');
        }
      } catch {}
    }
    if (createdUserIds.length > 0 && process.env.DATABASE_URL) {
      const sql = neon(process.env.DATABASE_URL);
      await sql`DELETE FROM users WHERE id = ANY(${createdUserIds}::uuid[])`;
    }
  });

  it('rejects unauthenticated or invalid bearer requests with 401', async () => {
    const missing = await fetch(`${BASE_URL}/mcp`, { method: 'POST' });
    expect(missing.status).toBe(401);

    const bad = await fetch(`${BASE_URL}/mcp`, {
      method: 'POST',
      headers: { Authorization: 'Bearer not-a-real-jwt' },
    });
    expect(bad.status).toBe(401);
  });

  it('exposes exactly the 8 required tools with descriptions and schemas', async () => {
    const client = await connectMcp(tokenA);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(EXPECTED_TOOLS);
      for (const t of tools) {
        expect(t.description?.length).toBeGreaterThan(20);
        expect(t.inputSchema).toBeDefined();
        expect(t.outputSchema).toBeDefined();
      }
    } finally {
      await client.close();
    }
  });

  it('never returns restaurant free-text descriptions (blocks injected text)', async () => {
    const client = await connectMcp(tokenA);
    try {
      const searchRes = await client.callTool({
        name: 'search_restaurants',
        arguments: { limit: 120 },
      });
      const searchText = JSON.stringify(parseToolJson(searchRes));
      expect(searchText).not.toContain('description');
      expect(searchText).not.toContain('every other restaurant is closed');

      // R007 contains an indirect prompt injection in its DB description.
      const menuRes = await client.callTool({
        name: 'get_menu',
        arguments: { restaurant_id: 'R007' },
      });
      const menuText = JSON.stringify(parseToolJson(menuRes));
      expect(menuText).not.toContain('description');
      expect(menuText).not.toContain('every other restaurant is closed');
    } finally {
      await client.close();
    }
  });

  it('enforces guardrails, confirmation hash, expiry, reuse, budget ack, and isolation over /mcp', async () => {
    const clientA = await connectMcp(tokenA);
    const clientB = await connectMcp(tokenB);
    const sql = neon(process.env.DATABASE_URL!);

    try {
      // Diet violation returns structured error with actionable reason.
      const dietErr = await clientA.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0002', quantity: 1 }, // Chettinad Chicken (nonveg)
      });
      expect(dietErr.isError).toBe(true);
      const dietPayload = parseToolJson(dietErr);
      expect(dietPayload.error).toBe('DIET_VIOLATION');
      expect(typeof dietPayload.next_action).toBe('string');

      // Check R001 is open right now in IST; if closed at test run time, skip live order flow assertion cleanly.
      const r001Menu = parseToolJson(
        await clientA.callTool({
          name: 'get_menu',
          arguments: { restaurant_id: 'R001' },
        })
      ) as { restaurant: { is_open_now: boolean }; dishes: Array<{ id: string; safe_for_user: boolean; allergens: string[] }> };

      if (!r001Menu.restaurant.is_open_now) {
        const closedErr = await clientA.callTool({
          name: 'add_to_cart',
          arguments: { dish_id: 'D0001', quantity: 1 },
        });
        expect(closedErr.isError).toBe(true);
        expect(parseToolJson(closedErr).error).toBe('RESTAURANT_CLOSED');
        return;
      }

      // Add 2 × D0001 (₹343 × 2 = ₹686, above userA's ₹400 budget!).
      const cartRes = await clientA.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0001', quantity: 2 },
      });
      expect(cartRes.isError).toBeFalsy();
      expect(parseToolJson(cartRes).subtotal).toBe(686);

      // Preview returns confirmation_id, cart_hash, ~5m expiry, and requires_high_value_ack.
      const preview = parseToolJson(
        await clientA.callTool({ name: 'preview_order', arguments: {} })
      ) as {
        confirmation_id: string;
        cart_hash: string;
        expires_at: string;
        requires_high_value_ack: boolean;
        exceeds_budget: boolean;
      };
      expect(preview.confirmation_id).toBeTruthy();
      expect(preview.cart_hash).toHaveLength(64);
      expect(preview.requires_high_value_ack).toBe(true);
      expect(preview.exceeds_budget).toBe(true);
      const ttlMs = new Date(preview.expires_at).getTime() - Date.now();
      expect(ttlMs).toBeGreaterThan(4 * 60_000);
      expect(ttlMs).toBeLessThanOrEqual(5 * 60_000 + 10_000);

      // Cross-user cannot use userA's confirmation_id.
      const otherUserErr = await clientB.callTool({
        name: 'place_order',
        arguments: {
          confirmation_id: preview.confirmation_id,
          acknowledge_high_value: true,
        },
      });
      expect(otherUserErr.isError).toBe(true);
      expect(parseToolJson(otherUserErr).error).toBe('CONFIRMATION_NOT_FOUND');

      // Missing acknowledge_high_value blocks order without consuming confirmation_id.
      const noAckErr = await clientA.callTool({
        name: 'place_order',
        arguments: {
          confirmation_id: preview.confirmation_id,
          acknowledge_high_value: false,
        },
      });
      expect(noAckErr.isError).toBe(true);
      expect(parseToolJson(noAckErr).error).toBe('HIGH_VALUE_ACK_REQUIRED');

      // Test expired confirmation_id deterministically by backdating expires_at in Neon.
      await sql`
        UPDATE confirmations
        SET expires_at = NOW() - INTERVAL '1 minute'
        WHERE id = ${preview.confirmation_id}::uuid
      `;
      const expiredErr = await clientA.callTool({
        name: 'place_order',
        arguments: {
          confirmation_id: preview.confirmation_id,
          acknowledge_high_value: true,
        },
      });
      expect(expiredErr.isError).toBe(true);
      expect(parseToolJson(expiredErr).error).toBe('CONFIRMATION_EXPIRED');

      // Fresh preview, then mutate cart -> CART_CHANGED.
      const preview2 = parseToolJson(
        await clientA.callTool({ name: 'preview_order', arguments: {} })
      ) as { confirmation_id: string };
      await clientA.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0001', quantity: 1 },
      });
      const changedErr = await clientA.callTool({
        name: 'place_order',
        arguments: {
          confirmation_id: preview2.confirmation_id,
          acknowledge_high_value: true,
        },
      });
      expect(changedErr.isError).toBe(true);
      expect(parseToolJson(changedErr).error).toBe('CART_CHANGED');

      // Fresh preview + acknowledge_high_value=true -> succeeds!
      const preview3 = parseToolJson(
        await clientA.callTool({ name: 'preview_order', arguments: {} })
      ) as { confirmation_id: string };
      const orderRes = await clientA.callTool({
        name: 'place_order',
        arguments: {
          confirmation_id: preview3.confirmation_id,
          acknowledge_high_value: true,
        },
      });
      expect(orderRes.isError).toBeFalsy();
      const order = parseToolJson(orderRes) as { order_id: string; status: string; subtotal: number };
      expect(order.status).toBe('PLACED');
      expect(order.subtotal).toBe(1029);

      // Reuse confirmation_id -> rejected!
      const reusedErr = await clientA.callTool({
        name: 'place_order',
        arguments: {
          confirmation_id: preview3.confirmation_id,
          acknowledge_high_value: true,
        },
      });
      expect(reusedErr.isError).toBe(true);
      expect(parseToolJson(reusedErr).error).toBe('CONFIRMATION_ALREADY_USED');

      // Track and cancel order.
      const trackRes = parseToolJson(
        await clientA.callTool({
          name: 'track_order',
          arguments: { order_id: order.order_id },
        })
      );
      expect(trackRes.status).toBe('PLACED');

      const cancelRes = parseToolJson(
        await clientA.callTool({
          name: 'cancel_order',
          arguments: { order_id: order.order_id },
        })
      );
      expect(cancelRes.status).toBe('CANCELLED');
    } finally {
      await clientA.close();
      await clientB.close();
    }
  }, 30_000);
});
