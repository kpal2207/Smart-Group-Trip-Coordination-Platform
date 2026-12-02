# Sprint 5 - PWA Acceptance Evidence

**Contributor:** Bhavin  
**Application:** ConvoySync  
**Environment:** Windows desktop, Microsoft Edge  
**Test URL:** https://smart-group-trip-coordination-platf.vercel.app/  
**Test date:** 2 December 2026

## 1. Installed PWA

The production application was installed as a Progressive Web App and opened in its installed application window.

A Service Worker (`sw.js`) was registered and shown as activated and running.

**Result:** Installed PWA confirmed.

## 2. Installed-PWA Upgrade

The Service Worker Update action was checked. No newer installing or waiting Service Worker was observed, and no visible application upgrade was confirmed.

**Result: NOT VERIFIED**

A newer deployment/version is required to complete this test.

## 3. Offline Restart - Account A

A dummy test trip was created while signed in to Account A:

- Trip title: Sprint5 Privacy Test
- Destination: Test Destination
- Dates: 3 December 2026 to 4 December 2026
- Description: Dummy trip for Sprint 5 offline and account privacy testing.

After disconnecting Wi-Fi, closing the installed PWA, and reopening it, the saved trip appeared in My Trips with an offline saved-copy/read-only message.

**Result: PASS**

## 4. Account Switch / Account B Isolation

After switching to Account B:

- My Trips showed no trips online.
- With Wi-Fi disabled and the installed PWA restarted, My Trips showed no trips in the saved offline copy.
- Account A's `Sprint5 Privacy Test` trip was not displayed to Account B.

**Result: OBSERVED PASS**

This is evidence of separation in the tested screens and sessions. It is not a complete security audit of every API or storage path.

## 5. Browser Storage Inspection

The browser showed the `convoysync-static-v2` Cache Storage entry containing static application assets.

IndexedDB showed a `convoysync-private-trip-cache` database with a `snapshots` object store. The inspected entry was keyed as:

`user:13:list:__my_trips__`

This records the inspected browser state; it does not by itself prove that every other account's cached data was absent.

## 6. Automated Tests

Automated tests and CI were not run as part of this manual evidence collection.

**Result: NOT RUN**

## 7. Evidence Screenshots

Add the actual screenshots captured during testing to this folder. Suggested filenames:

- PWA-01-installed-app.png
- PWA-UPDATE-CHECK.png
- PWA-02-account-A-online.png
- PWA-02-account-A-offline.png
- PRIV-01-account-b-online.png
- PRIV-02-account-b-offline.png
- PRIV-03-cache-storage.png
- PRIV-03-indexeddb-account-b.png

Only include screenshots that were actually captured. Do not create placeholder evidence.

## 8. Overall Status

Manual offline restart and account-isolation checks produced the expected results in the tested sessions.

Installed-PWA upgrade remains unverified. Automated tests and CI remain unrun. These items should not be marked complete until separately tested.
