# Security model

## Desktop app

- **Renderer isolation.** The renderer runs with `contextIsolation` and `sandbox`, and has no Node.js access. It talks to the main process only through a typed `preload` API.
  - The main process validates every IPC argument: table names against an allow-list, records against zod schemas, URLs (`https:` only for external links), and file names (no path traversal).
  - The E2E test checks that bad input is rejected.
- **Content-Security-Policy.** The packaged UI may only load its own files.
  - `script-src 'self' 'wasm-unsafe-eval'` is needed for SQLite and OCR WebAssembly.
  - The desktop renderer has no external `connect-src`.
  - Navigation away from the app and new windows are blocked.
- **Secrets.**
  - The sync session (refresh token) and an optional AI key are encrypted with Electron `safeStorage`, backed by the macOS Keychain, in `secure-store.bin`.
  - If the Keychain is unavailable they are kept only in memory and you sign in again next time. They are never written in plain text.
  - Secrets are never stored in the database or in settings, so they are never in backups or exports. `exportAll()` also strips sync identifiers; this is covered by tests.
- **Permissions.** Every web permission request is denied except notifications.
- **Electron fuses** (set when packaging, checked by `electron-builder`):
  - `RunAsNode` off, `NODE_OPTIONS` off and `--inspect` arguments off, so the app binary can't be used as a general Node.js runtime;
  - cookie encryption on;
  - embedded ASAR integrity validation and load-only-from-ASAR on.

  The macOS ad-hoc signature is applied after the fuses are flipped. The E2E test build turns only the inspect fuse back on, in a separate output folder (`release-e2e`), so Playwright can drive it; that build is never distributed.
- **Updates (Mac)** — the full design is in [docs/RELEASES.md](docs/RELEASES.md):
  - A release has a `latest.json` manifest signed with an Ed25519 key. The private key stays with the owner, as a GitHub Actions secret or offline. The public key is compiled into the app (`electron/release-config.ts`).
  - The app refuses: a missing or invalid signature, a manifest for another tag, a downgrade, files over the size limit, and redirects to hosts other than GitHub.
  - The download is streamed to disk and checked against the signed size and SHA-256.
  - A verified safety backup is made before any download.
  - The file keeps the macOS quarantine attribute (set and confirmed, or the file is deleted). The app only opens the installer: Gatekeeper still checks it, and nothing is bypassed.
  - With no public key or repository configured (as in this source tree), the app reports "not configured" and offers nothing.


## Cloud (optional: the shared Student Hub cloud or your own Supabase project)

- **Built-in config is public only.** `cloud.config.json` holds four fields (mode, project URL, publishable key, web app URL). `scripts/cloud-config.mjs` refuses any other field, `sb_secret_…` keys and `service_role` JWTs at build time (`tests/cloud-config.test.ts`). The repository ships in development mode with no project values.
- **Administrator access.** RLS isolates accounts from each other, but the data is not end-to-end encrypted: the project owner can read it in the Supabase dashboard. The app and OWNER-SETUP.md say this plainly.
- **Fair-use limits** (`20261204000000_quotas.sql`): per-account totals are maintained by `security definer` triggers; students can read but not change their limits or totals. Exceeding a limit rejects only growth; nothing is deleted (`tests/cloud-quota.test.ts`).
- **Passwords** are handled by Supabase Auth (hashed server-side). Reset and confirmation use one-time emailed codes. The app never logs or stores passwords.

- **Row-level security** on every table: `user_id = auth.uid()` for select, insert, update and delete.
  - Storage is limited to the `attachments/<your user id>/` folder.
  - Explicit `GRANT`s go only to `authenticated`; `anon` gets nothing.
  - `tests/cloud-security.test.ts` checks against real PostgreSQL 16 that user B can't read, change, delete or overwrite user A's rows or files, that anonymous access fails, and that revision numbers are assigned by the server.
- **Keys.**
  - The apps only ever hold the **anon/publishable** key, which is designed to be public.
  - `validateConfig()` refuses `service_role` JWTs and `sb_secret_…` keys.
  - The `service_role` key exists only inside the `send-reminders` Edge Function, provided by Supabase as a function secret.
  - `CRON_SECRET` protects the function from public calls.
- **No silent merging.** Uploading local data to an account requires a preview and an explicit confirmation, with a full backup first.
  - A device linked to account A refuses to sync with account B.
  - Switching accounts backs up first and needs a typed confirmation.
- **Conflicts.** Grades, assessments and similar records keep both versions instead of overwriting.
- **Version guard (2.2.1 migration).** Every cloud write path, including `sync_push()` and direct API writes, refuses to overwrite or delete a record written by a newer app schema. The older app is told to update and keeps its change locally.
  - An optional minimum app version (`app_config.min_client_schema`) can block all writes from outdated apps.
  - `storage_allows_upload()` only answers for the signed-in account.
  - `supabase/verify-cloud.sql` checks RLS, grants and these functions read-only.
- **Account deletion** removes your files, rows and login from your project.

## iPhone/web build

- The web build's CSP allows `connect-src` to `https://*.supabase.co`, `wss://*.supabase.co` and the four AI presets (Gemini, Groq, OpenRouter, Mistral), in addition to its own origin.
- AI keys: on the Mac in the Keychain-encrypted store; on iPhone in memory only. No key is bundled (`tests/ai.test.ts` scans the source).
- `VITE_` variables are public by design. Never put a secret there; see `.env.example`.
- Data on the phone is in the browser's IndexedDB for that site. iOS may evict it if the app is unused for a long time, so use sync for anything important.
- The service worker never caches API or authentication traffic (only same-origin `GET` requests).
- **Updates:**
  - A new service worker waits until the student taps "Reload to update", so a page never runs old code against new files.
  - `public/_headers` serves the shell `no-cache` and adds `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, a strict referrer policy, a restrictive `Permissions-Policy`, COOP and HSTS.

## 2.2.2 additions

### Registration and abuse
- **Invitation-only registration, enforced in the database.**
  - A `BEFORE INSERT` trigger on `auth.users` (`private.require_invitation`) refuses sign-ups without a valid code, including sign-ups that call the Auth API directly. Anonymous users are refused too.
  - Codes are 80-bit random, stored as SHA-256 only, expirable, revocable and single-use by default. Redemption is serialised with `FOR UPDATE`.
  - Tested on PostgreSQL 16: a used, revoked, expired or made-up code is refused, and of 8 concurrent sign-ups with one code exactly one succeeds.
  - The management functions (`private.create_invitations`, `list_invitations`, `revoke_invitation`, `set_invitations_required`) are executable only by the database owner. `anon`, `authenticated` and `service_role` have no rights on them.
- **Rate limits** (`private.rate_hit`, a per-account counter per minute):
  - `sync_push` 240/min;
  - Community reads 60/min;
  - Community profile changes 20/min.

  Sign-up and sign-in are limited by Supabase Auth's rate limits (dashboard → Authentication → Rate Limits), which the database can't see.
- **Row caps** per account: 20 devices, 1,000 push reminders (trigger `private.cap_rows`).

### Data integrity
- **Build guard.** Each pushed change carries `client_build`. An UPDATE from a lower build than the stored one is refused (`UPDATE_REQUIRED`) even when the schema is the same, so an outdated app can't overwrite newer records. `app_config.min_client_build` can block all writes from outdated apps.
- **No hard deletes through the API.** DELETE on `sync_records` is revoked from `authenticated`, and its policy is dropped. Deletions are tombstones (`deleted = true`), so they sync to every device.
- **Storage quota at upload time.** The storage INSERT and UPDATE policies call `public.storage_allows_object(name, size)`. It checks the 20 MB per-file limit and the account's total, counting a replaced file once. It takes a per-account advisory transaction lock, so concurrent uploads can't overshoot the quota. The bucket's own limit is 20 MB. `storage_allows_upload` stays for 2.2.1 apps.
- **`search_path = ''`** on every `SECURITY DEFINER` function. Every object is schema-qualified.

### Community
- `public.community_profiles` has **RLS forced and no grants or policies**. It is unreadable and unwritable through the API. The `private` statistics tables are not exposed.
- Students reach the Community only through three `SECURITY DEFINER` functions (`community_directory`, `community_leaderboard`, `community_update_profile`). They require a signed-in, email-confirmed account, act only on `auth.uid()`, validate every field, and return only usernames, companion forms and auras, and the statistics described in `docs/PRIVACY.md`. They never return email, grades or record contents.
- Hours are computed on the server from synced sessions:
  - overlaps are merged;
  - a single interval is capped at 16 h;
  - the boards count at most 10 h a day;
  - clients can't submit a score.

### Desktop (Electron)
- Permission **checks** are refused like permission requests (except notifications).
- `<webview>` and new windows are refused for every web contents (`web-contents-created`).
- PDF export renders in its own in-memory session (`myp-pdf-export`) with JavaScript off, network blocked and navigation blocked (E2E: a note's remote image is not fetched).
- `GrantFileProtocolExtraPrivileges` stays on, because the UI loads from `file://` inside the ASAR. Navigation is pinned to the app's own `index.html`.
- **Keychain.**
  - Only the asynchronous `safeStorage` API is used.
  - When encryption fails or is refused, the session is kept in memory only and the app says so.
  - An undecryptable credential file is kept, never overwritten.
  - A sign-out is recorded, so a restart never restores the old session.

### Releases
- The packaged app ships no `app-update.yml` (`build.publish = null`). The only update channel is the Ed25519-signed `latest.json`, and the public key is unchanged.
- `scripts/check-release.mjs` gates each release. It requires the production config and the update key to be built in. On macOS it also checks the binary architecture per folder and the ad-hoc signature.

### Supabase Security Advisor: warnings that will remain, and why

These were checked against the migrations, not in a live dashboard. Your Advisor may word them differently.

- **"Function is executable by authenticated users / security definer function exposed"** for:
  - `sync_push`, `sync_counts`, `sync_requirements`;
  - `account_usage`, `delete_my_account`;
  - `storage_allows_object`, `storage_allows_upload`;
  - `community_directory`, `community_leaderboard`, `community_update_profile`.

  These are the app's API, and removing the grants would break sync, quotas, account deletion and the Community. Each function:
  - checks `auth.uid()`;
  - acts only on the caller's own data, or (Community) returns only the public fields;
  - validates its input;
  - has a fixed empty `search_path`.

  `anon` can execute none of them; the tests check this (`tests/cloud-v222.test.ts`, `supabase/verify-cloud.sql`). Per the instructions, **these grants were deliberately not removed.**
- **"Schema `private`: usage granted to authenticated."** `sync_push` must be able to call `private.rate_hit` (it only increments the caller's own counter). The schema is **not exposed** by the API (it isn't in *Exposed schemas*), and every table in it is revoked from `authenticated`.
- **"Leaked password protection disabled."** Supabase offers this only on paid plans. On the free plan, passwords must be at least 10 characters (app and project setting).
- **MFA.** You plan to enable MFA for the administrator (dashboard) account at the end. Student accounts use email + password with emailed codes; app-side TOTP is not implemented.
- Any warning about `public.rls_auto_enable` was handled by your `20261208010000_advisor_hardening.sql`; 2.2.2 doesn't touch it.

## Source archive

`MYP-Student-Hub-2.2.2-source.tar.gz` excludes:

- `node_modules`, build output, `.env*` files except `.env.example`, and OCR binaries that are downloaded at install time;
- any key: no Supabase secret or service-role key, no SMTP secret, no update-signing private key;
- any database other than the synthetic test fixtures (`tests/fixtures/v1.0.0-populated.sqlite` and `tests/fixtures/v2.*-data`, profile "Test Student").

The test fixtures and screenshots contain only made-up data.

## Dependency audit

On 2026-12-08, `npm audit` reported **0 vulnerabilities**, both for runtime dependencies (`--omit=dev`) and for all dependencies including build and test tools. That is a point-in-time result: new advisories appear over time, so run it again before each release.

## Reporting

This is a personal project without a security team. If you find a problem, open a private GitHub security advisory on the repository you got it from, or tell the maintainer directly. Please don't post it publicly first.
