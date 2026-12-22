# Sannidhi — handoff

Snapshot: 2026-12-22. `main` at `21b1459`: production readiness (PR #38) and demo mode (PR #39) merged.

## State of the work

| Phase | Result |
| --- | --- |
| 1 — production cutover | Merged as PR #35. Demo seed and persona login removed; gated fixtures; operator bootstrap commands; venue and timetable admin. |
| 2 — adversarial hardening | Merged as PR #36. 40 fixes from audits and multi-role break testing. |
| 3 round 1 | Merged as PR #37. |
| Demo mode | `/demo`, client-only (PR #39). See README "Demo mode". It covers one core loop per role, not every screen. |
| 3 round 2 | Not on origin. The `p3r2-*` branches and their worktrees are not on GitHub or in this clone. Redo from the list below unless they turn up. |

## Round 2 — still to do

1. **Dashboards:** student at-a-glance numbers, admin stats row, auditor chain status.
2. **Faculty past sessions:** a Past sessions page, linked from today's page, that opens the closed-session roster.
3. **Admin at scale:** user search, filter and paging; per-student report totals in the CSV and PDF exports; honest device confirmation.

## Open product decisions

- Department authorities see institution-wide analytics. Decide whether to scope them to their departments.
- Sidebar in light mode keeps the dark-green sidebar, deliberately. Decide whether to move it onto the `--sidebar` tokens.

## Known gaps

- The QR token is about 380 characters, which makes a dense code.
- No Convex test harness, so Convex functions such as `users.removeInvitedUser` and `ledger.listAttendanceRecords` have no unit tests. E2E covers the main flows.
- No UI revokes a single passkey. The admin-only API `passkeysInternal.revokeCredential` revokes one credential and its sessions. Revoking a device does not block passkey sign-in. Suspending the user does, but reactivating them makes an unrevoked credential usable again, so revoke the credential first.
- A removed user still appears by id in old ledger events. The ledger falls back to the stored email.

## Deploy checklist (production)

1. Convex env: `SANNIDHI_OPERATOR_EMAILS` lists the people who review onboarding requests (set). Each one also needs an active admin account with that email. Never set `SANNIDHI_TEST_FIXTURES` in production.
2. A merge to `main` deploys Convex and the Next app together: Vercel production has `CONVEX_DEPLOY_KEY` (Convex key name `vercel-production`), and `scripts/build.mjs` runs `convex deploy`. Previews have no key and build only the Next app. Convex does not roll back if the Vercel publish then fails, so keep backend changes compatible with the previous frontend.
3. Exemption requests filed before PR #37 have no session and show only in admin review. Clear any still open (production runs `21b1459`, after PR #37).
4. Vercel's `NEXT_PUBLIC_APP_URL` must be the same origin as the Convex one (`https://sannidhi-six.vercel.app`). Invite links use the Vercel value and passkeys accept only the Convex one.
5. Production holds a dummy institution, `QA-LIVE1`, from a live test on 2026-12-22. Its faculty, student and auditor are suspended, and its admin passkey no longer exists.
6. Production setup is in the README, "Production setup".

## Local environment notes

- On Windows, `convex run` crashes on exit (libuv assertion) after the function has run. Specs that shell out to it fail locally, so rely on CI for the full e2e suite.
- `.env.local` points at a cloud dev deployment. `bun run fixtures` and Playwright wipe the deployment they run against; use a throwaway local backend for e2e.
- Worktrees need a real `bun install --frozen-lockfile`. A `node_modules` symlink breaks Turbopack.
- Never commit `.next-types/`, `.env.local` or `node_modules`.
