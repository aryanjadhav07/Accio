export default function HomePage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">Twiggy Genie</h1>
      <p className="mt-3 text-neutral-600">
        Foundation API is ready. Commerce, MCP server, and Genie chat UI are
        next.
      </p>
      <ul className="mt-6 space-y-2 text-sm text-neutral-700 font-mono">
        <li>POST /api/auth/signup</li>
        <li>POST /api/auth/login</li>
        <li>POST /api/auth/logout</li>
        <li>GET, PATCH /api/profile</li>
        <li>POST /api/eval/token</li>
      </ul>
    </main>
  );
}
