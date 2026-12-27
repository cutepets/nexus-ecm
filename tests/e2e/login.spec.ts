import { expect, test } from '@playwright/test';

test('login form loads and toggles password visibility', async ({ page }) => {
  await page.goto('/login');
  await expect(page.locator('input[autocomplete="username"]')).toBeVisible();
  const password = page.locator('input[autocomplete="current-password"]');
  await expect(password).toBeVisible();
  await expect(password).toHaveAttribute('type', 'password');
  await page.locator('form button[type="button"]').click();
  await expect(password).toHaveAttribute('type', 'text');
  await expect(page.locator('form button[type="submit"]')).toBeEnabled();
});
