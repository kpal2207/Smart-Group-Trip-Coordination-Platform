/**
 * Shared browser-test helpers.
 *
 * - Supabase Auth is emulated by answering the supabase-js HTTP calls in the
 *   browser with sessions whose access token is an HS256 token signed with the
 *   e2e backend's secret. The real backend verifies those tokens and owns all
 *   authorization, so the journeys exercise real API permissions. What is NOT
 *   covered here: Supabase Auth itself, Supabase Realtime and Storage (see
 *   backend/tests/test_database_security.py for the database-side policies).
 * - Every request to a host other than 127.0.0.1 is blocked.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';

export const API = 'http://127.0.0.1:8001';
const SUPABASE = 'http://127.0.0.1:54321';
const SECRET = 'e2e-only-secret-key-0123456789abcdef-not-for-production';
const STORAGE_KEY = 'sb-127-auth-token';

const b64url = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

const displayNames = new Map();

export function signToken(email, ttlSeconds = 3600) {
  const header = b64url({ alg: 'HS256', typ: 'JWT' });
  const name = displayNames.get(email);
  const payload = b64url({
    sub: email, email, exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    ...(name ? { user_metadata: { name } } : {}),
  });
  const signature = createHmac('sha256', SECRET).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${signature}`;
}

let counter = 0;
export function newUser(label = 'traveller', name = null) {
  counter += 1;
  const id = `${Date.now().toString(36)}${counter}`;
  const user = {
    name: name || `${label[0].toUpperCase()}${label.slice(1)} ${counter}`,
    email: `${label}.${id}@example.test`, password: 'Trip-pass-2026!', uuid: randomUUID(),
  };
  displayNames.set(user.email, user.name);
  return user;
}

function session(user) {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: signToken(user.email),
    refresh_token: `refresh-${user.uuid}`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: now + 3600,
    user: {
      id: user.uuid, aud: 'authenticated', role: 'authenticated', email: user.email,
      user_metadata: { name: user.name }, app_metadata: { provider: 'email' },
      created_at: new Date().toISOString(),
    },
  };
}

/** Block non-local traffic and answer Supabase Auth calls for `accounts`. */
export async function emulateSupabase(page, accounts = []) {
  const byEmail = new Map(accounts.map((user) => [user.email, user]));
  await page.route((url) => !['127.0.0.1', 'localhost'].includes(url.hostname), (route) => route.abort());
  await page.route(`${SUPABASE}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const body = request.postDataJSON?.() ?? null;
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const user = byEmail.get(body?.email);
      if (!user || body?.password !== user.password) {
        return route.fulfill({ status: 400, json: { error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' } });
      }
      return route.fulfill({ json: session(user) });
    }
    if (url.pathname === '/auth/v1/signup') {
      const user = { ...newUser('signup'), email: body.email, password: body.password, name: body.data?.name || 'New user' };
      displayNames.set(user.email, user.name);
      byEmail.set(user.email, user);
      return route.fulfill({ json: session(user) });
    }
    if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, body: '' });
    if (url.pathname === '/auth/v1/user') {
      const token = (request.headers().authorization || '').replace('Bearer ', '');
      const user = [...byEmail.values()].find((candidate) => signToken(candidate.email).split('.')[1] === token.split('.')[1]);
      return user ? route.fulfill({ json: session(user).user }) : route.fulfill({ status: 401, json: {} });
    }
    return route.fulfill({ status: 404, json: { message: 'not emulated' } });
  });
}

/** Start the page already signed in as `user` (as after a previous visit). */
export async function signInAs(page, user, accounts = [user]) {
  await emulateSupabase(page, accounts);
  await page.addInitScript(([key, value]) => {
    if (!window.localStorage.getItem(key)) window.localStorage.setItem(key, value);
  }, [STORAGE_KEY, JSON.stringify(session(user))]);
}

/** Call the backend directly as `user` (for setup the journey is not about). */
export async function api(request, user, method, path, data) {
  const response = await request.fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${signToken(user.email)}`, 'Content-Type': 'application/json' },
    data: data === undefined ? undefined : JSON.stringify(data),
  });
  return response;
}

export async function apiJson(request, user, method, path, data) {
  const response = await api(request, user, method, path, data);
  expect(response.ok(), `${method} ${path} → ${response.status()} ${await response.text()}`).toBeTruthy();
  return response.status() === 204 ? null : response.json();
}

export function isoDate(offsetDays = 0) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

export async function createTrip(request, host, overrides = {}) {
  await apiJson(request, host, 'GET', '/auth/me');
  return apiJson(request, host, 'POST', '/trips/', {
    title: 'Goa Coast Run', destination: 'Goa, India', description: 'Long weekend along the coast',
    start_date: isoDate(0), end_date: isoDate(3), ...overrides,
  });
}

export async function joinTrip(request, user, trip) {
  await apiJson(request, user, 'GET', '/auth/me');
  return apiJson(request, user, 'POST', '/trips/join', { trip_code: trip.trip_code });
}

/** A realistic trip: host + two members with plans, bookings, money, chat and GPS. */
export async function seedRichTrip(request, { title = 'Konkan Coast Road Trip', destination = 'Goa, India' } = {}) {
  const host = newUser('aisha', 'Aisha Kapoor');
  const rohan = newUser('rohan', 'Rohan Mehta');
  const mei = newUser('mei', 'Mei Tanaka');
  const trip = await createTrip(request, host, {
    title, destination, description: 'Four friends, two cars, one coastline. Beaches, forts and long lunches.',
    start_date: isoDate(0), end_date: isoDate(4),
  });
  for (const member of [rohan, mei]) await joinTrip(request, member, trip);
  const people = { host, rohan, mei };
  const id = trip.id;
  const stops = [
    ['Breakfast at Mapusa market', 0, '08:30', 'Mapusa', 'activity'],
    ['Fort Aguada sunset', 0, '17:30', 'Candolim', 'stop'],
    ['Dudhsagar falls day trip', 1, '07:00', 'Mollem', 'activity'],
    ['Palolem beach camp', 2, '15:00', 'Canacona', 'stop'],
  ];
  for (const [stopTitle, day, time, location, kind] of stops) {
    await apiJson(request, host, 'POST', `/trips/${id}/itinerary`, {
      title: stopTitle, stop_date: isoDate(day), local_time: time, location, kind,
    });
  }
  await apiJson(request, host, 'POST', `/trips/${id}/bookings`, {
    title: 'Casa Anjuna Heritage Villa', category: 'lodging', status: 'confirmed',
    start_date: isoDate(0), end_date: isoDate(2), confirmation: 'CA-55821',
  });
  await apiJson(request, host, 'POST', `/trips/${id}/bookings`, {
    title: 'Palolem beach huts', category: 'lodging', status: 'planned', start_date: isoDate(2), end_date: isoDate(4),
  });
  await apiJson(request, host, 'POST', `/trips/${id}/lists/task`, { title: 'Book fuel stop at Panvel' });
  await apiJson(request, host, 'POST', `/trips/${id}/collaboration/polls`, {
    question: 'Seafood dinner on night two?', options: ['Fisherman’s Wharf', 'Britto’s', 'Cook at the villa'],
  });
  await apiJson(request, rohan, 'POST', `/trips/${id}/collaboration/chat`, { body: 'Leaving Pune at 6 sharp, fuel up tonight!' });
  await apiJson(request, mei, 'POST', `/trips/${id}/collaboration/chat`, { body: 'I’ll bring the speaker and snacks.' });
  const me = await apiJson(request, host, 'GET', '/auth/me');
  const members = await apiJson(request, host, 'GET', `/trips/${id}/members`);
  const ids = members.map((member) => member.user_id);
  const meiId = members.find((member) => member.name === mei.name)?.user_id ?? ids[ids.length - 1];
  await apiJson(request, host, 'POST', `/trips/${id}/lists/packing`, { title: 'Sunscreen', quantity: 2, assignee_id: meiId });
  await apiJson(request, host, 'POST', `/trips/${id}/expenses`, {
    title: 'Villa deposit', amount: '18000.00', currency: 'INR', category: 'Accommodation', payer_id: me.id, member_ids: ids,
  });
  const rohanMe = await apiJson(request, rohan, 'GET', '/auth/me');
  await apiJson(request, rohan, 'POST', `/trips/${id}/expenses`, {
    title: 'Fuel, Pune to Goa', amount: '4200.00', currency: 'INR', category: 'Transport', payer_id: rohanMe.id, member_ids: ids,
  });
  const pings = [[host, 15.5004, 73.8277, 48], [rohan, 15.4862, 73.8350, 42], [mei, 15.4611, 73.8102, 0]];
  for (const [user, latitude, longitude, speed] of pings) {
    await apiJson(request, user, 'POST', `/trips/${id}/telemetry`, { latitude, longitude, speed_kmh: speed, heading: 180 });
  }
  return { trip, people };
}
