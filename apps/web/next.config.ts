import type { NextConfig } from 'next';
import path from 'node:path';
import { version } from './package.json';

const apiUrl = new URL(
  process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4100',
);

const nextConfig: NextConfig = {
  reactStrictMode: true,
  env: {
    NEXT_PUBLIC_APP_VERSION: version,
    NEXT_PUBLIC_GIT_SHA: process.env.GIT_SHA || 'dev',
  },
  transpilePackages: ['@nexus/shared'],
  // Render generateMetadata() synchronously inside <head> for all clients
  // (including iOS Safari Add to Home Screen) instead of streaming into <body>.
  htmlLimitedBots: /.*/,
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
  async redirects() {
    return [
      // Specific sub-routes first, general routes after
      {
        source: '/dashboard/absensi/lich-su/:id',
        destination: '/dashboard/cham-cong/lich-su/:id',
        permanent: true,
      },
      {
        source: '/dashboard/absensi/lich-su',
        destination: '/dashboard/cham-cong/lich-su',
        permanent: true,
      },
      {
        source: '/dashboard/absensi/cham-cong',
        destination: '/dashboard/cham-cong/ca-nhan',
        permanent: true,
      },
      {
        source: '/dashboard/absensi/check-in',
        destination: '/dashboard/cham-cong/check-in',
        permanent: true,
      },
      {
        source: '/dashboard/absensi/check-out',
        destination: '/dashboard/cham-cong/check-out',
        permanent: true,
      },
      {
        source: '/dashboard/absensi/enroll',
        destination: '/dashboard/cham-cong/dang-ky-khuon-mat',
        permanent: true,
      },
      {
        source: '/dashboard/absensi',
        destination: '/dashboard/cham-cong',
        permanent: true,
      },
      {
        source: '/dashboard/cuti/baru',
        destination: '/dashboard/nghi-phep/moi',
        permanent: true,
      },
      {
        source: '/dashboard/cuti/:id',
        destination: '/dashboard/nghi-phep/:id',
        permanent: true,
      },
      {
        source: '/dashboard/cuti',
        destination: '/dashboard/nghi-phep',
        permanent: true,
      },
      {
        source: '/dashboard/dokumen',
        destination: '/dashboard/tai-lieu',
        permanent: true,
      },
      {
        source: '/dashboard/kalender',
        destination: '/dashboard/lich',
        permanent: true,
      },
      {
        source: '/dashboard/karyawan/baru',
        destination: '/dashboard/nhan-vien/moi',
        permanent: true,
      },
      {
        source: '/dashboard/karyawan/:id/edit',
        destination: '/dashboard/nhan-vien/:id/sua',
        permanent: true,
      },
      {
        source: '/dashboard/karyawan/:id',
        destination: '/dashboard/nhan-vien/:id',
        permanent: true,
      },
      {
        source: '/dashboard/karyawan',
        destination: '/dashboard/nhan-vien',
        permanent: true,
      },
      {
        source: '/dashboard/pengaturan',
        destination: '/dashboard/cai-dat',
        permanent: true,
      },
      {
        source: '/dashboard/profil',
        destination: '/dashboard/ho-so-ca-nhan',
        permanent: true,
      },
      {
        source: '/dashboard/proyek/:id',
        destination: '/dashboard/du-an/:id',
        permanent: true,
      },
      {
        source: '/dashboard/proyek',
        destination: '/dashboard/du-an',
        permanent: true,
      },
      {
        source: '/dashboard/tugas/:id',
        destination: '/dashboard/cong-viec/:id',
        permanent: true,
      },
      {
        source: '/dashboard/tugas',
        destination: '/dashboard/cong-viec',
        permanent: true,
      },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        {
          source: '/manifest.webmanifest',
          destination: '/api/pwa/manifest',
        },
        {
          source: '/apple-touch-icon.png',
          destination: '/api/pwa/icon/180',
        },
        {
          source: '/apple-touch-icon-precomposed.png',
          destination: '/api/pwa/icon/180',
        },
        {
          source: '/icons/icon-180.png',
          destination: '/api/pwa/icon/180',
        },
        {
          source: '/icons/icon-192.png',
          destination: '/api/pwa/icon/192',
        },
        {
          source: '/icons/icon-512.png',
          destination: '/api/pwa/icon/512',
        },
        {
          source: '/icons/icon-maskable-192.png',
          destination: '/api/pwa/icon/maskable-192',
        },
        {
          source: '/icons/icon-maskable-512.png',
          destination: '/api/pwa/icon/maskable-512',
        },
      ],
      afterFiles: [
        {
          source: '/backend/:path*',
          destination: `${process.env.API_URL ?? 'http://localhost:4100'}/api/v1/:path*`,
        },
      ],
      fallback: [],
    };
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
      {
        source: '/sw.js',
        headers: [
          {
            key: 'Content-Type',
            value: 'application/javascript; charset=utf-8',
          },
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
          {
            key: 'Service-Worker-Allowed',
            value: '/',
          },
        ],
      },
      {
        source: '/manifest.webmanifest',
        headers: [
          {
            key: 'Content-Type',
            value: 'application/manifest+json; charset=utf-8',
          },
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
