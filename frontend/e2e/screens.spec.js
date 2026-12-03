/**
 * Visual capture of the major screens in both themes and three widths.
 * Not part of the regular run: `SCREENSHOTS=1 npx playwright test e2e/screens.spec.js`.
 * Images go to test-results/screens/.
 */
import { test } from '@playwright/test';
import { seedRichTrip, signInAs } from './support.js';

test.skip(!process.env.SCREENSHOTS, 'set SCREENSHOTS=1 to capture screens');

const VIEWPORTS = { desktop: { width: 1440, height: 900 }, tablet: { width: 834, height: 1112 }, mobile: { width: 390, height: 844 } };
const PAGES = (process.env.SCREENS || 'landing,login,home,trips,plan,convoy,overview,rsvp,bookings,expenses,files,lists,collaboration,journal,costs,create,join')
  .split(',');
const THEMES = (process.env.THEMES || 'light,dark').split(',');
const SIZES = (process.env.SIZES || 'desktop,tablet,mobile').split(',');

test('capture screens', async ({ browser, request }) => {
  test.setTimeout(600_000);
  const { trip, people } = await seedRichTrip(request);
  for (const theme of THEMES) {
    for (const size of SIZES) {
      const context = await browser.newContext({ viewport: VIEWPORTS[size], colorScheme: theme, serviceWorkers: 'block' });
      const page = await context.newPage();
      await page.addInitScript((value) => localStorage.setItem('convoy_theme', value), theme);
      const publicPages = new Set(['landing', 'login']);
      for (const name of PAGES) {
        if (publicPages.has(name)) {
          const anonymous = await context.browser().newContext({ viewport: VIEWPORTS[size], colorScheme: theme });
          const anon = await anonymous.newPage();
          await anon.addInitScript((value) => localStorage.setItem('convoy_theme', value), theme);
          await anon.route((url) => !['127.0.0.1', 'localhost'].includes(url.hostname), (route) => route.abort());
          await anon.goto(name === 'landing' ? '/' : '/login');
          await anon.waitForTimeout(name === 'landing' ? 2200 : 600);
          await anon.screenshot({ path: `test-results/screens/${theme}-${size}-${name}.png`, fullPage: true });
          await anonymous.close();
          continue;
        }
        if (!page.__signedIn) { await signInAs(page, people.host); page.__signedIn = true; }
        const tabs = ['plan', 'convoy', 'overview', 'rsvp', 'bookings', 'expenses', 'files', 'lists', 'collaboration', 'journal'];
        const url = name === 'home' ? '/home' : name === 'trips' ? '/trips' : name === 'create' ? '/trips/create'
          : name === 'join' ? '/trips/join' : name === 'costs' ? `/trips/${trip.id}/expenses`
            : tabs.includes(name) ? `/trips/${trip.id}?tab=${name}` : '/home';
        await page.goto(url);
        await page.waitForLoadState('networkidle').catch(() => {});
        await page.waitForTimeout(700);
        await page.screenshot({ path: `test-results/screens/${theme}-${size}-${name}.png`, fullPage: true });
      }
      await context.close();
    }
  }
});
