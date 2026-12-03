/**
 * Responsive and baseline accessibility checks, run on desktop, a phone
 * (Pixel 7, 412 px) and the smallest supported phone width (360 px). Checks are structural (no axe dependency): no sideways scrolling,
 * one main landmark and h1 per page, every button and form control named.
 */
import { test, expect } from '@playwright/test';
import { seedRichTrip, signInAs } from './support.js';

let seeded;
test.beforeAll(async ({ request }) => {
  seeded = await seedRichTrip(request);
});

async function auditPage(page) {
  return page.evaluate(() => {
    const visible = (el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    };
    const name = (el) => (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim()
      || (el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby'))?.textContent?.trim());
    const unnamedButtons = [...document.querySelectorAll('button, [role="button"], a[href]')]
      .filter(visible).filter((el) => !name(el) && !el.querySelector('img[alt]:not([alt=""])'))
      .map((el) => el.outerHTML.slice(0, 120));
    const unlabelledFields = [...document.querySelectorAll('input:not([type=hidden]), select, textarea')]
      .filter(visible)
      .filter((el) => !(el.labels?.length || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')))
      .map((el) => el.outerHTML.slice(0, 120));
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      mains: document.querySelectorAll('main').length,
      h1s: [...document.querySelectorAll('h1')].filter(visible).length,
      unnamedButtons,
      unlabelledFields,
    };
  });
}

const tabs = ['plan', 'convoy', 'overview', 'rsvp', 'bookings', 'expenses', 'files', 'lists', 'collaboration', 'journal'];

test('signed-in pages fit the screen and expose names to assistive tech', async ({ page }) => {
  test.setTimeout(180_000);
  await signInAs(page, seeded.people.host);
  const id = seeded.trip.id;
  const paths = ['/home', '/trips', '/vacay', '/atlas', '/collections', '/journey', '/trips/create', '/trips/join', `/trips/${id}/expenses`, `/trips/${id}/expenses/add`,
    ...tabs.map((tab) => `/trips/${id}?tab=${tab}`)];
  const problems = [];
  for (const path of paths) {
    await page.goto(path);
    await page.waitForLoadState('networkidle').catch(() => {});
    const report = await auditPage(page);
    if (report.overflow > 1) problems.push(`${path}: page scrolls sideways by ${report.overflow}px`);
    if (report.mains !== 1) problems.push(`${path}: ${report.mains} <main> landmarks`);
    if (report.h1s !== 1) problems.push(`${path}: ${report.h1s} visible <h1>`);
    for (const html of report.unnamedButtons) problems.push(`${path}: unnamed control ${html}`);
    for (const html of report.unlabelledFields) problems.push(`${path}: unlabelled field ${html}`);
  }
  expect(problems).toEqual([]);
});

test('public pages fit the screen', async ({ page }) => {
  await page.route((url) => !['127.0.0.1', 'localhost'].includes(url.hostname), (route) => route.abort());
  for (const path of ['/', '/login', '/signup']) {
    await page.goto(path);
    const report = await auditPage(page);
    expect(report.overflow, `${path} scrolls sideways`).toBeLessThanOrEqual(1);
    expect(report.unnamedButtons, path).toEqual([]);
    expect(report.unlabelledFields, path).toEqual([]);
  }
});

test('phones get thumb-reachable navigation and scrollable trip sections', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone layout only');
  await signInAs(page, seeded.people.host);
  await page.goto(`/trips/${seeded.trip.id}?tab=plan`);
  const bottomNav = page.getByRole('navigation', { name: 'Primary' });
  await expect(bottomNav).toBeVisible();
  await bottomNav.getByRole('link', { name: 'Trips' }).click();
  await expect(page).toHaveURL(/\/trips$/);
  await page.goto(`/trips/${seeded.trip.id}?tab=plan`);
  const journal = page.getByRole('tab', { name: 'Journal' });
  await journal.scrollIntoViewIfNeeded();
  await journal.click();
  await expect(journal).toHaveAttribute('aria-selected', 'true');
  const tapTargets = await page.getByRole('tab').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  expect(Math.min(...tapTargets)).toBeGreaterThanOrEqual(44);
});

test('the trip planner gives the map priority and keeps the side panels accessible', async ({ page, isMobile }) => {
  await signInAs(page, seeded.people.host);
  await page.goto(`/trips/${seeded.trip.id}?tab=plan`);
  const planner = page.locator('.trip-planner');
  const map = planner.locator('.trip-planner-map-canvas');
  const itinerary = planner.getByRole('region', { name: 'Itinerary' });
  const places = planner.getByRole('region', { name: 'Saved Places' });
  await expect(map).toBeVisible();

  if (isMobile) {
    await expect(itinerary).toBeHidden();
    await planner.getByRole('button', { name: 'Schedule', exact: true }).click();
    await expect(itinerary).toBeVisible();
    await expect(map).toBeHidden();
    await planner.getByRole('button', { name: 'Places', exact: true }).click();
    await expect(places).toBeVisible();
    await planner.getByRole('button', { name: 'Map', exact: true }).click();
    await expect(map).toBeVisible();
    return;
  }

  await expect(itinerary).toBeVisible();
  await expect(places).toBeVisible();
  const mapBounds = await map.boundingBox();
  const itineraryBounds = await itinerary.boundingBox();
  const placesBounds = await places.boundingBox();
  expect(mapBounds.x).toBeGreaterThan(itineraryBounds.x + itineraryBounds.width);
  expect(placesBounds.x).toBeGreaterThan(mapBounds.x + mapBounds.width);
  expect(mapBounds.width).toBeGreaterThan(itineraryBounds.width + placesBounds.width);
  await planner.getByRole('button', { name: 'Expand map' }).click();
  await expect(itinerary).toBeHidden();
  await expect(places).toBeHidden();
  expect((await map.boundingBox()).width).toBeGreaterThan(mapBounds.width);
  await planner.getByRole('button', { name: 'Show panels' }).click();
  await expect(itinerary).toBeVisible();
  await expect(places).toBeVisible();
});
