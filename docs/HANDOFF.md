# Sannidhi — handoff

Snapshot: 2026-12-22. Production readiness (PR #38), demo mode (PR #39), round 2 (PRs #42 to #44) and production hardening are done.

## State of the work

| Phase | Result |
| --- | --- |
| 1 — production cutover | Merged as PR #35. Demo seed and persona login removed; gated fixtures; operator bootstrap commands; venue and timetable admin. |
| 2 — adversarial hardening | Merged as PR #36. 40 fixes from audits and multi-role break testing. |
| 3 round 1 | Merged as PR #37. |
| Demo mode | `/demo`, client-only (PR #39). See README "Demo mode". It covers one core loop per role, not every screen. |
| 3 round 2 | PR #42: department scope, Convex function tests. PR #43: past sessions, user search, passkey revocation, dashboard numbers, export totals. PR #44: short QR token. |
| Hardening | Patched dependencies; offline records sync after auto-close; background jobs stay inside Convex transaction limits. |

## Decisions

- A department authority sees analytics, reports and alerts only for the departments an admin assigns to them, and nothing until then.
- The sidebar stays dark green in light mode.
- Offline records may sync for 7 days after the class window ends, also after the session closed itself. When faculty close or restart a session by hand, that ends at once; the app stops them while the device still holds unsynced records. The server does not check the capture time, because it comes from the device clock; the app stops new marks when it sees that the session is closed.
- An admin cannot send a new sign-in link to an active account, because that link would hand over the account. A person who loses their only passkey and has no password is therefore locked out; only an admin account can be recovered, by the operator (README, "Production setup").

## Known gaps

- **Analytics size limit.** Analytics and report queries read raw history in one Convex transaction, which allows 32,000 document reads. By calculation, the student trajectory table fails at about 55 students with a full term (6 courses, 48 classes each), and the monthly report and the anomaly panel at a few hundred students. They need stored totals per student and section. The daily alert scan is paged and does not have this limit.
- **Late records and absence streaks.** Alerts and the trajectory table order an attendance record by the time the server received it, not by its class. An offline record or a correction that arrives after later absences counts as the newest one, so it can hide a streak until the next absence.
- A session that faculty pause and never close stays paused, so it never counts absences and is not listed under past sessions.
- The attendance hash chain covers who, which session, state and order. It does not cover the capture time, the note or the decision evidence, so a change to those by someone with database access is not detected. Adding them needs a versioned hash input.
- No error monitoring or uptime alert is connected. Failures show only in the Vercel and Convex logs.
- Revoking a device does not block passkey sign-in. For a lost phone, revoke the device on the Devices page and the passkey on the Users page.
- A removed user still appears by id in old ledger events. The ledger falls back to the stored email.

## Deploy checklist (production)

1. Convex env: `SANNIDHI_OPERATOR_EMAILS` lists the people who review onboarding requests (set). Each one also needs an active admin account with that email. Never set `SANNIDHI_TEST_FIXTURES` in production.
2. A merge to `main` deploys Convex and the Next app together: Vercel production has `CONVEX_DEPLOY_KEY` (Convex key name `vercel-production`), and `scripts/build.mjs` runs `convex deploy`. Previews have no key and build only the Next app. Convex does not roll back if the Vercel publish then fails, so keep backend changes compatible with the previous frontend.
3. Exemption requests filed before PR #37 have no session and show only in admin review. One in SIT is still open; an admin must decide it.
4. Vercel's `NEXT_PUBLIC_APP_URL` must be the same origin as the Convex one (`https://sannidhi-six.vercel.app`). Invite links use the Vercel value and passkeys accept only the Convex one.
5. SIT has no departments yet. Before a department authority can see data, an admin creates departments, links courses to them through the roster import, and assigns them on the Users page.
6. Production setup is in the README, "Production setup".

## Local environment notes

- Convex functions are unit-tested in memory with `convex-test` (`tests/convex/`). Its version is pinned because it follows the Convex version closely; update both together.
- On Windows, `convex run` crashes on exit (libuv assertion) after the function has run. Specs that shell out to it fail locally, so rely on CI for the full e2e suite.
- `.env.local` points at a cloud dev deployment. `bun run fixtures` and Playwright wipe the deployment they run against; use a throwaway local backend for e2e.
- Worktrees need a real `bun install --frozen-lockfile`. A `node_modules` symlink breaks Turbopack.
- Never commit `.next-types/`, `.env.local` or `node_modules`.
