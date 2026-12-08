import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vitest/config';
import baseConfig from '../../vitest.base.config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const packagesDir = path.resolve(rootDir, '../../packages');

export default mergeConfig(
  baseConfig,
  defineConfig({
    resolve: {
      alias: {
        '@': path.join(rootDir, 'src'),
        '@nexus/shared': path.join(packagesDir, 'shared/src/index.ts'),
      },
    },
    test: {
      include: ['src/**/*.{test,spec}.{ts,tsx}'],
    },
  }),
);
