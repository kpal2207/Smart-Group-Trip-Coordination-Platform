import { chromium, devices } from '@playwright/test';
const out = [];
const browser = await chromium.launch();
for (const [label, opts, cpu] of [['Desktop', { viewport: { width: 1440, height: 900 } }, 1], ['Mobile (Pixel 7, 4x CPU throttle, Fast 3G)', { ...devices['Pixel 7'] }, 4]]) {
  for (const path of ['/', '/login']) {
    const runs = [];
    for (let i = 0; i < 5; i++) {
      const ctx = await browser.newContext({ ...opts, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
      if (cpu > 1) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
      await page.route(u => !['127.0.0.1','localhost'].includes(new URL(u).hostname), r => r.abort());
      await page.goto('http://127.0.0.1:4179' + path, { waitUntil: 'load' });
      await page.waitForTimeout(300);
      const m = await page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0];
        const fcp = performance.getEntriesByName('first-contentful-paint')[0];
        return { fcp: fcp ? fcp.startTime : null, dcl: nav.domContentLoadedEventEnd, load: nav.loadEventEnd, bytes: performance.getEntriesByType('resource').reduce((s, r) => s + (r.transferSize || 0), nav.transferSize || 0) };
      });
      runs.push(m); await ctx.close();
    }
    const med = k => { const v = runs.map(r => r[k]).sort((a, b) => a - b); return Math.round(v[2]); };
    out.push({ device: label, page: path, fcp_ms: med('fcp'), dom_content_loaded_ms: med('dcl'), load_ms: med('load'), transfer_kb: Math.round(med('bytes') / 1024) });
  }
}
await browser.close();
console.log(JSON.stringify(out, null, 1));
