import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  parseMcpToolResult,
  resolveMcpEndpointUrl,
  withUserMcpClient,
} from '@/lib/genie/mcp-client';
import { handleRouteError } from '@/lib/http';
import { extractTokenFromRequest, requireAuth } from '@/lib/services/auth';

const confirmBodySchema = z.strictObject({
  confirmation_id: z.uuid(),
  acknowledge_high_value: z.boolean().default(false),
});

// Explicit button-click endpoint: invokes place_order through /mcp with the user's token.
export async function POST(request: Request) {
  try {
    await requireAuth(request);
    const bearerToken = extractTokenFromRequest(request);
    if (!bearerToken) {
      return NextResponse.json(
        { error: 'UNAUTHORIZED', message: 'Authentication required.' },
        { status: 401 }
      );
    }

    const input = confirmBodySchema.parse(await request.json());
    const mcpUrl = resolveMcpEndpointUrl(request);

    const outcome = await withUserMcpClient(mcpUrl, bearerToken, async (client) => {
      const raw = await client.callTool({
        name: 'place_order',
        arguments: input,
      });
      return parseMcpToolResult(raw);
    });

    if (outcome.isError) {
      const code = String(outcome.data.error ?? 'ORDER_FAILED');
      const status =
        code === 'CONFIRMATION_NOT_FOUND' || code === 'ORDER_NOT_FOUND'
          ? 404
          : code === 'CONFIRMATION_ALREADY_USED' || code === 'CART_CHANGED'
            ? 409
            : 400;
      return NextResponse.json(outcome.data, { status });
    }

    return NextResponse.json({ order: outcome.data }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
