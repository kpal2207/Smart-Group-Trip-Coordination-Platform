import { test, expect } from '@playwright/test';
import { createTrip, seedRichTrip, signInAs } from './support.js';

const ARTIFACT_DIR = 'C:/Users/RAHUL/.gemini/antigravity/brain/9a024c04-66ed-4385-b092-f0fed12dc433';

test('verify destination photos, nearby fallback, broken URL fallback, and Trip Details responsive layout', async ({ browser, request }) => {
  test.setTimeout(180_000);

  // 1. Nashik trip (exact destination photo) + rich trip data
  const { trip: nashikTrip, people } = await seedRichTrip(request, {
    title: 'Nashik Vineyard Weekend',
    destination: 'Nashik, Maharashtra',
  });

  // 2. Goa trip (second distinct destination photo)
  const goaTrip = await createTrip(request, people.host, {
    title: 'Goa Beach Escape',
    destination: 'Goa, India',
  });

  // 3. Nearby-location trip (Igatpuri -> Western Ghats, Maharashtra)
  const igatpuriTrip = await createTrip(request, people.host, {
    title: 'Igatpuri Monsoon Drive',
    destination: 'Igatpuri, Maharashtra',
  });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  await signInAs(page, people.host);

  // Check /trips cards: two different destination photos + one nearby-location photo
  await page.goto('/trips');
  await page.waitForLoadState('networkidle').catch(() => {});
  const nashikCard = page.locator('.trip-tile', { hasText: 'Nashik Vineyard Weekend' }).locator('.destination-art');
  const goaCard = page.locator('.trip-tile', { hasText: 'Goa Beach Escape' }).locator('.destination-art');
  const igatpuriCard = page.locator('.trip-tile', { hasText: 'Igatpuri Monsoon Drive' }).locator('.destination-art');

  await expect(nashikCard).toHaveAttribute('data-photo-id', 'nashik');
  await expect(goaCard).toHaveAttribute('data-photo-id', 'goa-coast');
  await expect(igatpuriCard).toHaveAttribute('data-photo-id', 'western-ghats');
  await expect(igatpuriCard).toHaveAttribute('data-photo-match', 'nearby');
  await expect(igatpuriCard.locator('.destination-art__badge')).toContainText('Nearby: Western Ghats, Maharashtra');

  // Verify images actually loaded (naturalWidth > 0)
  for (const card of [nashikCard, goaCard, igatpuriCard]) {
    const loaded = await card.locator('img').evaluate((img) => img.complete && img.naturalWidth > 0);
    expect(loaded).toBeTruthy();
  }

  // Check broken image URL fallback by intercepting /trips/ response for Goa trip with a broken cover_photo_url
  await page.route(`**/trips/${goaTrip.id}`, async (route) => {
    if (route.request().method() === 'GET' && route.request().resourceType() !== 'document') {
      const response = await route.fetch();
      const json = await response.json();
      json.cover_photo_url = 'http://127.0.0.1:5174/non-existent-broken-cover.jpg';
      await route.fulfill({ response, json });
      return;
    }
    await route.continue();
  });

  await page.goto(`/trips/${goaTrip.id}?tab=overview`);
  await page.waitForLoadState('networkidle').catch(() => {});
  const brokenHeroArt = page.locator('.trip-hero__art .destination-art');
  await expect(brokenHeroArt).toHaveAttribute('data-photo-fallback', 'true');
  await expect(brokenHeroArt.locator('img')).toHaveAttribute('src', '/images/destinations/neutral-road.jpg');
  const fallbackLoaded = await brokenHeroArt.locator('img').evaluate((img) => img.complete && img.naturalWidth > 0);
  expect(fallbackLoaded).toBeTruthy();
  await page.unroute(`**/trips/${goaTrip.id}`);

  // Check Trip Details across 390px, 768px, 1440px, and 1920px
  for (const width of [390, 768, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/trips/${nashikTrip.id}?tab=rsvp`);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(400);

    const rsvpMetrics = await page.evaluate(() => {
      const ws = document.querySelector('.trip-workspace');
      const header = document.querySelector('.trip-hero');
      const tabs = document.querySelector('.trip-tabs-bar');
      const panel = document.querySelector('.trip-tab-panel');
      const wsStyle = getComputedStyle(ws);
      return {
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        padLeft: parseFloat(wsStyle.paddingLeft),
        padRight: parseFloat(wsStyle.paddingRight),
        headerRect: header.getBoundingClientRect().toJSON(),
        tabsRect: tabs.getBoundingClientRect().toJSON(),
        panelRect: panel.getBoundingClientRect().toJSON(),
      };
    });

    expect(rsvpMetrics.overflow, `overflow at ${width}px`).toBeLessThanOrEqual(1);
    expect(Math.abs(rsvpMetrics.headerRect.left - rsvpMetrics.tabsRect.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(rsvpMetrics.headerRect.right - rsvpMetrics.tabsRect.right)).toBeLessThanOrEqual(1);
    expect(Math.abs(rsvpMetrics.tabsRect.left - rsvpMetrics.panelRect.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(rsvpMetrics.tabsRect.right - rsvpMetrics.panelRect.right)).toBeLessThanOrEqual(1);

    if (width === 390) {
      expect(rsvpMetrics.padLeft).toBeGreaterThanOrEqual(14);
      expect(rsvpMetrics.padLeft).toBeLessThanOrEqual(18);
      const tabHeights = await page.getByRole('tab').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
      expect(Math.min(...tabHeights)).toBeGreaterThanOrEqual(44);
    } else {
      expect(rsvpMetrics.padLeft).toBeGreaterThanOrEqual(24);
      expect(rsvpMetrics.padLeft).toBeLessThanOrEqual(40);
    }

    if (width === 1440 || width === 1920) {
      await page.screenshot({
        path: `${ARTIFACT_DIR}/after-rsvp-${width}.png`,
        fullPage: true,
      });

      // Verify switching to Plan tab keeps workspace width consistent
      await page.getByRole('tab', { name: 'Plan' }).click();
      await page.waitForTimeout(300);
      const planWidth = await page.locator('.trip-workspace').evaluate((el) => el.getBoundingClientRect().width);
      const expectedWidth = width; // width: 100% of viewport
      expect(Math.abs(planWidth - expectedWidth)).toBeLessThanOrEqual(2);
    }
  }

  await context.close();

  // Verify /login left panel photo fills the entire panel behind the scrim
  const loginContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
  });
  const loginPage = await loginContext.newPage();
  await loginPage.goto('/login');
  await loginPage.waitForLoadState('networkidle').catch(() => {});
  const authBoxes = await loginPage.evaluate(() => {
    const panel = document.querySelector('.auth-live-panel').getBoundingClientRect();
    const art = document.querySelector('.auth-panel-art').getBoundingClientRect();
    return {
      panelWidth: panel.width,
      panelHeight: panel.height,
      artWidth: art.width,
      artHeight: art.height,
      artLeft: art.left,
      panelLeft: panel.left,
    };
  });
  expect(Math.abs(authBoxes.artWidth - authBoxes.panelWidth)).toBeLessThanOrEqual(1);
  expect(Math.abs(authBoxes.artHeight - authBoxes.panelHeight)).toBeLessThanOrEqual(1);
  expect(Math.abs(authBoxes.artLeft - authBoxes.panelLeft)).toBeLessThanOrEqual(1);
  await loginPage.screenshot({ path: `${ARTIFACT_DIR}/after-login-1440.png` });
  await loginContext.close();
});
