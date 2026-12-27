import { cookies } from 'next/headers';
import Link from 'next/link';
import { AUTH_COOKIE_NAME } from '@/lib/constants';
import { verifyAuthToken } from '@/lib/services/auth';

export default async function HomePage() {
  const token = (await cookies()).get(AUTH_COOKIE_NAME)?.value;
  let signedIn = false;
  if (token) {
    try {
      await verifyAuthToken(token);
      signedIn = true;
    } catch {
      signedIn = false;
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-6 py-16">
      <span className="text-xs font-semibold uppercase tracking-widest text-orange-600">
        Twiggy Genie
      </span>
      <h1 className="mt-2 text-4xl font-semibold tracking-tight text-neutral-900">
        Order food safely over MCP
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-neutral-600">
        One commerce backend across 6 Indian cities, a stateless Streamable HTTP
        MCP server at <code className="rounded bg-neutral-100 px-1.5 py-0.5">/mcp</code>,
        and Genie — our streaming AI ordering agent with code-enforced allergen,
        diet, budget, and confirmation guardrails.
      </p>

      <div className="mt-6 flex flex-wrap gap-3">
        {signedIn ? (
          <>
            <Link
              href="/chat"
              className="rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-orange-700"
            >
              Open Genie Chat
            </Link>
            <Link
              href="/profile"
              className="rounded-lg border border-neutral-300 bg-white px-4 py-2.5 text-sm font-medium text-neutral-800 hover:bg-neutral-50"
            >
              Profile
            </Link>
          </>
        ) : (
          <>
            <Link
              href="/signup"
              className="rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-orange-700"
            >
              Create Account
            </Link>
            <Link
              href="/login"
              className="rounded-lg border border-neutral-300 bg-white px-4 py-2.5 text-sm font-medium text-neutral-800 hover:bg-neutral-50"
            >
              Sign In
            </Link>
          </>
        )}
      </div>

      <div className="mt-10 rounded-2xl border border-neutral-200 bg-white p-5">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          Endpoints
        </h2>
        <ul className="mt-3 space-y-1.5 font-mono text-xs text-neutral-700">
          <li>POST /api/eval/token — mint a per-user test token</li>
          <li>POST /mcp — stateless Streamable HTTP MCP (Bearer token)</li>
          <li>GET  /api/restaurants, /api/restaurants/[id]/menu</li>
          <li>GET  /api/cart, POST /api/cart/items</li>
          <li>POST /api/orders/preview, /api/orders, /api/orders/[id]/cancel</li>
        </ul>
      </div>
    </main>
  );
}
