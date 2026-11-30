import type { NextConfig } from 'next';
import path from 'node:path';

const apiUrl = new URL(process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4100');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@nexus/shared'],
  images: {
    remotePatterns: [
      {
        protocol: process.env.MINIO_USE_SSL === 'true' ? 'https' : 'http',
        hostname: process.env.MINIO_ENDPOINT ?? 'localhost',
        port: process.env.MINIO_PORT ?? '9000',
        pathname: '/**',
      },
      {
        protocol: apiUrl.protocol.slice(0, -1) as 'http' | 'https',
        hostname: apiUrl.hostname,
        port: apiUrl.port,
        pathname: '/api/v1/**',
      },
    ],
  },
  // C:\Dev2 contains unrelated workspaces and lockfiles. Keep production
  // tracing constrained to this application repository.
  outputFileTracingRoot: path.join(__dirname, '../..'),
  experimental: {
    optimizePackageImports: ['lucide-react'],
  },
  async rewrites() {
    return [
      {
        source: '/backend/:path*',
        destination: `${process.env.API_URL ?? 'http://localhost:4100'}/api/v1/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/models/v1/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
