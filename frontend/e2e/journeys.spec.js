/**
 * End-to-end user journeys: the real React app in Chromium against the real
 * FastAPI backend (throwaway SQLite). Supabase Auth is emulated (see
 * support.js); Supabase Realtime and Storage are not available here, so live
 * updates are verified through the API refreshes the app performs, and the
 * database-side Realtime/RLS rules are covered by backend/tests.
 */
import { test, expect } from '@playwright/test';
import { API, api, apiJson, createTrip, signToken, emulateSupabase, isoDate, joinTrip, newUser, signInAs } from './support.js';

async function openTab(page, name) {
  await page.getByRole('tab', { name }).click();
}

test.describe('accounts', () => {
  test('1. a new traveller signs up and lands on their dashboard', async ({ page, request }) => {
    const user = newUser('newcomer', 'Priya Nair');
    await emulateSupabase(page, []);
    await page.goto('/signup');
    await page.getByLabel('Full Name').fill(user.name);
    await page.getByLabel('Email Address').fill(user.email);
    await page.getByLabel('Password', { exact: true }).fill(user.password);
    await page.getByLabel('Confirm Password').fill(user.password);
    await page.locator('form button[type="submit"]').click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Priya');
    // The backend provisioned exactly this account.
    const me = await apiJson(request, user, 'GET', '/auth/me');
    expect(me.email).toBe(user.email);
  });

  test('a returning traveller signs in; a wrong password is refused', async ({ page }) => {
    const user = newUser('returning', 'Dev Shah');
    await emulateSupabase(page, [user]);
    await page.goto('/login');
    await page.getByLabel('Email').fill(user.email);
    await page.getByLabel('Password').fill('wrong-password');
    await page.getByRole('button', { name: /^sign in$/i }).click();
    await expect(page.getByText(/invalid/i).first()).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
    await page.getByLabel('Password').fill(user.password);
    await page.getByRole('button', { name: /^sign in$/i }).click();
    await expect(page).toHaveURL(/\/home$/);
  });

  test('signed-out visitors are sent to sign in', async ({ page }) => {
    await emulateSupabase(page, []);
    await page.goto('/trips');
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe('trip lifecycle', () => {
  test('2–3. a host creates a trip and an invited friend joins through the link', async ({ page, browser, request }) => {
    const host = newUser('host', 'Aisha Kapoor');
    const friend = newUser('friend', 'Rohan Mehta');
    await signInAs(page, host);
    await page.goto('/trips/create');
    await page.getByLabel('Trip name').fill('Coorg coffee weekend');
    await page.getByLabel('Destination').fill('Coorg, Karnataka');
    await page.getByLabel('Start date').fill(isoDate(5));
    await page.getByLabel('End date').fill(isoDate(7));
    await page.getByRole('button', { name: 'Create trip' }).click();
    await expect(page.getByText('Trip created')).toBeVisible();
    const inviteLink = await page.getByLabel('Invite link').inputValue();
    expect(inviteLink).toMatch(/\/trips\/join\/[A-Z0-9]{8}$/);

    const friendContext = await browser.newContext();
    const friendPage = await friendContext.newPage();
    await signInAs(friendPage, friend);
    await friendPage.goto(new URL(inviteLink).pathname);
    await friendPage.getByRole('button', { name: 'Join this trip' }).click();
    await expect(friendPage).toHaveURL(/\/trips\/\d+/);
    await expect(friendPage.getByRole('heading', { name: 'Coorg coffee weekend' })).toBeVisible();
    await expect(friendPage.getByText('Member', { exact: true })).toBeVisible();

    // The host sees the new member.
    const [trip] = await apiJson(request, host, 'GET', '/trips/');
    const members = await apiJson(request, host, 'GET', `/trips/${trip.id}/members`);
    expect(members.map((member) => member.name).sort()).toEqual(['Aisha Kapoor', 'Rohan Mehta']);
    await friendContext.close();
  });

  test('a wrong join code is explained, not silently ignored', async ({ page }) => {
    const user = newUser('guesser');
    await signInAs(page, user);
    await page.goto('/trips/join');
    await page.getByLabel('Trip code').fill('ZZZZ9999');
    await page.getByRole('button', { name: 'Join trip' }).click();
    await expect(page.getByRole('alert')).toContainText(/not found/i);
  });

  test('5. the host ends the trip after confirming, and members see it ended', async ({ page, request }) => {
    const host = newUser('ender', 'Host Ender');
    const member = newUser('rider');
    const trip = await createTrip(request, host);
    await joinTrip(request, member, trip);
    await signInAs(page, host);
    await page.goto(`/trips/${trip.id}?tab=overview`);
    await page.getByRole('button', { name: 'End trip' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('End this trip for everyone?');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    expect((await apiJson(request, member, 'GET', `/trips/${trip.id}`)).status).toBe('active');

    await page.getByRole('button', { name: 'End trip' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'End trip' }).click();
    await expect(page.locator('.trip-hero').getByText('Ended', { exact: true })).toBeVisible();
    expect((await apiJson(request, member, 'GET', `/trips/${trip.id}`)).status).toBe('ended');
    // Members can no longer write to an ended trip.
    expect((await api(request, member, 'POST', `/trips/${trip.id}/telemetry`, { latitude: 1, longitude: 1, speed_kmh: 1 })).status()).toBe(409);
  });

  test('host transfer moves permissions to the new host', async ({ page, request }) => {
    const host = newUser('oldhost', 'Old Host');
    const member = newUser('newhost', 'New Host');
    const trip = await createTrip(request, host);
    await joinTrip(request, member, trip);
    await signInAs(page, host);
    await page.goto(`/trips/${trip.id}?tab=rsvp`);
    await page.getByLabel('Transfer host ownership').selectOption({ label: 'New Host' });
    await page.getByRole('button', { name: /transfer host/i }).first().click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Transfer host' }).click();
    await expect.poll(async () => (await apiJson(request, member, 'GET', `/trips/${trip.id}`)).host_id)
      .not.toBe((await apiJson(request, host, 'GET', '/auth/me')).id);
    expect((await api(request, host, 'POST', `/trips/${trip.id}/end`)).status()).toBe(403);
  });
});

test.describe('planning together', () => {
  test('4. the host adds an itinerary stop and members see it', async ({ page, browser, request }) => {
    const host = newUser('planner', 'Plan Host');
    const member = newUser('viewer', 'Plan Viewer');
    const trip = await createTrip(request, host);
    await joinTrip(request, member, trip);
    await signInAs(page, host);
    await page.goto(`/trips/${trip.id}?tab=plan`);
    await page.getByRole('button', { name: 'Add stop' }).click();
    const form = page.getByRole('form', { name: 'Add stop' });
    await form.getByLabel('Title').fill('Sunrise at Chapora Fort');
    await form.getByLabel('Location (optional)').fill('Vagator');
    await form.getByRole('button', { name: 'Save stop' }).click();
    await expect(page.getByText('Sunrise at Chapora Fort').first()).toBeVisible();

    const memberContext = await browser.newContext();
    const memberPage = await memberContext.newPage();
    await signInAs(memberPage, member);
    await memberPage.goto(`/trips/${trip.id}?tab=plan`);
    await expect(memberPage.getByText('Sunrise at Chapora Fort').first()).toBeVisible();
    // Planning edits are host-only, in the UI and in the API.
    await expect(memberPage.getByRole('button', { name: 'Add stop' })).toHaveCount(0);
    expect((await api(request, member, 'POST', `/trips/${trip.id}/itinerary`, { title: 'x', stop_date: isoDate(0) })).status()).toBe(403);
    await memberContext.close();
  });

  test('7a. bookings: the host records a stay', async ({ page, request }) => {
    const host = newUser('booker');
    const trip = await createTrip(request, host);
    await signInAs(page, host);
    await page.goto(`/trips/${trip.id}?tab=bookings`);
    await page.getByRole('button', { name: 'Add booking' }).click();
    const form = page.getByRole('form', { name: 'Add booking' });
    await form.getByLabel('Title').fill('Seaview homestay');
    await form.getByLabel('Status').selectOption('confirmed');
    await form.getByRole('button', { name: /save/i }).click();
    await expect(page.getByText('Seaview homestay').first()).toBeVisible();
    const bookings = await apiJson(request, host, 'GET', `/trips/${trip.id}/bookings`);
    expect(bookings.map((booking) => [booking.title, booking.status])).toEqual([['Seaview homestay', 'confirmed']]);
  });

  test('7b. expenses: a member logs a cost in rupees and balances use rupees', async ({ page, request }) => {
    const host = newUser('payer', 'Payer Host');
    const member = newUser('sharer', 'Sharer Member');
    const trip = await createTrip(request, host);
    await joinTrip(request, member, trip);
    await signInAs(page, member);
    await page.goto(`/trips/${trip.id}/expenses/add`);
    await page.getByLabel(/Expense Title/).fill('Fuel, Pune to Goa');
    await page.getByLabel(/Amount/).fill('4200');
    await page.getByLabel(/Currency/).selectOption('INR');
    await page.getByRole('button', { name: /submit expense/i }).click();
    await expect(page).toHaveURL(new RegExp(`/trips/${trip.id}/expenses$`));
    await expect(page.getByText('₹4,200.00').first()).toBeVisible();
    await expect(page.getByText(/\$/)).toHaveCount(0);
    // The trip currency is now fixed so balances stay correct.
    const refused = await api(request, host, 'POST', `/trips/${trip.id}/expenses`, {
      title: 'Snacks', amount: '10.00', currency: 'USD', payer_id: (await apiJson(request, host, 'GET', '/auth/me')).id,
      member_ids: (await apiJson(request, host, 'GET', `/trips/${trip.id}/members`)).map((m) => m.user_id),
    });
    expect(refused.status()).toBe(409);
  });

  test('celebrates only after the last cent is settled', async ({ page, request }) => {
    const host = newUser('settlement-host');
    const member = newUser('settlement-member');
    const trip = await createTrip(request, host);
    await joinTrip(request, member, trip);
    const payer = await apiJson(request, host, 'GET', '/auth/me');
    const members = await apiJson(request, host, 'GET', `/trips/${trip.id}/members`);
    const expense = await api(request, host, 'POST', `/trips/${trip.id}/expenses`, {
      title: 'Fuel', amount: '1000.00', currency: 'INR', payer_id: payer.id,
      member_ids: members.map((item) => item.user_id),
    });
    expect(expense.status()).toBe(201);

    await signInAs(page, member);
    await page.goto(`/trips/${trip.id}/expenses`);
    const confetti = page.locator('.settlement-confetti');
    await page.getByRole('button', { name: 'Settle Up', exact: true }).click();
    await page.getByLabel(/Amount \(INR\)/).fill('499.96');
    await page.getByRole('button', { name: 'Record Payment' }).click();
    await expect(page.locator('.settlement-banner-pending')).toContainText('₹0.04');
    await expect(confetti).toHaveCount(0);

    await page.getByRole('button', { name: 'Settle Up', exact: true }).click();
    await page.getByLabel(/Amount \(INR\)/).fill('0.04');
    await page.getByRole('button', { name: 'Record Payment' }).click();
    await expect(page.locator('.settlement-banner-complete')).toContainText('All settled up.');
    await expect(confetti).toHaveCount(1);

    await page.reload();
    await expect(page.locator('.settlement-banner-complete')).toBeVisible();
    await expect(confetti).toHaveCount(0);
  });

  test('an ended trip keeps its expense history read-only but still settles up', async ({ page, request }) => {
    const host = newUser('closer', 'Closing Host');
    const member = newUser('payer', 'Late Payer');
    const trip = await createTrip(request, host);
    await joinTrip(request, member, trip);
    const hostId = (await apiJson(request, host, 'GET', '/auth/me')).id;
    const memberId = (await apiJson(request, member, 'GET', '/auth/me')).id;
    expect((await api(request, host, 'POST', `/trips/${trip.id}/expenses`, {
      title: 'Fuel', payer_id: hostId, amount: '400.00', currency: 'INR', category: 'Fuel',
      split_type: 'equal', member_ids: [hostId, memberId],
    })).status()).toBe(201);
    expect((await api(request, host, 'POST', `/trips/${trip.id}/end`)).status()).toBe(200);

    await signInAs(page, member);
    await page.goto(`/trips/${trip.id}/expenses`);
    await expect(page.getByTestId('expense-trip-status')).toHaveText('Trip ended');
    await expect(page.getByText('Active trip')).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Add Expense/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Dispute Split' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Settle Up' })).toBeEnabled();
    await expect(page.getByText('Fuel').first()).toBeVisible();

    await page.goto(`/trips/${trip.id}/expenses/add`);
    await expect(page.getByRole('heading', { name: 'This trip has ended' })).toBeVisible();
    expect((await api(request, member, 'POST', `/trips/${trip.id}/expenses`, {
      title: 'Late snack', payer_id: memberId, amount: '10.00', currency: 'INR', category: 'Food',
      split_type: 'equal', member_ids: [memberId],
    })).status()).toBe(409);
  });

  test('the host sets the meeting point with the map picker, even when place search is down', async ({ page, request }) => {
    const host = newUser('picker', 'Picking Host');
    const trip = await createTrip(request, host);
    await signInAs(page, host);
    await page.goto(`/trips/${trip.id}?tab=overview`);
    await page.getByRole('button', { name: 'Pick on map' }).click();
    const dialog = page.getByRole('dialog', { name: 'Set the meeting point' });
    await expect(dialog).toBeVisible();

    // The e2e backend points the geocoder at a closed port: search degrades gracefully.
    const search = dialog.getByRole('combobox', { name: 'Search for a place' });
    await search.fill('Panaji bus stand');
    await search.press('Enter');
    await expect(dialog.getByText(/Place search is unavailable right now/)).toBeVisible();

    await search.fill('15.4989, 73.8278');
    await search.press('Enter');
    await dialog.getByPlaceholder('Name this place').fill('Panaji bus stand');
    await dialog.getByRole('button', { name: 'Save meeting point' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.location-field').getByText('Panaji bus stand')).toBeVisible();
    const saved = await apiJson(request, host, 'GET', `/trips/${trip.id}`);
    expect([saved.meeting_point_name, saved.meeting_point_lat, saved.meeting_point_lng]).toEqual(['Panaji bus stand', 15.4989, 73.8278]);

    // Hold the reverse lookup open so confirmation happens before a new name arrives.
    let completeLookup;
    const lookup = new Promise((resolve) => { completeLookup = resolve; });
    await page.route('**/geocode/reverse?*', async (route) => {
      await lookup;
      await route.fulfill({ json: { result: null, available: false } });
    });
    try {
      await page.locator('.location-field').getByRole('button', { name: 'Change' }).click();
      await search.fill('16.25, 74.25');
      await search.press('Enter');
      await expect(dialog.getByText('Looking up the address…')).toBeVisible();
      await dialog.getByRole('button', { name: 'Save meeting point' }).click();
      await expect(dialog).toBeHidden();
      const moved = await apiJson(request, host, 'GET', `/trips/${trip.id}`);
      expect([moved.meeting_point_name, moved.meeting_point_lat, moved.meeting_point_lng]).toEqual(['16.25000, 74.25000', 16.25, 74.25]);
    } finally {
      completeLookup();
    }
  });

  test('collaboration board: chat, notes and links each have their own column', async ({ page, request }) => {
    const host = newUser('talker', 'Talking Host');
    const trip = await createTrip(request, host);
    await signInAs(page, host);
    await page.goto(`/trips/${trip.id}?tab=collaboration`);
    await expect(page.getByRole('heading', { name: /What.s Next/i })).toHaveCount(0);

    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Leaving at 6 sharp');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.locator('.collab-chat__message.is-mine')).toContainText('Leaving at 6 sharp');
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue('');

    await page.getByRole('button', { name: 'New note' }).click();
    await page.getByLabel('Note title').fill('Packing');
    await page.getByLabel('Note', { exact: true }).fill('Rain jackets for everyone');
    await page.getByRole('button', { name: 'Share note' }).click();
    await expect(page.locator('.collab-note')).toContainText('Rain jackets for everyone');

    await page.getByRole('button', { name: 'Add link' }).click();
    await page.getByLabel('Link URL').fill('https://www.example.com/road-status');
    await page.getByLabel('Link title').fill('Road status');
    await page.locator('form[aria-label="Add link"]').getByRole('button', { name: 'Add link' }).click();
    const link = page.locator('.collab-link').filter({ hasText: 'Road status' });
    await expect(link).toContainText('example.com');
    await expect(link.getByRole('link').first()).toHaveAttribute('rel', /noopener/);
    // A link-only post is not shown as an empty note.
    await expect(page.locator('.collab-note')).toHaveCount(1);
  });

  test('6. members share a file and the host downloads it', async ({ page, browser, request }) => {
    const host = newUser('filehost');
    const member = newUser('uploader');
    const trip = await createTrip(request, host);
    await joinTrip(request, member, trip);
    await signInAs(page, member);
    await page.goto(`/trips/${trip.id}?tab=files`);
    await page.locator('input[name="document"]').setInputFiles({ name: 'tickets.txt', mimeType: 'text/plain', buffer: Buffer.from('PNR 4412 · coach B2') });
    await page.getByRole('button', { name: 'Upload file' }).click();
    await expect(page.getByText('tickets.txt').first()).toBeVisible();

    const hostContext = await browser.newContext({ acceptDownloads: true });
    const hostPage = await hostContext.newPage();
    await signInAs(hostPage, host);
    await hostPage.goto(`/trips/${trip.id}?tab=files`);
    const downloadPromise = hostPage.waitForEvent('download');
    await hostPage.getByRole('button', { name: 'Download tickets.txt' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('tickets.txt');
    // Disguised files are refused by the server.
    const fake = await request.fetch(`${API}/trips/${trip.id}/files?filename=photo.png`, {
      method: 'POST', headers: { Authorization: `Bearer ${signToken(member.email)}` },
      data: Buffer.from('<script>alert(1)</script>'),
    });
    expect(fake.status()).toBe(422);
    await hostContext.close();
  });
});

test.describe('on the road', () => {
  test('8. convoy positions from authorised members appear on the live convoy screen', async ({ page, request }) => {
    const host = newUser('lead', 'Lead Driver');
    const member = newUser('tail', 'Tail Driver');
    const outsider = newUser('stranger');
    const trip = await createTrip(request, host);
    await joinTrip(request, member, trip);
    await apiJson(request, host, 'POST', `/trips/${trip.id}/telemetry`, { latitude: 15.5004, longitude: 73.8277, speed_kmh: 48 });
    await apiJson(request, member, 'POST', `/trips/${trip.id}/telemetry`, { latitude: 15.4611, longitude: 73.8102, speed_kmh: 30, is_ghost_mode: true });
    await apiJson(request, outsider, 'GET', '/auth/me');
    expect((await api(request, outsider, 'POST', `/trips/${trip.id}/telemetry`, { latitude: 1, longitude: 1, speed_kmh: 1 })).status()).toBe(403);

    await signInAs(page, host);
    await page.goto(`/trips/${trip.id}?tab=convoy`);
    const roster = page.locator('.convoy-member-card');
    await expect(roster.filter({ hasText: 'Lead Driver' })).toBeVisible();
    await expect(roster.filter({ hasText: 'Tail Driver' })).toBeVisible();
    // Ghost mode: the member is listed but their coordinates never reach other members.
    const locations = await apiJson(request, host, 'GET', `/trips/${trip.id}/convoy/locations`);
    const ghost = locations.find((row) => row.name === 'Tail Driver');
    expect([ghost.latitude, ghost.longitude, ghost.location_status]).toEqual([null, null, 'hidden']);
    expect(locations.find((row) => row.name === 'stranger')).toBeUndefined();
  });

  test('location sharing keeps running across tabs and Ghost Mode survives GPS toggles', async ({ page, context, request }) => {
    const host = newUser('sharer', 'Sharing Host');
    const member = newUser('watcher', 'Watching Member');
    const trip = await createTrip(request, host);
    await joinTrip(request, member, trip);
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 15.5004, longitude: 73.8277, accuracy: 12 });
    await signInAs(page, host);
    await page.goto(`/trips/${trip.id}?tab=convoy`);

    const toggle = (testId) => page.locator('label').filter({ has: page.getByTestId(testId) });
    const share = page.getByTestId('share-location-switch');
    const ghost = page.getByTestId('ghost-mode-switch');
    const hostRow = async () => (await apiJson(request, member, 'GET', `/trips/${trip.id}/convoy/locations`))
      .find((row) => row.name === 'Sharing Host');

    await toggle('share-location-switch').click();
    await expect(share).toBeChecked();
    await expect.poll(async () => (await hostRow())?.latitude ?? null).not.toBeNull();

    // Leaving the convoy tab must not stop sharing (one app-level watcher).
    await page.getByRole('tab', { name: 'Plan' }).click();
    await expect(page.locator('.sharing-indicator')).toBeVisible();
    await page.getByRole('tab', { name: 'Live Convoy' }).click();
    await expect(share).toBeChecked();

    // Ghost Mode hides coordinates from other members immediately...
    await toggle('ghost-mode-switch').click();
    await expect(ghost).toBeChecked();
    await expect.poll(async () => (await hostRow())?.location_status).toBe('hidden');
    expect([(await hostRow()).latitude, (await hostRow()).longitude]).toEqual([null, null]);

    // ...and stays on when GPS sharing is switched off and on again.
    await toggle('share-location-switch').click();
    await expect(share).not.toBeChecked();
    await expect(page.locator('.sharing-indicator')).toHaveCount(0);
    await expect(ghost).toBeChecked();
    await toggle('share-location-switch').click();
    await expect(share).toBeChecked();
    await expect(ghost).toBeChecked();
    expect((await hostRow()).latitude).toBeNull();
  });

  test('the development build can start and stop the convoy simulation', async ({ page, request }) => {
    const host = newUser('demo-host');
    const trip = await createTrip(request, host);
    await signInAs(page, host);
    await page.goto(`/trips/${trip.id}?tab=convoy`);
    await page.getByRole('button', { name: 'Simulate Drive' }).click();
    await expect(page.getByTestId('sim-scenario-bar')).toBeVisible();
    await page.getByRole('button', { name: 'Stop Sim' }).click();
    await expect(page.getByTestId('sim-scenario-bar')).toHaveCount(0);
  });

  test('9–10. an SOS reaches the host’s alerts and notifications, not outsiders', async ({ page, request }) => {
    const host = newUser('sos-host', 'Safety Host');
    const member = newUser('sos-member', 'Stuck Driver');
    const outsider = newUser('sos-outsider');
    const trip = await createTrip(request, host);
    await joinTrip(request, member, trip);
    await apiJson(request, outsider, 'GET', '/auth/me');
    await apiJson(request, member, 'POST', `/trips/${trip.id}/sos`, { latitude: 15.3, longitude: 74.1, message: 'Flat tyre at exit 4' });

    await signInAs(page, host);
    await page.goto(`/trips/${trip.id}?tab=convoy`);
    await expect(page.getByText(/Flat tyre at exit 4/).first()).toBeVisible();
    await page.getByRole('button', { name: /Notifications, \d+ unread/ }).click();
    await expect(page.getByRole('region', { name: 'Notifications' })).toContainText('EMERGENCY SOS from Stuck Driver');

    expect(await apiJson(request, outsider, 'GET', '/notifications')).toEqual([]);
    expect([403, 404]).toContain((await api(request, outsider, 'GET', `/trips/${trip.id}/sos/active`)).status());
  });
});

test.describe('access control', () => {
  test('11. a removed member loses access immediately', async ({ page, browser, request }) => {
    const host = newUser('remover', 'Remover Host');
    const member = newUser('removed', 'Removed Member');
    const trip = await createTrip(request, host);
    await joinTrip(request, member, trip);

    const memberContext = await browser.newContext();
    const memberPage = await memberContext.newPage();
    await signInAs(memberPage, member);
    await memberPage.goto(`/trips/${trip.id}`);
    await expect(memberPage.getByRole('heading', { name: trip.title })).toBeVisible();

    await signInAs(page, host);
    await page.goto(`/trips/${trip.id}?tab=rsvp`);
    await page.getByRole('button', { name: 'Remove Removed Member from trip' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove member' }).click();
    await expect(page.getByRole('button', { name: 'Remove Removed Member from trip' })).toHaveCount(0);
    // The trip's live-GPS channel moved on, so an open subscription receives nothing new.
    expect((await apiJson(request, host, 'GET', `/trips/${trip.id}`)).realtime_epoch).toBe(2);

    await memberPage.reload();
    await expect(memberPage.getByRole('heading', { name: 'This trip isn’t available to you' })).toBeVisible();
    for (const path of ['', '/members', '/collaboration/chat', '/files', '/convoy/locations', '/sos/active']) {
      expect([403, 404]).toContain((await api(request, member, 'GET', `/trips/${trip.id}${path}`)).status());
    }
    await memberContext.close();
  });

  test('12. outsiders cannot open another group’s trip', async ({ page, request }) => {
    const host = newUser('private-host');
    const outsider = newUser('nosy');
    const trip = await createTrip(request, host, { title: 'Private family trip' });
    await signInAs(page, outsider);
    await page.goto(`/trips/${trip.id}`);
    await expect(page.getByRole('heading', { name: 'This trip isn’t available to you' })).toBeVisible();
    await expect(page.getByText('Private family trip')).toHaveCount(0);
    await expect(page.getByText(trip.trip_code)).toHaveCount(0);
  });
});

test.describe('resilience', () => {
  test('13. offline: saved trips stay readable, and the app recovers on reconnect', async ({ page, context, request }) => {
    const host = newUser('offline', 'Offline Host');
    const trip = await createTrip(request, host, { title: 'Spiti valley loop', destination: 'Spiti, Himachal' });
    await signInAs(page, host);
    await page.goto('/trips');
    await expect(page.getByRole('heading', { name: 'Spiti valley loop' })).toBeVisible();
    await page.goto(`/trips/${trip.id}`);
    await expect(page.getByRole('heading', { name: 'Spiti valley loop' })).toBeVisible();

    await page.getByRole('link', { name: 'All trips' }).click();
    await expect(page.getByRole('heading', { name: 'Spiti valley loop' })).toBeVisible();

    // The network drops while the app is open.
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page.getByRole('status').filter({ hasText: /offline|connection lost/i }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /new trip/i }).filter({ hasText: 'New trip' })).toHaveCount(1); // navbar only
    // Opening the trip still works from the saved copy, read-only.
    await page.getByRole('link', { name: 'Open Spiti valley loop' }).click();
    await expect(page.getByRole('heading', { name: 'Spiti valley loop' })).toBeVisible();
    await expect(page.getByText(/read-only/i).first()).toBeVisible();

    // Back online: a refresh loads live data again and write actions return.
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Spiti valley loop' })).toBeVisible();
    await expect(page.getByText(/read-only/i)).toHaveCount(0);
  });

  test('unknown pages show a friendly way back', async ({ page }) => {
    const user = newUser('lost');
    await signInAs(page, user);
    await page.goto('/this/does/not/exist');
    await expect(page.getByRole('heading', { name: /doesn’t lead anywhere/ })).toBeVisible();
    await page.getByRole('link', { name: 'Back to your dashboard' }).click();
    await expect(page).toHaveURL(/\/home$/);
  });
});

test('Smart Stops searches a chosen location without GPS or a meeting point', async ({ page, request }) => {
  const host = newUser('smart-stops');
  const trip = await createTrip(request, host);
  await signInAs(page, host);
  await page.route('**/smart-stops', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ latitude: 22.309, longitude: 73.181, category: 'fuel' });
    await route.fulfill({ json: {
      source: 'overpass', radius_m: 2000,
      stops: [{ id: 'node/1', category: 'fuel', name: 'Sample fuel station',
        latitude: 22.310, longitude: 73.181, distance_m: 111 }],
    } });
  });
  await page.goto(`/trips/${trip.id}?tab=overview`);
  const find = page.getByRole('button', { name: 'Find nearby stops' });
  await expect(find).toBeDisabled();
  await page.getByRole('button', { name: 'Choose search location' }).click();
  const dialog = page.getByRole('dialog', { name: 'Choose a Smart Stops search location' });
  const search = dialog.getByRole('combobox', { name: 'Search for a place' });
  await search.fill('22.309, 73.181');
  await search.press('Enter');
  await dialog.getByRole('button', { name: 'Use search location' }).click();
  await find.click();
  await expect(page.getByText('Sample fuel station', { exact: true })).toBeVisible();
  const unchanged = await apiJson(request, host, 'GET', `/trips/${trip.id}`);
  expect(unchanged.meeting_point_lat).toBeNull();
});

for (const delayResults of [false, true]) {
  test(`Smart Stops hides ${delayResults ? 'in-flight' : 'visible'} results after the meeting point changes`, async ({ page, request }) => {
    const host = newUser('smart-origin');
    const trip = await createTrip(request, host);
    await apiJson(request, host, 'PATCH', `/trips/${trip.id}/meeting-point`, {
      meeting_point_name: 'Original meeting point', meeting_point_lat: 23.2156, meeting_point_lng: 72.6369,
    });
    await signInAs(page, host);

    let releaseLookup;
    const heldLookup = new Promise((resolve) => { releaseLookup = resolve; });
    await page.route('**/smart-stops', async (route) => {
      expect(route.request().postDataJSON()).toMatchObject({ latitude: 23.2156, longitude: 72.6369 });
      if (delayResults) await heldLookup;
      await route.fulfill({ json: {
        source: 'overpass', radius_m: 2000,
        stops: [{ id: 'node/1', category: 'fuel', name: 'Fuel near the original point',
          latitude: 23.2166, longitude: 72.6369, distance_m: 111 }],
      } });
    });

    try {
      await page.goto(`/trips/${trip.id}?tab=overview`);
      const find = page.getByRole('button', { name: 'Find nearby stops' });
      const result = page.getByText('Fuel near the original point', { exact: true });
      await find.click();
      if (delayResults) {
        await expect(page.getByRole('button', { name: 'Searching…' })).toBeVisible();
      } else {
        await expect(result).toBeVisible();
      }

      await page.locator('.location-field').getByRole('button', { name: 'Change' }).click();
      const dialog = page.getByRole('dialog', { name: 'Set the meeting point' });
      const search = dialog.getByRole('combobox', { name: 'Search for a place' });
      await search.fill('22.30, 73.18');
      await search.press('Enter');
      await dialog.getByRole('button', { name: 'Save meeting point' }).click();
      await expect(page.locator('.location-field')).toContainText('22.30000');
      await expect(find).toBeEnabled();

      if (delayResults) {
        const finished = page.waitForResponse((response) => response.url().endsWith('/smart-stops'));
        releaseLookup();
        expect(await (await finished).finished()).toBeNull();
      }
      await expect(result).toHaveCount(0);
      await expect(page.getByText(/Search near the meeting point by category/)).toBeVisible();
    } finally {
      releaseLookup();
    }
  });
}
