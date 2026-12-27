import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { AppError } from '@/lib/errors';
import { createTwiggyMcpServer } from '@/lib/mcp/server';
import { verifyAuthToken } from '@/lib/services/auth';

export const maxDuration = 60;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, mcp-protocol-version',
  'Access-Control-Expose-Headers': 'mcp-session-id',
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// /mcp strictly requires a Bearer token (never ambient cookies) for per-user isolation.
async function requireBearerUserId(request: Request): Promise<string> {
  const authHeader = request.headers.get('authorization');
  const match = authHeader?.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    throw new AppError(
      'UNAUTHORIZED',
      'Missing Authorization: Bearer <token> header.',
      401
    );
  }
  const claims = await verifyAuthToken(match[1].trim());
  const db = getDb();
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, claims.sub))
    .limit(1);
  if (!user) {
    throw new AppError('UNAUTHORIZED', 'Account no longer exists.', 401);
  }
  return user.id;
}

export async function POST(request: Request) {
  let userId: string;
  try {
    userId = await requireBearerUserId(request);
  } catch (err) {
    const status = err instanceof AppError ? err.status : 401;
    const code = err instanceof AppError ? err.code : 'UNAUTHORIZED';
    const message =
      err instanceof AppError ? err.message : 'Invalid or expired bearer token.';
    return withCors(
      new Response(JSON.stringify({ error: code, message }), {
        status,
        headers: {
          'Content-Type': 'application/json',
          'WWW-Authenticate': 'Bearer realm="twiggy-mcp"',
        },
      })
    );
  }

  // Stateless Streamable HTTP: no server-side session state across serverless invocations.
  const server = createTwiggyMcpServer(userId);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    return withCors(response);
  } finally {
    await server.close();
  }
}

export async function GET() {
  return withCors(
    new Response(
      JSON.stringify({
        error: 'METHOD_NOT_ALLOWED',
        message: 'This MCP endpoint is stateless; use POST /mcp.',
      }),
      {
        status: 405,
        headers: {
          'Content-Type': 'application/json',
          Allow: 'POST, OPTIONS',
        },
      }
    )
  );
}

export async function DELETE() {
  return withCors(
    new Response(
      JSON.stringify({
        error: 'METHOD_NOT_ALLOWED',
        message: 'This MCP endpoint is stateless; sessions are not used.',
      }),
      {
        status: 405,
        headers: {
          'Content-Type': 'application/json',
          Allow: 'POST, OPTIONS',
        },
      }
    )
  );
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
