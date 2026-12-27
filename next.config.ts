import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Keep server-only packages explicit when Next bundles route handlers.
  serverExternalPackages: ['bcryptjs'],
};

export default nextConfig;
