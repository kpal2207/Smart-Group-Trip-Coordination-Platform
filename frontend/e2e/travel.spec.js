import { expect, test } from '@playwright/test';
import { createTrip, newUser, signInAs } from './support.js';

test('the travel workspace saves a collection, tracks leave, and writes a linked journey', async ({ page, request }) => {
  const user = newUser('traveller');
  const trip = await createTrip(request, user);
  await signInAs(page, user);
  await page.goto('/trips');
  const nav = page.getByRole('navigation', { name: 'Travel workspace' });

  await nav.getByRole('link', { name: 'Collections' }).click();
  await page.getByRole('button', { name: 'Add place' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Lakeside overlook');
  await page.locator('input[name="collection"]').fill('Weekend ideas');
  await page.getByLabel('Latitude').fill('22.3');
  await page.getByLabel('Longitude').fill('73.2');
  await page.getByRole('button', { name: 'Save place' }).click();
  await expect(page.getByText('Lakeside overlook', { exact: true })).toBeVisible();
  await nav.getByRole('link', { name: 'Atlas' }).click();
  await page.getByRole('button', { name: 'Show Lakeside overlook on map' }).click();
  await expect(page.locator('.travel-map .leaflet-container')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Lakeside overlook', { exact: true })).toBeVisible();

  await nav.getByRole('link', { name: 'Vacay' }).click();
  await page.getByLabel('Annual allowance').fill('20');
  await page.getByRole('button', { name: 'Save allowance' }).click();
  await page.getByRole('button', { name: 'Add time off' }).click();
  const year = new Date().getFullYear();
  const weekday = new Date(Date.UTC(year, 0, 1));
  while (weekday.getUTCDay() !== 1) weekday.setUTCDate(weekday.getUTCDate() + 1);
  const date = weekday.toISOString().slice(0, 10);
  await page.getByLabel('Label').fill('Morning off');
  await page.getByLabel('Starts').fill(date);
  await page.getByLabel('Ends').fill(date);
  await page.getByLabel('Type').selectOption('half_day');
  await page.getByRole('button', { name: 'Save time off' }).click();
  await expect(page.locator('.vacay-balance')).toContainText('19.5');

  await nav.getByRole('link', { name: 'Journey' }).click();
  await page.getByRole('button', { name: 'New journey' }).click();
  await page.getByLabel('Title', { exact: true }).fill('Road journal');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Add entry' }).click();
  await page.getByLabel('Date', { exact: true }).fill(date);
  await page.getByLabel('Entry title').fill('First stop');
  await page.getByLabel('Story').fill('We stopped by the lake.');
  await page.getByRole('button', { name: 'Save journey' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Road journal' })).toBeVisible();
  await expect(page.getByRole('link', { name: /journal & photos/ })).toHaveAttribute('href', `/trips/${trip.id}?tab=journal`);
  await page.getByText('Read entries', { exact: true }).click();
  await expect(page.getByText('We stopped by the lake.')).toBeVisible();
});
