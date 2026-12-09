# Version 2.2.2: verification record

This was built and tested in a Linux cloud container (x86_64, Node 22, Xvfb virtual display with no GPU, local PostgreSQL 16).

**What was not available:**
- a Mac, an iPhone, or the macOS Keychain;
- your live Supabase project, Brevo, Cloudflare, or the GitHub repository or Actions;
- any AI provider account.

**Two kinds of result:**
- **Real** means the real code ran against a real component here: real PostgreSQL 16 with the real migrations, a real Electron app driven through its UI, a real packaged binary, a real Chromium.
- **Simulated** means a stand-in replaced something unavailable. The stand-ins were: a fake Supabase Auth/Storage HTTP server in front of the real database, a simulated Keychain, a simulated GitHub, and iPhone emulation in Chromium (no WebKit).

**Nothing was deployed, published or run against production.**
- Test builds carry no cloud project, and the test scripts refuse a production build.
- The Electron test mode blocks every non-loopback request, from the renderer and from the main process.

## Verified here, automated (2026-12-08, final run on the committed tree)

| Area | How | Kind | Result |
|---|---|---|---|
| Unit + integration tests | `MYP_REQUIRE_PG=1 npx vitest run`: 42 files | real (database suites); simulated (Keychain, GitHub) | **472 / 472** |
| 2.2.2 cloud migration | `tests/cloud-v222.test.ts` (36), on PostgreSQL 16 with the Supabase shim and **all five migrations in order**:<br>• run twice over an existing account and record<br>• `verify-cloud.sql` all ok<br>• invitations: missing, malformed, unknown, used, revoked and expired codes refused; **8 concurrent sign-ups → exactly 1**; only hashes stored; owner-only functions<br>• build guard; no hard delete; rate limit<br>• storage: oversize, replacement and quota, **concurrent uploads**<br>• Community: privacy of every returned field, server hours equal to the app's own calculation, overlaps counted once, 10 h/day cap, hidden statistics, Nova consent, grade awards gated, no direct table access, deletion cascade<br>• 300 students × 100 sessions: cold ≈ 1.3 s, warm ≈ 43 ms | real SQL, auth simulated by the shim | pass |
| Keychain store | `tests/secure-store.test.ts` (9):<br>• denied, cancelled, locked and unavailable<br>• retry<br>• undecryptable file kept, not overwritten<br>• sign-out never restored<br>• memory-only fallback | **simulated** Keychain | pass |
| Sync | `tests/sync-v222.test.ts` (8): a new device's default settings never conflict with or override the account's settings; per-key settings merge; conflict comparisons list only the changed fields, in plain words; a missing file or a refused upload is reported, not silent; Verify cloud copy checks attachments (simulated storage); changes carry the app build. **Not covered by a test:** the device name shown in a conflict (code path only) | real SQL for the first-device case | pass |
| Every evolution | `tests/companions-v222.test.ts` (40): all 26 Atlas and 11 Nova forms at and just below each threshold; each renders, is crisp (no blur) and differs from every other form; the evolution overlay into each form has a labelled X; names, thresholds and rarities pinned | real render (React server-side) | pass |
| Historical upgrades | `tests/migration*.test.ts` (from 1.0.0, 2.0.0, 2.0.1, 2.1.0, 2.2.0 fixtures) | real | pass |
| **Packaged upgrade rehearsals** | The packaged 2.2.2 Linux binary ran `--self-test` on copies of each fixture, checked with `scripts/verify-data.mjs compare`:<br>• 1.0.0: 2 → 6<br>• 2.0.0: 3 → 6<br>• 2.0.1: 4 → 6<br>• 2.1.0: 5 → 6<br>• 2.2.0: 6 → 6<br>No problems in any case. A pre-migration backup was written for each real migration and none for 2.2.0; the fixture files were unchanged. Fresh profile: ok. | real | 5 / 5 + fresh |
| **Desktop E2E** | `xvfb-run -a node scripts/e2e.mjs`, real Electron through the UI. New for 2.2.2:<br>• inspect X is 44 px, fixed, `no-drag`, topmost, closes after scrolling; also the Close button and Escape<br>• the evolution overlay's X and `no-drag`<br>• **PDF export fetches nothing from the network**<br>• updater fails closed | real | **31 / 31** |
| **Packaged-app E2E** | The same 31 checks against `electron-builder --linux dir` (fuses on, ASAR) | real | **31 / 31** |
| **Cloud E2E** | `scripts/e2e-cloud.mjs`: two Macs, two students, against the fake Auth on the real SQL. New for 2.2.2:<br>• invitation sign-up: missing, made-up and reused codes refused; lowercase code accepted<br>• Community: notice, gold podium with 0.8 h computed by the server, members list without emails, username change, search, hidden statistics, Nova opt-in, no overflow at the narrowest window | real SQL, **simulated** Auth/email | **10 / 10** |
| **iPhone/web E2E** | `npm run test:web`, Chromium with iPhone 13 and iPhone 13 landscape emulation. New for 2.2.2:<br>• compact companions; details toggle with `aria-expanded`; 44 px targets<br>• inspect closes after scrolling<br>• no horizontal overflow on Today, Timetable, Tasks, Grades, More and Community<br>• modal X ≥ 44 px<br>• dark mode; landscape keeps the phone layout | real Chromium, **emulated** iPhone | **15 / 15** |
| Release gate | `scripts/check-release.mjs` on a **production** build packaged here (Linux binary in a Mac-shaped folder): production URL and update key built in; no `app-update.yml`. On the stale test builds in `release/` it correctly **failed**. `lipo` and `codesign` checks need macOS: **not run**. | partly real | pass (as stated) |
| Typecheck, production build | `npm run typecheck`, `npm run build`, `npm run build:web` | real | pass |
| Dependency audit | `npm audit` (all) and `--omit=dev` | real | **0 vulnerabilities** |
| Secrets in the archive | Scan of the archive for private keys, `service_role` JWTs, `sb_secret_`, SMTP keys and `.env` files (see the final report) | real | none |

### Implemented, but tested below the UI or only partly through it
- **The real macOS Keychain prompt** (Allow, Always Allow, Deny, a locked Keychain) and how ad-hoc-signed builds behave across updates. Only a simulated Keychain was tested.
- **The macOS title-bar drag strip.** The X fix relies on Electron honouring `-webkit-app-region: no-drag` on the overlay. The E2E checks the computed style, the hit-testing and the click, but on Linux there is no drag strip, so the original bug could not be reproduced here. Check it on your Mac (UPGRADE-2.2.2.md §4).
- **Higher-form artwork.** It was checked by eye on rendered sheets. Some emblems (Galaxion, Cosmoryx, Universion) are partly hidden behind the wings at small sizes; they still differ, but less boldly than Divine Leviathan → Origin of Eternity.
- **The updater against a real GitHub release.** Only a simulated GitHub was used. These have never run:
  - the release workflow (`.github/workflows/release.yml`);
  - `release:keygen` and `release:manifest` against a real tag;
  - the quarantine attribute on a real Mac;
  - Gatekeeper's prompt for a new version.
  Do one rehearsal release before telling students ([RELEASES.md](RELEASES.md)).
- **Evolution sequences for Diamond, Mythic, Galactic Ascendant and Absolute.**
  - Their tiers and timing are unit-tested, and the standard and major sequences run in E2E.
  - The special effects were checked by eye on rendered previews only. No E2E reaches 100 h or more.
- **Artwork.** Every form was rendered to preview sheets and inspected by eye at several sizes in light and dark. There is no automated visual test. "Original" means drawn for this app from scratch in SVG; nobody else has reviewed the art.
- **Reduced motion and the Animations switch** for the new sequence are code paths (`instant` reveal) that no test emulates.
- **The service-worker update on real Safari/iOS.** Only Chromium was tested. iOS Home Screen apps check for updates less predictably than desktop browsers.
- **Cloudflare `_headers`.** The file is generated into `dist-web/`, but it was never served by Cloudflare here.

## Not verified: needs your Mac

| Item | How to check |
|---|---|
| `scripts/build-mac.sh --install --open` end to end | Run it. It stops on any problem before installing. Its bash was syntax-checked here and its data checks were run against the Linux binary, but **the script has never run on macOS**. |
| Ad-hoc signing, launch on Apple Silicon/Intel | The script verifies the signature and the packaged self-test. |
| The upgrade on **your** real data | The script rehearses it on a copy and shows the row counts before installing. |
| Native notifications and per-kind sounds; Keychain storage of the session and the AI key | Settings → Notifications → Send test notification. Save an AI key, quit and reopen. |
| **Stop Alarm** on macOS: the notification's *Stop Alarm* action, the ⏰ menu-bar item, and the alarm while the window is minimised or after waking from sleep | Start a 1-minute countdown in Study, minimise the window, and stop the alarm from the notification. Repeat from the menu bar. |
| Automatic week switching after the Mac sleeps overnight | Leave the app open overnight on a Sunday; on Monday the week bar should show the new week without a restart. |
| Drag and resize of time blocks with a trackpad | Drag a block, then drag its bottom edge. |
| The 2.2.2 checks in [UPGRADE-2.2.2.md](UPGRADE-2.2.2.md) §4 (Keychain prompt, inspect X, Community, Verify cloud copy, conflicts, iPhone layout) | Follow the checklist. |
| The 2.2.1 upgrade on **your** data | After upgrading: hours in My Collection match 2.2.0; Effort awards are revoked only if your effort average is below 3.6; your nickname and colours are kept. |
| Companion idle CPU on a real Mac (8 GB Air, Intel) | Open Activity Monitor with Today open: the app should settle near 0 % CPU about 15 s after you stop interacting. Not measured on macOS. |
| Fuses and ASAR integrity on macOS | `npx @electron/fuses read --app "/Applications/MYP Student Hub.app"`; ASAR integrity is only enforced on macOS and Windows, not on the Linux build tested here. |
| Exam season on your real January exam timetable | Import it on the Timetable page and check the week of 18 Jan and that Week A/B returns on 27 Jan. |
| OCR accuracy on your actual Week A/B timetables | Import them; the review screen is there for corrections. |

## Not verified: needs live accounts

| Item | Why not | What *was* tested |
|---|---|---|
| The 2.2.2 migration on your real project; invitation sign-up through real Supabase Auth (the trigger on `auth.users` is a database feature that Supabase supports, but it was not run against GoTrue); Security Advisor results | No access to the live project (by design). | The same SQL on PostgreSQL 16 with a shim of the `auth` schema. |
| Supabase Auth (sign-up, confirmation code, password-reset code, minimum password length 10), PostgREST, Realtime, Storage API, storage quota policy on real Supabase Storage, the 2.2.1 hardening migration on the real project, `verify-cloud.sql` | No Supabase project or credentials. Downloading PostgREST to emulate it was not permitted. | SQL, RLS, quotas and sync functions on real PostgreSQL via a shim; the reset/confirm calls against a fake client; the app's transport logic in-process. |
| Brevo custom SMTP and the `{{ .Token }}` email templates | No accounts | Documented in OWNER-SETUP.md only. |
| Google Gemini / Groq / OpenRouter / Mistral free tiers (model names, CORS from the iPhone web app, rate limits) | No keys | The OpenAI-compatible request and error handling against a fake `fetch`; the desktop flow against an unreachable endpoint. Model names in the presets may need updating. |
| Hosted iPhone web app on `studenthub-4ug.pages.dev`, `_headers`, Add to Home Screen, Web Push, iOS storage eviction | No Cloudflare access, no iPhone or WebKit | Chromium phone viewport against a local server only. |
| GitHub Releases updater end to end | No repository name or signing key yet | Simulated GitHub in `updater.test.ts`; refusal paths in E2E. |
| `supabase/functions/send-reminders`, pg_cron | No Deno / Supabase runtime | Not executed. |

**Nothing has been deployed.** No Supabase project, web site, GitHub release or email service was created or changed. The built-in cloud stays off until the owner follows [OWNER-SETUP.md](OWNER-SETUP.md) and rebuilds.

## Known limitations

**2.2.2:**
- **Self-reported numbers.** Study hours, the Nova form and achievements come from the student's device. The server merges overlaps and caps hours at 10 a day for the boards, but it can't prove that the study happened. This is stated in the app and in PRIVACY.md.
- **Invitations need the 2.2.2 app** (2.2.1's sign-up form can't send a code). Existing accounts are unaffected.
- **Failed invitation attempts can't be logged** in the database, because the refused sign-up's transaction is rolled back. Supabase's Auth logs show them, and Auth rate limits throttle them.
- **A 2.2.1 device can't overwrite records saved by 2.2.2** (the build guard). That is intended: update every device.
- **Remaining Security Advisor warnings** about the app's authenticated `SECURITY DEFINER` functions are expected; see SECURITY.md.
- **Community at scale** was measured with 300 students × 100 sessions (cold ≈ 1.3 s, warm ≈ 43 ms on this container). Free-tier Supabase hardware may be slower.
- **iPhone safe areas** were tested only in emulation, where they are 0. The CSS uses `env(safe-area-inset-*)` with `viewport-fit=cover`.

**2.2.1:**
- **Not production-ready until the live checks are done.** The release still needs:
  - the hardening SQL run on the real project, with `verify-cloud.sql` reviewed;
  - one real signed GitHub release rehearsed;
  - the web app deployed and opened on an iPhone;
  - the Supabase URL and publishable key built in.
  The code and tests are complete as far as they can be without those accounts.
- **No notarization or Developer ID signature** (it needs a paid Apple account). The Mac app is ad-hoc signed: the first launch of a downloaded version needs Gatekeeper approval, which the app explains and never bypasses.
- **`GrantFileProtocolExtraPrivileges` stays enabled.** The UI is loaded from `file://` inside the ASAR. Turning this fuse off needs a custom protocol, which is not in this release. Navigation, new windows and remote content are blocked separately.
- **Mixed 2.2.0 / 2.2.1 devices share schema 6.** The cloud version guard does not separate them. A 2.2.0 device that saves settings can drop the 2.2.1 companion choices (equipped form, aura); study time, grades and achievements are not affected. Update every device.
- **Effort awards from 2.2.0 can be revoked on upgrade.** That is the intended correction (GPA → effort average), and it is visible to the student.
- **Form names changed.** A 2.2.0 "Hatchling" (1–9 h) is a *Dragon Egg* in 2.2.1.
- **Idle animation:** about 20 % of one core while a companion is awake under software rendering here, for about 15 s after each interaction, then about 0 %. Turning *Animations* off in settings keeps it at about 0 %.
- **Memory:** about 650–720 MB RSS across Electron's processes here. On an 8 GB Mac that is fine, but it is not small. It was not measured on macOS.

**2.2.0:**
- **Semester 2 must be started by hand.** That is intended. If you start it late, the wizard's review step lists the records dated after the start date so you can move them.
- **Only two semesters per year.** A third is refused.
- **2.1.0 exam-season labels stay labels.** They don't replace lessons; import the timetable on the Timetable page to get that.
- **Nova needs verified official reports.** If you never import reports, it stays at its first form, and only the labelled preview moves.
- **Achievement ranks for the consistency awards** were not given by the specification and were chosen by the app.
- **Today may list an exam and its linked assessment in two different widgets** (upcoming exams and upcoming assessments). Calendar and reminders show it once.
- **Mixed versions on one sync account:** a 2.1.0 device stops downloading at schema 6 and may drop 2.2.0-only fields when it uploads edits. Update every device.

**Earlier:**

- **macOS may play its own notification sound.** The app's alarm notification is sent silently and the app's sound stops with Stop Alarm. If Focus or notification settings make macOS add a sound or keep the banner on screen, the app can't control that.
- **The iPhone web app has no menu bar or notification actions.** Stop Alarm is on the timer and in the in-app banner only, and the alarm only rings while the page is open.
- **OCR of grade portals and exam timetables** depends on screenshot quality. Every row must be reviewed, and typing is always available.
- **The Classic grade layout (2.1.0) was removed** in favour of the Current Semester criterion cards. A stored Classic setting is ignored.
- **Mixed versions on one sync account:** a device still on 2.0.1 stops downloading ("update required"). An edit it uploads to a record that has 2.1.0-only fields (catch-up link, exam display) can drop those fields. Update every device. See [MIGRATIONS.md](MIGRATIONS.md).
- **Catch-up results replace the original's** only when the catch-up is linked to the original. An unlinked catch-up counts as a separate assessment.

- **No notarization.** It needs a paid Apple account. A copied build needs a one-time approval (README).
- **Not end-to-end encrypted.** RLS keeps accounts apart, but whoever administers the cloud project can technically read its data. The app says so.
- **Free Supabase projects pause** after about 7 days of inactivity and must be restored from the dashboard. The app does not generate artificial activity.
- **Email limits.** Without custom SMTP, Supabase sends about 2 emails/hour, only to team members. Brevo's free plan allows 300/day.
- **Quotas are fair-use, per account.** The 30-student sizing assumes the default limits. The storage limit relies on Supabase filling `metadata.size`, which was not verified against live Storage.
- **No image compression.** Report cards and timetable originals are never recompressed. Only identical files are de-duplicated.
- **Cloud AI on iPhone:** the key lives in memory only (pasted again after closing). Providers may block browser requests (CORS); this was not tested. Custom providers are Mac-only.
- **Google sign-in** is not implemented (see OWNER-SETUP.md).
- **No delivery while fully quit.** The Mac can't deliver reminders while the app is quit; iPhone reminders while closed need the optional push set-up.
- **OCR is not perfect.** Low-confidence cells are highlighted, never silently accepted.
- **Sync is last-writer-wins for most records.** Grades, assessments, reports, years and similar critical records keep both versions on conflict.
- **AI conversations sync** like other records when sync is on, and count toward the cloud allowance. Delete them in the Assistant.
- **Whole-database writes.** sql.js writes the whole database on each save, which is fine at student scale.
