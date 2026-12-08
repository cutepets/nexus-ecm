import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vitest/config';
import nestConfig from '../../vitest.nest.config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const packagesDir = path.resolve(rootDir, '../../packages');

export default mergeConfig(
  nestConfig,
  defineConfig({
    resolve: {
      alias: {
        '@nexus/database': path.join(packagesDir, 'database/src/index.ts'),
        '@nexus/shared': path.join(packagesDir, 'shared/src/index.ts'),
      },
    },
    test: {
      include: ['src/**/*.spec.ts'],
      exclude: ['**/node_modules/**', '**/dist/**'],
    },
  }),
);
