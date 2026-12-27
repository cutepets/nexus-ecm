import { defineConfig } from '@playwright/test';
import base from './playwright.base.config';

const localURL = 'http://127.0.0.1:43103';
const baseURL = process.env.PLAYWRIGHT_BASE_URL || localURL;

export default defineConfig(base, {
  use: { baseURL },
  webServer:
    baseURL !== localURL
      ? undefined
      : {
          command: 'pnpm --dir apps/web exec next start -H 127.0.0.1 -p 43103',
          url: `${localURL}/login`,
        },
});
