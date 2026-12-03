---
title: "Submission Index"
subtitle: "ConvoySync · IT314 Software Engineering · Group 8"
docid: "G8-IDX-001"
version: "1.0"
authors: "Group 8"
---

# Submission Index

**Project:** ConvoySync, Smart Group Trip Coordination Platform
**Course:** IT314 Software Engineering, Autumn 2026-27 · **Group:** 8 · **Group Leader:** Kanika Pal · **Instructor:** Prof. Saurabh Tiwari

All documents describe the final `main` on 3 December 2026 (commit `59689be`). The first release was `develop` after pull request #91, released to `main` in #93. The final release #97 added the member-removal fix (#96, see `11` §4.8 and `13` PM-10), Smart Stops fixes (#87), more tests (#98, #99, #101) and destination photos (#100); Kanika's phone-layout pass #102 followed. All test results, coverage, mutation scores and screenshots were measured again on the final `main`. Each document is provided as a PDF (for reading) and as Markdown (its source).

**Links**

| What | Link |
|---|---|
| Source code (GitHub) | [github.com/kpal2207/Smart-Group-Trip-Coordination-Platform](https://github.com/kpal2207/Smart-Group-Trip-Coordination-Platform) |
| Release pull requests | [#93](https://github.com/kpal2207/Smart-Group-Trip-Coordination-Platform/pull/93) and the final release [#97](https://github.com/kpal2207/Smart-Group-Trip-Coordination-Platform/pull/97) (`develop` → `main`), then the phone-layout pass [#102](https://github.com/kpal2207/Smart-Group-Trip-Coordination-Platform/pull/102) |
| Final commit on `main` (all measurements) | [`59689be`](https://github.com/kpal2207/Smart-Group-Trip-Coordination-Platform/commit/59689be) |
| Live app | [smart-group-trip-coordination-platf.vercel.app](https://smart-group-trip-coordination-platf.vercel.app) |

## 1. Documents

| # | Document | What it contains | Pages |
|---|---|---|---|
| 01 | Software Requirements Specification | Scope, users, functional (FR-1 to FR-62), non-functional (NFR-1 to NFR-18), domain and business requirements, use case diagram and descriptions, traceability | 16 |
| 02 | User Stories and Product Backlog | 54 user stories with acceptance criteria, owners and story points (210 in total) | 7 |
| 03 | Sprint Details | For each of the 5 sprints: backlog, sequence diagram, class diagram, review and retrospective | 13 |
| 04 | System Design | Architecture, deployment, subsystems, real-time design, security architecture, data flows | 7 |
| 05 | Object Design | Class diagrams, design patterns, interface contracts, all 98 API endpoints | 9 |
| 06 | Database Design | ER diagrams, relational schema (26 tables), integrity rules, normalisation, row-level security, 29 migrations | 12 |
| 07 | Design Document | Domain class diagrams; activity, state and sequence diagrams | 17 |
| 08 | Unit Testing | White-box tests, 1,231 unit, API and component tests, code coverage by module and owner | 9 |
| 09 | System and Acceptance Testing | Black-box test design (equivalence classes, boundary values), 55 API cases, 43 browser tests (42 passed, 1 skipped by design) | 7 |
| 10 | GUI Testing | Layout and accessibility checks on desktop and phone, screenshots in both themes | 10 |
| 11 | Mutation Testing | Raw and adjusted mutation scores for six critical modules at the release and on the final `main` (after the follow-up tests), survivor analysis, equivalent mutants, a defect found | 10 |
| 12 | Non-Functional Testing | Performance and load, page load, security, privacy, reliability, offline behaviour | 7 |
| 13 | Requirements Not Implemented | Out-of-scope and deferred features, partially met targets, platform limits | 4 |
| 14 | UI/UX Design | Design goals, information architecture, wireframes, design system, delivered screens | 12 |
| 15 | Presentation | Final slides (PowerPoint and PDF) | 10 slides |
| — | Contribution Document (`Group8_Contribution`) | Team, roles and each member's contribution | 5 |

## 2. Other material in this folder

| Folder | Contents |
|---|---|
| `testing-artifacts/` | Test scripts (`blackbox_system_test.py`, `nfr_load_test.py`, `page_load_test.mjs`) and raw results: coverage reports, black-box results, Playwright results, load and page-load measurements |
| `testing-artifacts/mutation/` | Mutation testing: run scripts (`run_mutation.sh`, `pytest_strict.sh`), every surviving mutant with its classification, re-run results and the raw mutmut databases of the baseline; `final/` holds the script, survivors and databases of the run on the final `main` |
| `assets/screens/` | 80 screenshots of the final build (20 screens, light and dark, desktop and phone) |

## 3. Source code

The source code is the project repository (`main` branch at the final commit `59689be`):

| Folder | Contents |
|---|---|
| `backend/` | FastAPI application (`app/`), Alembic migrations, PyTest suite (`tests/`), scripts |
| `frontend/` | React and Vite application (`src/`), unit tests, Playwright tests (`e2e/`), PWA files |
| `.github/workflows/` | Continuous integration |
| `docker-compose*.yml`, `scripts/` | Development containers, backup and restore tooling |

## 4. How to run the tests

```
cd backend
pip install -r requirements.txt pytest pytest-cov
python -m pytest tests/ --cov=app --cov-branch

cd ../frontend
npm ci
npm test                 # unit tests
npx vitest run           # component tests
npx playwright install chromium
npx playwright test      # browser tests on a throwaway database
```

No test uses the production database. Environment files (`.env`) are not part of the submission; templates are provided as `*.example`.

## 5. Package structure (`8.zip`)

```
8/
  docs/            this folder: 00-15 PDFs and Markdown, Group8_Contribution, assets/
  testing-artifacts/  scripts and raw results
  slides/          15_Presentation.pptx and .pdf
  source/          repository at the final commit (git archive of main)
```
