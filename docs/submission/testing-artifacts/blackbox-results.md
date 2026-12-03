| ID | Req. | Technique | Input | Expected | Actual | Result |
|---|---|---|---|---|---|---|
| ST-1 | FR-8 | EP valid | title 'Goa', end after start | 201 | 201 | Pass |
| ST-2 | FR-8 | BVA min-1 | title '' (empty) | 422 | 422 | Pass |
| ST-3 | FR-8 | BVA max | title 200 characters | 201 | 201 | Pass |
| ST-4 | FR-8 | BVA max+1 | title 201 characters | 422 | 422 | Pass |
| ST-5 | FR-8 | BVA | end date = start date (1-day trip) | 201 | 201 | Pass |
| ST-6 | FR-8 | BVA | end date = start date − 1 | 422 | 422 | Pass |
| ST-7 | FR-10 | EP valid | correct join code | 200 or 201 | 200 | Pass |
| ST-8 | FR-10 | EP invalid | unknown code 'ZZZZZZZZ' | 404 | 404 | Pass |
| ST-9 | FR-12 | EP invalid | outsider opens the trip | 404 | 404 | Pass |
| ST-10 | NFR-5 | EP invalid | no token | 401 | 401 | Pass |
| ST-11 | NFR-5 | EP invalid | token with altered signature | 401 | 401 | Pass |
| ST-12 | BR-3 | EP invalid | member tries to end the trip | 403 | 403 | Pass |
| ST-13 | FR-10 | BVA max+1 | 6th join attempt within 60 s | 429 | 429 | Pass |
| ST-14 | FR-28 | BVA min | amount 0.01 | 201 | 201 | Pass |
| ST-15 | FR-28 | BVA min-1 | amount 0.00 | 422 | 422 | Pass |
| ST-16 | FR-28 | EP invalid | amount −5 | 422 | 422 | Pass |
| ST-17 | FR-28 | EP invalid | currency 'RS' (2 letters) | 422 | 422 | Pass |
| ST-18 | FR-29 | EP invalid | currency USD after the ledger is INR | 400 or 409 or 422 | 409 | Pass |
| ST-19 | FR-28 | BVA | percentages 50 + 50 = 100 | 201 | 201 | Pass |
| ST-20 | FR-28 | BVA max-1 | percentages 50 + 49.99 = 99.99 | 400 or 422 | 422 | Pass |
| ST-21 | FR-28 | EP valid | custom 60 + 40 = 100 | 201 | 201 | Pass |
| ST-22 | FR-28 | BVA | custom 60 + 40.01 ≠ 100 | 400 or 422 | 422 | Pass |
| ST-23 | DR-1 | BVA max | latitude 90 | 201 | 201 | Pass |
| ST-24 | DR-1 | BVA max+ | latitude 90.0001 | 422 | 422 | Pass |
| ST-25 | DR-1 | BVA min | longitude −180 | 201 | 201 | Pass |
| ST-26 | DR-1 | BVA min− | longitude −180.1 | 422 | 422 | Pass |
| ST-27 | DR-1 | BVA min− | speed −0.1 km/h | 422 | 422 | Pass |
| ST-28 | DR-1 | BVA max | heading 360 | 201 | 201 | Pass |
| ST-29 | DR-1 | BVA max+ | heading 360.5 | 422 | 422 | Pass |
| ST-30 | NFR-6 | EP invalid | outsider reads convoy locations | 403 or 404 | 403 | Pass |
| ST-31 | FR-35 | BVA min | chat message 1 character | 201 | 201 | Pass |
| ST-32 | FR-35 | BVA max | chat message 1000 characters | 201 | 201 | Pass |
| ST-33 | FR-35 | BVA max+1 | chat message 1001 characters | 422 | 422 | Pass |
| ST-34 | FR-35 | EP invalid | chat message of spaces only | 422 | 422 | Pass |
| ST-35 | FR-37 | BVA min-1 | poll with 1 option | 422 | 422 | Pass |
| ST-36 | FR-37 | BVA min | poll with 2 options | 201 | 201 | Pass |
| ST-37 | FR-37 | BVA max | poll with 8 options | 201 | 201 | Pass |
| ST-38 | FR-37 | BVA max+1 | poll with 9 options | 422 | 422 | Pass |
| ST-39 | BR-3 | EP invalid | member creates a poll | 403 | 403 | Pass |
| ST-40 | FR-39 | EP valid | ticket.pdf with PDF content | 201 | 201 | Pass |
| ST-41 | FR-39 | BVA max | PDF of exactly 5 MiB | 201 | 201 | Pass |
| ST-42 | FR-39 | BVA max+1 | PDF of 5 MiB + 1 byte | 413 | 413 | Pass |
| ST-43 | FR-39 | EP invalid | setup.exe | 422 | 422 | Pass |
| ST-44 | FR-39 | EP invalid | photo.png containing HTML | 422 | 422 | Pass |
| ST-45 | FR-49 | EP invalid | outsider sends SOS | 403 or 404 | 403 | Pass |
| ST-46 | FR-49 | EP valid | member sends SOS | 201 | 201 | Pass |
| ST-47 | FR-50 | EP invalid | member acknowledges (not host) | 403 | 403 | Pass |
| ST-48 | FR-50 | EP valid | host resolves | 200 | 200 | Pass |
| ST-49 | FR-50 | State | host resolves the same alert again | 409 | 409 | Pass |
| ST-50 | FR-52 | BVA max | 5th SOS within 10 minutes | 201 | 201 | Pass |
| ST-51 | FR-52 | BVA max+1 | 6th SOS within 10 minutes | 429 | 429 | Pass |
| ST-52 | FR-16 | EP valid | host ends the trip | 200 | 200 | Pass |
| ST-53 | BR-4 | State | expense on ended trip | 409 | 409 | Pass |
| ST-54 | FR-46 | State | GPS ping on ended trip | 409 | 409 | Pass |
| ST-55 | BR-4 | State | settlement on ended trip still allowed | 201 | 201 | Pass |

55 of 55 passed
