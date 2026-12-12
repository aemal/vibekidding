# VibeKidding restart audit, 12 December 2026

## Current verified state

- Checkout: `codex/v2-self-hosted-platform`, starting at `7dce589`.
- PR 29 remains open and mergeable. Its latest October correctness run passed; another run failed at the template browser workflow. Both dependency-audit jobs failed. No merge or deployment occurred in this audit.
- In-app browser: `https://vibekidding.vercel.app/demo` is explicitly a template-only playground with browser-local projects, no generated-app publication and no AI generation calls. It is the older single-page demo.
- In-app browser: `https://vibekidding.vercel.app/studio` returns 404. The public Vercel deployment does not expose the new studio.
- At initial audit, local Compose services and managed app containers were absent. Durable volumes `vibekidding-projects` and both existing per-app data volumes remain. Their contents and restorability were not tested this run.
- Restored dependencies using Node 22.23.3 and `npm ci`; lockfile unchanged.
- Fresh `npm run test:v2`: 25 V2 tests and 7 controller tests passed. Controller tests use an adapter, not actual Docker builds.
- Fresh `npm run typecheck`: passed.
- Fresh `npm run test:studio`: all 321 legacy studio/demo tests passed.
- In-app browser public template flow created Ocean Memory Match successfully; this adds only a browser-local test project and makes no AI calls.
- Install audit reports 13 vulnerabilities: 8 moderate, 4 high, 1 critical. No automatic dependency changes were applied.
- Mail sender, Resend key and invitation list are absent from the checked local env files. No secret values were printed and no email was sent.
- No fresh paid generation, live Anthropic call, microphone conversation or multi-device acceptance was attempted.

## What the existing V2 code provides

The React/HeroUI studio, SoloFlight theme, account sessions, encrypted family BYOK settings, model picker, multi-file source generation/revision, source editor, build logs, versions, preview, source ZIP, sharing and per-app environment settings are implemented. The Docker controller builds npm projects and retains per-app SQLite/uploads volumes. October acceptance records cover a real generated counter app and a separate multiplayer sample. Those records remain historical acceptance, not current provider or deployment certification.

## Finish order

1. **Restore and deploy the actual V2 runtime (Task 60).** Rebuild the local stack against preserved volumes, verify Family Counter and then deploy the Compose stack to an agreed persistent Docker host. Configure studio and per-app runtime URLs and DNS/TLS there. Vercel can continue serving marketing or the template demo, but the current Docker controller/dynamic app containers/durable SQLite architecture needs a Docker host. No host purchase has been made.
2. **Finish invite-only email access (Task 52).** Configure an authorized sender, Resend API key and invitation list; verify OTP delivery, expiry and a second-device login to the same projects. Current code uses Resend; Gmail/Workspace SMTP is not implemented.
3. **Verify Samantha on V2 (Task 61).** Real spoken conversation, stop/reconnect, reviewed idea insertion and mobile behavior. Signed-session issuance alone is insufficient. Verify both configured generation providers and available models with bounded real requests.
4. **Build the V2 administration/parent surface (Task 62).** Existing `/admin` and `/parents` rely on the older Supabase account system, while V2 uses SQLite accounts. They are not yet one control plane. Phone insights, alerts and remote lock remain planned features in the landing copy.
5. **Run final hands-on acceptance on the deployed host.** Create an app, install dependencies, build, play, revise, preserve database/uploads, export ZIP, share and test multiplayer from two devices. Exercise failure/rollback and restore a backup on a disposable installation.
6. **Complete public-release acceptance.** Resolve dependency/CI failures and decide which legacy Supabase tasks are retained, superseded or deferred. Preserve unfinished safety work in the backlog rather than calling it completed.

## Task Master interpretation

Before this audit, 49 of 58 top-level tasks were marked done. This mixes historical demo work, legacy Supabase safeguards and the newer Docker platform. It is not a measured percentage of a finished deployed product. Tasks 59 through 62 explicitly track the restart audit, runtime hosting, V2 voice acceptance and V2 administration. Existing unfinished tasks have not been relabeled as done.

The next implementation step is Task 60, beginning with a local Docker rebuild and preserved-data smoke test. Public hosting remains unselected/unconfigured in this checkout.

## Local recovery during this audit

The full production Docker build passed and studio, gateway and controller reached healthy status on port 3230. The in-app browser successfully used Open local studio, recovered the existing docker-qa account and opened Family Counter with its prior conversation. The old application container was absent, so a rebuild from saved source was initiated through Deploy. Final runtime/data verification is recorded below. Task 60 remains in progress because public hosting is not deployed.

The saved-source rebuild completed successfully through the studio Deploy button. In-app browser Preview shows the original counter value **2** and note **Browser verified: family picnic on Saturday.** after recreation. No new AI request was needed. Local studio link: `http://localhost:3230/studio`. This verifies recovery of the existing app and its database, not new generation or public hosting. Screenshot: `/tmp/vibekidding-v2-resumed-2026-12-12.png`.

## Implementation follow-through

The deployment choice was reconfirmed as the existing single Docker VM. A briefly evaluated Vercel Sandbox dependency was removed; no Sandbox runtime was created. Resend is the recommended email default, with optional Gmail/Workspace SMTP. The user restored verification to active scope.

Implemented and locally verified:

- V2 `/control-panel` with Overview, Accounts, Projects and Setup tabs, configured operator access or the sole explicit loopback tester.
- Persistent account pause/resume of new activity. A second studio tab shows paused state, disables building, and regains access after resume. Published apps and already-running requests are explicitly outside this pause's scope.
- `/account-email` can verify an address on the existing account; account ID/projects/passwords/sessions are preserved. Login and linking OTP challenges are purpose/account isolated, with unique email ownership and rechecked public invitations.
- Resend sender retained, optional bounded Gmail/Workspace SMTP added, and setup diagnostics report configuration without secret values. Browser shows the real missing-sender state and disables sending rather than substituting a code.
- Read-only Docker/Compose/config/disk preflight, strict script flags and a VM deployment checklist; six tests pass.
- Compatible dependency updates, including Next 16.5.1 and a Prisma Effect 3.22.1 override: full npm audit reports zero vulnerabilities. Prisma generation and production builds passed.
- Final 42 V2 plus 7 controller tests, 321 legacy studio/demo tests, zero-warning repository lint, TypeScript and production Docker build passed.
- Real Docker smoke passed npm install/build/start, SQLite across revisions, WebSocket proxying, failed-build retention and captured dependency locks.
- In-app browser desktop and 390 CSS-pixel layouts checked for the control panel and account email, with no horizontal document overflow. A primary-tab hover contrast defect found visually was corrected and rebuilt.

A fresh full-app request through the real studio returned OpenAI HTTP401 from the saved family key. The prompt was preserved and the failure displayed. No generated output was fabricated. A replacement family key, VM SSH destination/domain, and authorized sender/domain remain user inputs before those live acceptance steps can be completed. Spoken voice, phone push alerts and automatic suspicious-activity detection are not verified/implemented completion claims.

Task Master now records completed implementation subtasks separately from real email delivery and actual VM deployment; task 62.1 is done after the pause/resume browser check. The parent tasks remain open where live or future behavior remains.

A consistent private backup was then created. Restoring its account/project and both app archives into disposable Docker volumes passed SQLite integrity checks; the live volumes were not replaced. All Compose services resumed healthy, and the final control-panel Setup view was rechecked after restart. The currently paused account was restored to active before finishing. Backup artifacts contain private account/provider data and are intentionally not committed or shared.
