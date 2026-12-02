import { test, expect } from '@playwright/test';
import { newUser, signInAs } from './support.js';

test('signed-in user reaches the dashboard', async ({ page }) => {
  const user = newUser('smoke');
  await signInAs(page, user);
  await page.goto('/home');
  await expect(page.getByText(user.name.split(' ')[0], { exact: false }).first()).toBeVisible();
  await page.screenshot({ path: 'test-results/smoke-home.png', fullPage: true });
});
