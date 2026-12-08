import swc from 'unplugin-swc';
import { defineConfig, mergeConfig } from 'vitest/config';
import baseConfig from './vitest.base.config';

/**
 * Dev2 Shared Vitest NestJS Configuration
 * Uses unplugin-swc so TypeScript `emitDecoratorMetadata` and `reflect-metadata`
 * work identically to NestJS runtime and legacy ts-jest suites.
 *
 * Required devDependencies in NestJS packages:
 *   vitest, @vitest/coverage-v8, unplugin-swc, @swc/core
 */
export default mergeConfig(
  baseConfig,
  defineConfig({
    plugins: [
      swc.vite({
        module: { type: 'es6' },
        jsc: {
          target: 'es2022',
          parser: {
            syntax: 'typescript',
            decorators: true,
            dynamicImport: true,
          },
          transform: {
            legacyDecorator: true,
            decoratorMetadata: true,
          },
        },
      }),
    ],
    test: {
      environment: 'node',
      globals: true,
      pool: 'forks',
      // NestJS integration specs sharing Prisma/DB should stay deterministic
      fileParallelism: true,
    },
  }),
);
