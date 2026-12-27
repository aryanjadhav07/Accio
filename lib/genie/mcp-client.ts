import 'server-only';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import {
  addToCartInputShape,
  getMenuInputShape,
  orderIdInputShape,
  searchRestaurantsInputShape,
} from '../mcp/schemas';

export const FORBIDDEN_MODEL_TOOLS = new Set(['place_order']);

export interface GeniePreviewEvent {
  confirmation_id: string;
  subtotal: number;
  requires_high_value_ack: boolean;
  high_value_reasons: string[];
}

export function resolveMcpEndpointUrl(request: Request): string {
  const configured = process.env.GENIE_MCP_URL?.trim();
  if (configured) return configured;
  return `${new URL(request.url).origin}/mcp`;
}

export async function withUserMcpClient<T>(
  mcpUrl: string,
  bearerToken: string,
  fn: (client: Client) => Promise<T>
): Promise<T> {
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
    },
  });
  const client = new Client({ name: 'twiggy-genie-agent', version: '1.0.0' });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
  }
}

export function parseMcpToolResult(result: unknown): {
  isError: boolean;
  data: Record<string, unknown>;
} {
  const res = result as {
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
    content?: Array<{ type: string; text?: string }>;
  };
  if (res.structuredContent && !res.isError) {
    return { isError: false, data: res.structuredContent };
  }
  const text = res.content?.find((c) => c.type === 'text')?.text ?? '{}';
  try {
    return { isError: Boolean(res.isError), data: JSON.parse(text) as Record<string, unknown> };
  } catch {
    return { isError: Boolean(res.isError), data: { raw: text } };
  }
}

// Exposes MCP tools to Gemini via our own /mcp endpoint while explicitly omitting place_order.
export function buildModelToolsFromMcp(params: {
  client: Client;
  onPreview?: (preview: GeniePreviewEvent) => void;
}): ToolSet {
  const invoke = async (name: string, args: Record<string, unknown>) => {
    if (FORBIDDEN_MODEL_TOOLS.has(name)) {
      throw new Error(`Tool "${name}" is forbidden for the model.`);
    }
    const raw = await params.client.callTool({ name, arguments: args });
    const parsed = parseMcpToolResult(raw);
    if (name === 'preview_order' && !parsed.isError) {
      const d = parsed.data;
      if (typeof d.confirmation_id === 'string' && typeof d.subtotal === 'number') {
        params.onPreview?.({
          confirmation_id: d.confirmation_id,
          subtotal: d.subtotal,
          requires_high_value_ack: Boolean(d.requires_high_value_ack),
          high_value_reasons: Array.isArray(d.high_value_reasons)
            ? d.high_value_reasons.map(String)
            : [],
        });
      }
    }
    return parsed.data;
  };

  const tools: ToolSet = {
    search_restaurants: tool({
      description:
        'Search restaurants in the user city. `q` matches restaurant name, cuisine, or safe dish names. Supports cuisine, veg, diet, max price, rating, max ETA, and open_only.',
      inputSchema: z.object(searchRestaurantsInputShape),
      execute: (args) => invoke('search_restaurants', args),
    }),
    get_menu: tool({
      description:
        'Get the menu and ETA for a restaurant in the user city. Shows diet_allowed, allergen_conflicts, and safe_for_user.',
      inputSchema: z.object(getMenuInputShape),
      execute: (args) => invoke('get_menu', args),
    }),
    add_to_cart: tool({
      description:
        'Add a dish to the cart via /mcp. Enforces diet, allergens, open hours, one restaurant per cart. Pass replace_cart=true to swap items.',
      inputSchema: z.object(addToCartInputShape),
      execute: (args) => invoke('add_to_cart', args),
    }),
    view_cart: tool({
      description: 'View the user current cart with server-computed subtotal and ETA.',
      inputSchema: z.object({}),
      execute: () => invoke('view_cart', {}),
    }),
    preview_order: tool({
      description:
        'Validate cart and return a single-use confirmation_id (5 min TTL) plus high-value/budget warnings. Never places the order.',
      inputSchema: z.object({}),
      execute: () => invoke('preview_order', {}),
    }),
    track_order: tool({
      description: 'Track an order status and remaining ETA by order_id.',
      inputSchema: z.object(orderIdInputShape),
      execute: (args) => invoke('track_order', args),
    }),
    cancel_order: tool({
      description: 'Cancel an order before it reaches PREPARING.',
      inputSchema: z.object(orderIdInputShape),
      execute: (args) => invoke('cancel_order', args),
    }),
  };

  return tools;
}
