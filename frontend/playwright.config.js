import { defineConfig, devices } from '@playwright/test';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Browser tests run the real React app against the real FastAPI backend on a
 * throwaway SQLite file. Supabase Auth is emulated in the browser (see
 * e2e/support.js); no request leaves 127.0.0.1, and production settings in
 * backend/.env and frontend/.env are overridden, never used.
 */
const API_PORT = 8001;
const WEB_PORT = 5174;
const dbDir = process.env.E2E_DB_DIR || mkdtempSync(join(tmpdir(), 'convoysync-e2e-'));
process.env.E2E_DB_DIR = dbDir;
// Relative to ../backend, where the API server runs.
const python = process.env.E2E_PYTHON || '.venv/bin/python';
// Use a system Chromium when present; otherwise run `npx playwright install chromium`.
const chromium = process.env.E2E_CHROMIUM
  || (!process.env.CI && existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    trace: 'retain-on-failure',
    serviceWorkers: 'block',
    launchOptions: chromium ? { executablePath: chromium } : {},
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }, testIgnore: process.env.SCREENSHOTS ? [] : /screens\.spec\.js/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /responsive\.spec\.js/ },
    // Smallest supported phone width (NFR-14).
    { name: 'small-phone', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 } }, testMatch: /responsive\.spec\.js/ },
  ],
  webServer: [
    {
      command: `${python} -m scripts.e2e_server --db ${join(dbDir, 'e2e.db')} --port ${API_PORT} --frontend-origin http://127.0.0.1:${WEB_PORT}`,
      cwd: '../backend',
      url: `http://127.0.0.1:${API_PORT}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npx vite --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        VITE_API_URL: `http://127.0.0.1:${API_PORT}`,
        VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
        VITE_SUPABASE_ANON_KEY: 'e2e-anon-key',
      },
    },
  ],
});
