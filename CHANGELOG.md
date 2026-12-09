# Changelog

## 2.2.3 (2026-12-09)

### Fixes
- Fixed keyboard focus loss while typing in confirmation dialogs.
- Fixed interrupted typing when editing timetable headings.
- Updated privacy information to reflect optional cloud synchronization.
- Blocked unsafe direct deletion of academic years.

### Compatibility
- No local database schema changes.
- No new cloud migration is introduced by this patch.
- Existing academic records and settings remain compatible.

### Verification
- All 479 unit and integration tests passed; zero skipped.
- 33 desktop end-to-end checks passed.
- 15 web/PWA end-to-end checks passed.

## 2.2.2 (2026-12-08)

The app name, bundle id, data folder and local database (still **schema 6**) are unchanged. Opening a 2.2.1 or 2.2.0 database writes nothing. The packaged app was rehearsed on every historical fixture from 1.0.0 to 2.2.0.

Run **one** new cloud SQL migration, `supabase/migrations/20261209000000_v222_security_community.sql`, in the Supabase SQL editor **before** students install 2.2.2. It is additive and can be run again safely; see `docs/UPGRADE-2.2.2.md`.

### Security
- **Invitation-only registration, enforced by the database.** A trigger on `auth.users` refuses any sign-up without a valid invitation code. This also applies to sign-ups that bypass the app and call the Auth API directly. Codes:
  - are random: 16 characters, 80 bits, from `gen_random_uuid()`;
  - are stored only as a SHA-256 hash;
  - expire;
  - can be revoked;
  - are single-use by default.

  Redemption takes a row lock, so concurrent sign-ups can't reuse a code (tested with 8 parallel connections: exactly one succeeds). Only the database owner can create, list or revoke codes; the functions are in the `private` schema, and students and the API roles can't execute them. Existing accounts keep working. See `docs/OWNER-SETUP.md` → *Invitations*.
- **Outdated apps can't overwrite newer records**, even when they share the schema. Each change carries the app's build number, and the database refuses an UPDATE from a lower build (`UPDATE_REQUIRED`). The app keeps the change on the device and asks the student to update.
- **No hard deletes of synced records** through the API (DELETE revoked, policy removed). Deletions sync as tombstones, as before.
- **Rate limits** in the database:
  - 240 sync pushes per minute per account;
  - 60 Community reads per minute;
  - 20 profile changes per minute.

  Sign-up and sign-in attempts are limited by Supabase Auth's own rate limits.
- **Storage quotas checked at upload time** in the storage policies (INSERT and UPDATE). Each upload is checked for:
  - its size against the 20 MB per-file limit;
  - the account's total, counting the file being replaced only once.

  Concurrent uploads are serialised per account with an advisory lock, so parallel uploads can't overshoot the quota.
- **Functions:**
  - Every `SECURITY DEFINER` function has `search_path = ''`.
  - Per-account row caps: 20 devices, 1,000 push reminders.
  - `delete_my_account` also removes the account's rate-limit and Community rows.
  - `supabase/verify-cloud.sql` checks all of this read-only.
- **Electron:**
  - Permission *checks* are refused like permission requests (except notifications).
  - `<webview>` and new windows are refused for every web contents.
  - PDF export renders in an isolated, in-memory session that loads nothing from the network, so a note's remote images can't reveal your IP address.
- **Tests never reach production:**
  - Test builds carry no cloud project, and the test scripts refuse a production build.
  - The Electron test mode blocks every non-loopback request, from both the renderer and the main process.

### Keychain (fixes "encryptStringAsync failed")
- Uses only the asynchronous `safeStorage` API; the synchronous one is deprecated.
- Every outcome is handled: Keychain denied, prompt cancelled, Keychain locked, or encryption unavailable. Account & Sync shows **"Try the Keychain again"**.
- When the Keychain is unavailable the session is kept **in memory only**, and the app says so. Nothing is ever written to disk unencrypted.
- A credential file that can't be decrypted is **never overwritten**: it is kept for a later retry.
- Signing out is recorded, so a later start never restores the old session.
- Tested with a simulated Keychain (`tests/secure-store.test.ts`); the real macOS Keychain prompt still needs a Mac.

### Sync
- **No conflicts from default settings** on the first device connect. Settings merge per key, and a default never overwrites a chosen value.
- **Readable conflicts:** a field-by-field table ("This Mac" vs "MacBook Air, 8 Dec 14:02") instead of raw JSON; internal fields are hidden.
- **Documents sync separately from records:**
  - Account & Sync shows the document upload state.
  - Upload errors are no longer silent: they show a missing file, a file over 20 MB, or the quota.
  - **Verify cloud copy** now also checks that every attachment exists in the cloud.

### Community & leaderboards (new)
- **Community section** on Mac (sidebar) and iPhone (More). It is a directory of every confirmed account, showing:
  - username;
  - equipped companion with form and aura;
  - the total member count;
  - search, with your own row highlighted.

  Students with zero hours are listed too.
- **Leaderboards:**
  - Study hours: this week, this month, all time.
  - Atlas form.
  - Nova form (only for students who opt in separately).
  - Galactic Ascension (highest rarity reached, then forms unlocked).
  - Achievements.

  Each board has a gold/silver/bronze podium, crowns, rank effects and progress to the next milestone.
- **Privacy:**
  - Never shown: email addresses, grades, GPA, reports, assignments and records.
  - Hours are computed by the server from synced study sessions: overlapping sessions count once, and at most 10 h a day counts for the boards.
  - Grade-revealing achievements count only with Nova sharing on.
  - Students can hide their statistics and stay listed.
  - A notice at sign-up and a one-time notice in the app explain what is visible.
  - Deleting the account removes the profile.

  Study hours, the Nova form and achievements come from the student's own device and can't be proven by the server: see `docs/PRIVACY.md`.
- Updates arrive through normal sync. There is no polling: the Community page loads when it is opened, with a 5-minute cache.

### iPhone
- **Companions on Today:** compact rows (art, name, form, progress). Details fold away behind an accessible toggle; touch targets are 44 px.
- **Landscape** keeps the phone layout. Content, the tab bar and Quick Add respect left and right safe areas.
- **Dialogs** have a 44 px close button and respect the status bar and the notch.
- **Checks** (Chromium iPhone 13 emulation): no horizontal overflow on any main page or the Community page, in light, dark and landscape.

### Companions
- **Fixed: the inspect view's X did nothing on the Mac** (Escape worked). The button sat inside the title-bar drag strip, and Electron gives drag regions priority over clicks. Every overlay is now excluded from the drag region. Close buttons are fixed, 44 px and safe-area aware, and the inspect view has a visible Close button. The evolution sequence has a visible X next to Skip.
- **Higher forms have their own look:**
  - Atlas 13–26 and Nova 6–11 each get a signature emblem and chest mark: compass star, sun-wheel, solar disc, crescent moon, spiral galaxy, star throne, ringed planet, void gate, world sphere, divine halo, eternity dial, pillar of light, infinity loop, genesis mandorla.
  - Forms 21–26 get curated effects instead of every earlier effect at once.
  - Forms, names, thresholds and rarities are unchanged and pinned by a test.
- Synthetic tests cover every evolution (26 + 11): thresholds, rendering, distinct artwork, crisp shapes (no blur) and the evolution overlay.

### Updates and releases
- `build.publish = null`: electron-builder no longer ships `app-update.yml`. That was unused, unsigned electron-updater metadata. The app's only updater is still the Ed25519-signed `latest.json`; the key was not changed.
- **`scripts/check-release.mjs`** (run in the release workflow) refuses a release that:
  - lacks the production cloud configuration;
  - lacks the update public key;
  - ships updater metadata;
  - has the wrong binary architecture;
  - has a failing ad-hoc signature.
- The release workflow installs PostgreSQL 16 and sets `MYP_REQUIRE_PG=1`. Without PostgreSQL the database test suites now fail instead of skipping silently.

## 2.2.1 (2026-12-08)

Same app name, bundle id, data folder and database. **No schema change** (still schema 6): opening a 2.2.0 database with 2.2.1 changes no row (rehearsed with the real 2.2.0 code, see below). A new cloud SQL migration (`20261208000000_v221_hardening.sql`) must be run once in the Supabase SQL editor before students use the cloud.

### Security and dependencies
- **Zero audit findings:** `npm audit` reports 0 vulnerabilities for runtime and development dependencies after upgrading Vite 7, Vitest 4, Electron 45, electron-builder 27 and tar 8.
- **Electron fuses** are set at packaging time: no `ELECTRON_RUN_AS_NODE`, no `NODE_OPTIONS`, no `--inspect` arguments, cookie encryption, ASAR integrity validation, and the app loads only from its ASAR. Ad-hoc signing happens after the fuses are flipped. The navigation guard now compares exact origins.
- **Cloud hardening migration:**
  - **Version guard** on `sync_push()` and on direct table writes. A record written by a newer app can't be overwritten or deleted by an older one. The older app gets "update required" and keeps its change on the device.
  - **Optional minimum app version** for all writes (`app_config.min_client_schema`), for when every device is updated.
  - `storage_allows_upload()` answers only for the signed-in account.
  - It works with automatic API grants turned off; every grant is explicit.
  - `supabase/verify-cloud.sql` is a read-only check you can run afterwards.
  - Tested on PostgreSQL 16 with a Supabase shim, not on a live project.

### Account and onboarding
- **Welcome screen:** Create account / Sign in / Forgot password / Continue on this device only.
  - Name, password confirmation and show/hide.
  - The minimum length of 10 matches the project setting.
  - 6-digit email verification with a resend cooldown.
  - Friendly error messages.
- **Connecting is never forced.** A Change password dialog was added; `window.prompt` doesn't work in Electron.
- **Account switching** no longer uploads default settings into the new account. The device id and local preferences are kept, and the two accounts' data never mixes (cloud E2E with two Macs and two students).

### Effort awards corrected
- Effort Bronze, Silver and Gold use the **average effort grade** (Bronze 3.6, Silver 3.8, Gold 4.0 on the 1–4 effort scale), never the GPA. Effort values outside 1–4 are not judged. Honor Roll stays on the academic average (6.0).
- **Visible to 2.2.0 users:** awards that 2.2.0 gave from the GPA are marked *revoked* on first start. They stay listed, are not deleted, and come back with their original date if the effort grades qualify later. In the 2.2.0 rehearsal fixture, a student with MYP 7 and 6 but effort 3 had all three effort awards from 2.2.0. 2.2.1 revokes those and keeps Honor Roll.

### Companions: mythical redesign (all free)
- **Atlas, a legendary dragon, grows with study hours.** 26 forms on the exact rank table, from Origin *Dragon Egg* at 0 h to Absolute Ascension *Origin of Eternity* at 1000 h. The full table is in [docs/ACHIEVEMENTS.md](docs/ACHIEVEMENTS.md).
  - The forms run Egg → hatchlings → drakes → crystal → celestial → galactic → leviathan → origin.
  - Each body-plan change alters proportions, wings, horns, armour, tail, pattern and posture.
- **Nova, a celestial phoenix, grows with verified academic grades only.** Effort never counts.
  - 11 forms: Starborn Egg, then Solaryx at 3.0, up to Celestial Ascendant at 6.75.
  - A form, once reached, is kept if the average later drops.
- **Galactic Ascension effects grow with rank** and are layered so the creature itself stays clearly visible: crystals, runes, constellations, nebulae, galactic rings, orbiting planets, lightning, black hole, prismatic energy, divine light, celestial flames, infinity and absolute auras.
- **Evolution sequence:** appear → energy charge → orbiting light → silhouette transforms → reveal with name, rarity, rank and any achievement.
  - Diamond, Mythic, Galactic Ascendant and Absolute have their own longer sequences.
  - Achievement cards wait until the evolution has finished. An evolution plays once and never again by itself.
  - Replay is in the collection; Skip, the sounds switch and reduced motion are respected.
- **Bigger on Today:** the companion panel moved under the Today timetable and grows with rank. Tap a companion for the full-screen inspection view.
- **Collection:** every form, locked or unlocked, with its requirement, rarity, rank and unlock date, plus Replay, Equip, Auras, Colours, Accessories, nicknames and petting reactions.
- **Art:** original SVG, bundled in the app, solid colours and strong contrast, no blur or fog. Text in the collection uses the normal ink colours, not faded grey.
- **Upgrade from 2.2.0:**
  - Study minutes and reports are unchanged; forms are recomputed from them on the new tables.
  - The 2.2.0 nickname, palettes, sounds and the old `atlas_look` / `nova_look` values are kept untouched, so a 2.2.0 device on the same data still works.
  - New choices are stored in new keys only: `atlas_best`, `atlas_form`, `nova_form`, `atlas_aura` and `nova_aura`.
  - The first start sets the highest form silently, so upgrading does not replay an evolution.
  - **Name changes are visible:** 2.2.0's form names (Hatchling, Explorer, Little Spark…) are replaced by the new tables. A student at 1–9 h was "Hatchling" in 2.2.0 and is a *Dragon Egg* in 2.2.1, because the new table's first hatchling is at 10 h.
  - A colour chosen in 2.2.0 that now unlocks at a later form stays selected and selectable.
- Only progression and customisation settings sync. The art is never uploaded.

### Updates
- **Mac:** **Settings → Updates** checks GitHub Releases for a signed `latest.json`.
  - The manifest's Ed25519 signature is verified against a public key built into the app.
  - Redirects are allowed only to GitHub hosts.
  - The installer is streamed with size and SHA-256 checks.
  - A verified backup is made before the download, and the macOS quarantine flag is kept.
  - The app then opens the installer and guides you; Gatekeeper is never bypassed.
  - Release scripts and a GitHub Actions workflow are included. See [docs/RELEASES.md](docs/RELEASES.md).
  - **Off until you configure it:** this build has no repository name or public key, so it reports "not configured" and offers no download.
- **Web/iPhone:**
  - A new deployment installs in the background and waits. "A new version is ready — Reload to update" appears above the bottom tabs, and all tabs reload together once.
  - `public/_headers` makes the app shell `no-cache`, caches hashed assets as immutable, and adds anti-framing, no-sniff, referrer, permissions and HSTS headers on Cloudflare Pages.

### Fixed
- **Idle CPU of the companions.** The animated SVG kept about 20 % of a CPU core busy for as long as Today was open (measured here with software rendering). Companions now rest after 15 s without interaction: they freeze in place, and idle CPU is about 0 %. They wake on hover, tap, window focus or returning to the app; evolutions are not affected.
- On a phone, the exam-season actions (Preview / Edit / Replace document / Cancel) and the timetable actions (Edit / Replace / Advanced) no longer widen the page sideways; they wrap.

### Tests
- **Unit and integration:** 379 tests in 38 files, including:
  - `updater.test.ts` (10);
  - the expanded `companions.test.ts`;
  - the new `migration-v5.test.ts` (2.2.0 → 2.2.1, 6).
- **Desktop E2E:** 30 checks, including updater refusals and the new companion evolution flow.
- **Web E2E:** 12 checks, including a real service-worker update rehearsal.
- Counts and anything not run are recorded in [docs/STATUS.md](docs/STATUS.md).

## 2.2.0 (2026-12-07)

Same app name, bundle id (`org.mypstudenthub.app`), data folder and database. Schema 5 → 6 runs in one transaction after a verified backup (`Backups/pre-migration-schema5-to-6-*.sqlite`). New columns are additive. The only rows the migration adds are described under "Migration" below. Cloud code and settings are unchanged: Supabase, Brevo, authentication and hosting were not configured, deployed or verified in this update.

### Fixed: empty academic period selector
- **Root cause (found in the source):** years created by upgrading 1.0 data (`migrateToV3`) never received academic periods. Only onboarding, the new-year wizard and the "use template" button create them. The assessment editor still rendered a period `<select>` over an empty list.
- **Fix:**
  - The schema 6 migration gives every active year with no semester exactly one "Semester 1" covering the year. It has a deterministic id, so two synced devices create the same record.
  - The selector now suggests a period from the assessment date and the configured dates. The suggestion is shown, never saved silently, and can be changed.
  - When a year has no periods, the selector offers to set them up.
  - Tasks, meetings, events and reminders have no period field.

### Grades: three areas inside Grades (no new sidebar items)
- **GPA Overview** (opens by default):
  - cumulative GPA, latest official GPA, average subject grade;
  - current year and semester, previous and current annual GPA and the change;
  - a progression graph plotted from verified official reports only.
  Interims are shown as hollow checkpoints. Exam reports appear on the average view but never enter a GPA.
- **GPA methods** are configurable under the overview's settings:
  - annual GPA = the end-of-year report, otherwise the mean of both semester reports (labelled *estimate*), or the official end-of-year report only;
  - cumulative GPA = credit-weighted subjects of one report per year (2.1.0 behaviour), or the mean of annual GPAs.
- **Current Semester**:
  - Titled e.g. "Semester 1 — Grade 10", with the year and start date underneath.
  - Large criterion cards or a compact table; the choice is remembered.
  - Average / Highest / Lowest views. Highest and Lowest are labelled *hypothetical*.
  - Missing criteria are shown as "–", never as 0.
  - The MYP / MINED / USA / GPA / Raw displays are kept.
  - Teacher verification and the amber alerts are now per semester.
- **Academic Years**: only years that exist. Semester 2 is shown only once it has been started. After that come the annual summary and the official reports.
  - **Annual summary:** S1 vs S2 per subject, S1/S2/annual GPA, persistent weaknesses (a criterion at 4 or below in both semesters, or the lowest criterion in both), targets and evidence counts. Estimates are labelled.
  - Historical imports never fabricate criteria.
- **Removed:** the 2.1.0 *Classic* grade layout. The new semester cards replace it, and a stored `layout: classic` setting is ignored (not deleted).

### Start Semester 2 (manual only)
- Semester 2 is never activated by the calendar date. **Grades → Current Semester → Start Semester 2** opens a three-step wizard:
  1. pick the date;
  2. review records dated on or after it and choose, per record, whether it moves to Semester 2 or stays in Semester 1;
  3. confirm.
- The switch runs in one transaction. Starting it twice creates no duplicate, and a third semester is refused.
- Semester 1 and its records are preserved. Subjects are not recreated. Both A/B timetables are kept. Semester 2 criteria start blank.
- **Undo semester start** restores dates, statuses and every reassigned record exactly. Grades entered for Semester 2 after the switch are kept and stay assigned to it.

### Exam seasons (Timetable → Import Exam Timetable)
- **Import:** accepts screenshots, photos, PDFs or manual rows. Everything is reviewed before saving. A time that is missing from the document stays empty and is never invented.
- **Season settings:**
  - name, start and end, semester, and the original document;
  - display: **replace** lessons (default) or show them **alongside**;
  - Week A/B rotation: **interrupted** (default) or **continues** during the season.
- **Example:** with a 18–26 Jan 2027 season the exam days replace lessons, the week header reads "Exam season — Week A/B paused this week", and on 27 Jan Week A/B resumes.
- Several seasons per year are supported. The A/B timetables themselves are never changed.
- **Manage** a season: preview, edit, replace document, cancel. Cancelled seasons stay listed as history.
- **Exams reach everywhere:** season exams are ordinary exam records, so they appear in Calendar, Today, upcoming assessments, subject pages, the planner and reminders.
  - An exam linked to an existing assessment is shown and reminded once (new: an assessment linked from an exam gets no separate due reminders).
  - Personal items on exam days are kept.
- **Legacy season labels:** a 2.1.0 `exam_season` period, such as the "End-of-year examinations" created by 2.1.0's year setup, has no display setting. In 2.2.0 it is only a label. It does not hide lessons or pause the rotation, exactly as in 2.1.0. Only seasons saved through the importer affect the timetable.
- **Moved:** the 2.1.0 Calendar exam importer (`ExamImport`) is replaced by this one. Calendar's "Import exam timetable" now opens it.

### Exam reports (Reports → Import exam report)
- **Import:** multi-page and multi-subject. On the review screen you can:
  - match each row to a subject and to an exam in the calendar;
  - choose the season, the semester and the report's grading scale (MYP 1–7 with criteria, percentage / score, or MINED 0–10);
  - choose per result: *Official result only*, *Count for the semester (new record)*, *Link to my existing record* or *Update my existing record with these levels*; or untick *Include* to exclude it.
- **Criteria are never derived from an overall grade.** Criterion levels are stored only when they are on the report or typed.
- **Stable links** connect report ↔ season ↔ exam ↔ subject ↔ semester.
  - Re-saving updates instead of duplicating; unticking a result withdraws its evidence.
  - An existing manual record of the same exam is detected and linked, not counted twice.
- Exam reports are never included in a GPA.

### Reports page
- Reports are grouped by year, then by semester (interim, semester, exam, annual and other). The original document is one click away.
- Official results are separate from estimates.

### Companions and achievements (optional)
- **Atlas** (dragon) grows with completed study time and has 12 forms from Egg (0 h) to Legendary Dragon (1000 h).
  - Counted: focus-timer logs and completed study sessions with an actual duration.
  - Not counted: breaks and cancelled sessions. Overlapping time is merged so it is counted once.
  - Sessions marked done without a timer are counted but shown as self-reported.
  - Shown: week, month, semester and lifetime hours, the next form and a progress bar. There are no streaks and nothing is ever lost for a missed day.
- **Nova** (phoenix) reflects the average grade (out of 7) of verified official **semester or annual** reports. It has 11 forms from Seed (< 2.0) to Legendary Phoenix (7.0).
  - Annual reports count only for years without semester reports.
  - Interim and exam reports and estimates never change Nova. The current estimate is shown as a labelled *preview*.
  - After Semester 2 starts, Nova shows "Awaiting new semester results" until its report exists.
  - Nova keeps its current form, its highest form and the form you selected.
- Both can be renamed. Any form already reached can be displayed. Four colour palettes per companion are unlocked by growing (free, no purchases).
- **36 achievements** in five categories, with ranks Bronze → Legendary: effort awards (official GPA ≥ 3.60 / 3.80 / 4.00), academic, study time, consistency and productivity. The full list is in [docs/ACHIEVEMENTS.md](docs/ACHIEVEMENTS.md).
  - Thresholds are compared in hundredths, so 3.595 does not count as 3.60.
  - Effort awards are not official school awards.
- **Derived, not stored:** achievements are recalculated from your records. Only the unlock history (stable id `ach-<key>`, original unlock date) and your preferences are saved.
  - Correcting a record can revoke an achievement. If it is earned again, it keeps its original date.
  - Achievements earned from imported history get their historical date, appear in one summary line instead of a celebration each, and are badged *Historical*.
- **Where:**
  - a Today widget, and **View Achievements** opens **My Collection** (Companions and Achievements tabs; the gallery has category and status filters);
  - no new sidebar pages;
  - celebrations are a small grouped corner card that disappears by itself. When several tiers of one family unlock together, only the highest is shown.
- **Settings → Appearance → Companions & achievements:** turn everything off, hide the Today widget, turn off celebration cards, turn off animations. Animations are also off when the system's Reduce motion is on.
  - Turning things off keeps recording progress.
  - No sounds are played.
- **Not included:**
  - XP. The spec allowed it as optional; it was not implemented.
  - Currency, loot boxes, purchases, leaderboards and comparisons with other students.

### Smaller fixes
- **Exam weeks in the timetable:** paused weeks no longer show "Monday A" headers or a selected Week A/B tab, and the page subtitle shows *exam season* instead of a week letter.
- **Option checkboxes** (settings toggles, wizard options) were drawn struck-through when ticked. Strike-through is now used only for to-do items.
- "Undo semester start" confirms the semester that was undone instead of "0 records restored".
- The GPA Overview "Now" card no longer repeats the year ("2027–2028 · 2027–2028").

### Migration (schema 5 → 6)
- **New columns:**
  - `academic_years.active_semester_id` and `semester_log`;
  - `academic_periods.status`, `display_mode`, `rotation`, `resource_id`, `schedule_items`;
  - report entry exam fields (`percent`, `total`, `max_total`, `exam_date`, `contributes`, `assessment_id`);
  - `season_id`, `report_id`, `exam_id` and `period_id` links;
  - `end_time` on exams;
  - an `invalid` flag on reports;
  - the `achievements` table.
- **New rows:**
  - "Semester 1" for an active year that had no semester;
  - the year's first semester is marked active.
- **Not changed:**
  - no record is reassigned to a period;
  - no grade, report or report kind is changed;
  - legacy exam windows and season labels behave as in 2.1.0;
  - no year is moved to Semester 2.
- **Rehearsed** on a populated 2.1.0 database written by the unchanged 2.1.0 code (`tests/fixtures/v2.1.0-data`), in unit tests and with the packaged binary.
- **Test change, disclosed:** `tests/migration.test.ts` previously asserted that a 1.0 → 2.x upgrade creates no academic periods. It now asserts that exactly one "Semester 1" covering the year is created, and still asserts that no assessment is assigned to it. This is the intended fix above, not a weakened check.


## 2.1.0 (2026-12-07)

Same app name, bundle id (`org.mypstudenthub.app`), data folder and database. Schema 4 → 5 is additive and runs in one transaction after a verified backup (`Backups/pre-migration-schema4-to-5-*.sqlite`). No existing value is rewritten: grades, classifications, timetables and their Week A/B tags are untouched. Cloud code and settings are unchanged; the new fields and the `time_blocks` table sync like any other record.

### Fixed: wrong timetable dates (critical)
- **Symptom:** in Week B the grid showed Mon 14, Tue 15, Wed 7, Thu 8 Dec and no date on Friday, instead of Mon 7 – Fri 11.
- **Root cause:** 2.0.1 stored a week-tagged five-day timetable (Week A or Week B) with the legacy "week_ab" rotation. Dates and lessons were then computed as if the five columns were a ten-day A+B cycle split by anchor parity. Only the header labels looked wrong; the lessons for each date were wrong too.
- **Fix:** columns are now mapped to weekdays from the timetable's own headers, and the week letter always comes from the academic year's A/B schedule. Every view uses the same function (Timetable, Today, Calendar, planner, reminders, highlights).
- Existing data is not rewritten; the corrected logic reads it as it is.
- Tested on a real 2.0.1 database whose timetables have exactly that shape, and with "today" computed in El Salvador (UTC−6), Los Angeles, UTC, Tokyo, Kiritimati (UTC+14) and Pago Pago (UTC−11), across nights, weekends, month and year ends and holiday weeks.

### Timetable: simpler setup
- Set-up wizard: does your school use Week A and Week B? → upload Week A → upload Week B → review → pick the current week. Either week can be skipped and added later.
- One document containing both weeks is split into A and B. PDF, photos and screenshots are accepted; OCR is local and free.
- The Timetable page has:
  - a week bar with previous / next / **Current week**;
  - Week A / Week B tabs;
  - "This week should actually be Week B";
  - **Edit / Replace Week A/B**;
  - **View original**.
  Holidays, overrides and the per-timetable settings live under **Advanced**.
- Viewing another week never changes the active week. Weeks switch automatically overnight, over weekends and across month and year ends. Holidays either pause the rotation or continue it, as set.
- Replacing a timetable keeps the old one and its original document; it simply ends the day before the new one starts. Nothing is deleted silently.

### Exam timetables
- **Import exam timetable** in Calendar takes a PDF, photo, screenshot or typed text. Every exam is reviewed before saving.
- Exams appear in Calendar, Today and the timetable. Duplicates are detected, and an exam can be linked to an existing assessment so it shows once.
- An **exam window** (exam session event) shows exams *alongside* or *instead of* normal lessons, chosen in the event editor. The Week A/B timetable is never overwritten. No grades are created.

### Catch-up assessments
- New **Quick Add → Catch-up assessment** with these fields:
  - title, subject, date, start, optional end or duration;
  - summative/formative (independent of being a catch-up);
  - optional link to the original assessment;
  - criteria, teacher, location, instructions, reminders and notes.
- Any time is allowed, including lunch and after school. A timed catch-up appears at its own time in Calendar and the timetable with a **Catch-up** label in the summative/formative colour. It also appears in Agenda and notifications (reminders count from its start time).
- The original's status can be set to missed, rescheduled, awaiting catch-up or completed through catch-up. The original's item sheet has **Schedule catch-up**.
- **Never counted twice:** once the catch-up has a result, any result recorded on the original is left out of predictions and GPA. It is kept, not deleted. Entering the catch-up's result marks the original "completed through catch-up".

### Personal time blocks and calendar hours
- Time blocks for sport, music, family and similar, created by clicking or dragging in the Calendar. They support:
  - repeats (daily, weekdays, weekends, chosen days), Week A/B only, every N weeks and an end date;
  - availability (busy, available for study, flexible, personal);
  - colour and reminders.
- Blocks can be dragged and resized. A repeating block asks whether to change **this occurrence or the whole series**. Time blocks have no academic fields and never affect grades.
- Calendar hours: wake/bed time and separate weekday and weekend ranges (remembered), a **Full day** toggle and an indicator for items outside the visible hours. School hours show as a band.
- The study planner treats busy blocks, sleep, school and exams as unavailable and uses "available for study" blocks. It still only proposes; nothing is scheduled without your approval.

### Grades
- **Layout: Current / Classic** (Grades → Subjects). Classic recreates the 1.0 grade cards from the 1.0 source (commit `026aa7b`, `src/pages/Grades.tsx`). Both layouts use exactly the same calculations, and the choice is remembered.
- **Import from screenshot:** a screenshot or PDF of a grade portal is read locally with OCR, then every row is reviewed before saving. Missing criteria stay missing. Summative/formative must be chosen when it isn't detected, and duplicates show a diff with keep / update / add-as-new. Manual entry is always available. Nothing is saved automatically.

### Academic History (was "Academic Years")
- **Add previous academic year** without changing the active year. It is created as a past year (no timetable, tasks or notifications) that stays unlocked so its reports can be added.
- Several reports per year (interims, semesters, end of year), imported from PDF or photo or entered manually, always reviewed. Duplicate reports are detected and shown with a diff before replacing.
- History table with yearly GPA, cumulative GPA by your school's rule and per-subject progression. Official report grades and estimates are labelled separately and never added together.

### Study timer: Stop Alarm
- When a timer ends, the alarm can be stopped from:
  - the timer page;
  - a banner on any page;
  - the notification's **Stop Alarm** action;
  - the menu bar (⏰ Stop Alarm).
- **Stop Alarm** only silences; the timer and saved study time are not changed. **Snooze 5 min**, **Dismiss** and **Open timer** are separate, and the timer's own **Stop & save** / **Discard** are unchanged. The alarm plays once even if the finish event arrives more than once. Custom sounds are kept.
- The system notification itself is silent, so the app's alarm is the only sound and Stop Alarm really stops it.

### Unchanged on purpose
- General meetings, the sidebar (no new pages), cloud set-up (Supabase, authentication, Brevo, Cloudflare and mobile deployment).

## 2.0.1 (2026-12-04)

Same app name, bundle id (`org.mypstudenthub.app`), data folder and database. Schema 3 → 4 is additive and runs in one transaction after a verified backup (`Backups/pre-migration-schema3-to-4-*.sqlite`). Every 2.0.0 record is kept and none is reclassified.

### Grades to verify (Grades page)
- **Decimal criterion averages** show the exact average, the **conservative** whole level (lower, used for planning), the higher adjacent level, and a status. Nothing is presented as official.
- **One criterion point below a boundary** (e.g. 27/32, one below a Grade 7) uses your school's conversion table, including its 1/2/3-criteria columns. The message suggests verifying levels with the teacher and discussing evidence; it never implies the student is owed a grade.
- Amber styling with an icon (never red). Actions: View details, Mark as discussed, Record teacher confirmation, Schedule a meeting, Prepare with AI, Dismiss.
- A teacher confirmation keeps the original calculation. The app distinguishes the calculated estimate, the conservative estimate, the higher possible outcome, the teacher-confirmed expectation and official report grades. New evidence marks a confirmation "possibly outdated". Recorded levels, boundaries and report grades are never changed.
- Not applied to IBDP (half-points) or MINED decimals.
- **Behaviour change:** the "average" prediction method now uses the lower whole level instead of rounding to the nearest level.

### Timetable
- Week A / Week B timetables, each imported with its own original document. An existing 2.0.0 timetable is assigned to Week A without re-uploading it.
- **Neutral design:** periods are neutral by default. Subject colours are optional (Settings → Appearance, off by default).
- Date-specific highlights only, never recurring: summative red, formative orange, meetings purple, events green, study sessions blue, reminders amber. Works in light and dark mode.
- **Click any period** (lessons, breaks, lunch, free periods) to schedule a meeting, event, assessment, assignment, task, reminder or study session. Date and times are prefilled from the A/B schedule and stay editable; a subject is only suggested.
- Before-school and after-school rows appear only when something is scheduled there. Days without lessons show an agenda.

### Records kept apart from assessments
- Separate **tasks, meetings, events and reminders**. None of them ever affects grades or GPA (tested).
- **Meetings:** only a title, date and start time are required. Under "More details": end/duration, description, agenda, participants, location, link, subject, project, notes, reminders, repeat, status.
- Schedule at any time (before school, breaks, lunch, evenings, weekends, holidays). Conflict warnings never block saving.
- Tasks & Calendar has a unified list with filters (All, Assessments, Assignments, Tasks, Meetings, Events, Reminders) and views (Today, Upcoming, This week, Overdue, Completed, No date).
- **Change type** (e.g. meeting → task) with a warning and exact **Undo**.
- New default reminders for new installs: meetings 60/30/10 minutes before, tasks 1 day before, homework 2 days and 1 day before. Stored preferences are kept. Sound per notification kind.

### Cloud (centralized, optional)
- **Built-in production cloud:** the owner sets it up once (`docs/OWNER-SETUP.md`, `node scripts/configure-cloud.mjs`). Friends only create an account. The build refuses secret/service-role keys and any non-public field.
- 2.0.0 "bring your own project" setups keep working, now under **Account → Advanced**. Switching never deletes local data.
- Account page: sign-in first; honest **Local only** / **Student Hub cloud** / **Custom project** badges; build mode; usage bars.
- Password reset and email confirmation by **emailed code**, which works across the Mac, Safari and the iPhone Home Screen app.
- **Per-account fair-use limits** sized for ~30 students on the free plan (new SQL migration `20261204000000_quotas.sql`, tested on PostgreSQL 16). A full account only blocks new uploads: nothing is deleted, edits and deletes still sync, and the app shows "Cloud space full".
- Identical attachments are uploaded once (content-addressed). Documents are never recompressed.
- "Get Student Hub on iPhone" card with link, offline-generated QR code and steps.
- Privacy text states plainly that data is not end-to-end encrypted and that the project administrator can technically access it.

### AI Assistant
- Moved into the main navigation (after Grades) and to the top of More on iPhone.
- Saved conversations. Modes: Offline (rule-based, always available), Local AI (Ollama, Mac) and **Cloud AI with the student's own free key** (Google Gemini, Groq, OpenRouter or Mistral presets, or any OpenAI-compatible provider on the Mac).
- **Per-message context:** nothing from your records is sent unless you tick it (upcoming work, indicative grades, today's lessons, a subject, grades to verify), and **Preview what is sent** shows the exact text.
- "Ask AI" / "Plan with AI" / "Prepare with AI" entry points in Grades, Grades to verify, Subjects, Assignments, Reports and Timetable. They prefill the question and never send automatically.
- No shared or bundled API key; paid use is never enabled; on iPhone the key is kept in memory only.

### Fixes
- Phone Day view follows the selected week; duplicate Import buttons on an empty timetable; rotation buttons have accessible names; toast stays above the phone tab bar.
- The installer's post-install check now requires schema 4.

## 2.0.0 (2026-12-04)

### Data and upgrade
- The database schema goes from 2 to 3 in place, inside one transaction. The app first writes a verified backup (byte compare + integrity check) to `Backups/pre-migration-schema2-to-3-*.sqlite`.
  - If a step fails, nothing changes.
  - A database from a newer version is refused, never modified.
- Every 1.0 record, ID, relationship, attachment and setting is kept.
  - Existing data becomes one academic year (dates marked for review).
  - Old grades and tasks are marked **unclassified** instead of guessed, with bulk review under Grades → Needs review.
- Full backups (`.mypbackup`): database + attachments + settings with a SHA-256 manifest, plus preview, integrity check and restore. Credentials are never included.
- `scripts/build-mac.sh --install --open` runs a verified backup of the data folder and an upgrade rehearsal on a copy, keeps the previous app, and writes rollback instructions.

### New
- New navigation: Today, Timetable, Tasks & Calendar, Grades, Study, Subjects, and a searchable More list. Pages can be pinned. Analytics is hidden by default. The iPhone layout has bottom tabs and a Quick Add button.
- **Timetable import** (PDF, image, Excel, CSV, Word):
  - text recognition on the device, English and Spanish;
  - side-by-side review with uncertain values highlighted;
  - A/B weeks and day cycles, double/free/study periods, holidays, temporary timetables and versions;
  - assessment highlighting, and current/next lesson.
- **Universal Quick Add** and natural-language dates in English and Spanish, with ambiguity prompts and "next lesson" from the timetable.
- **Classification separate from format.** Formative work is excluded from grades by default, with an optional supporting-evidence rule.
- **School conversion tables:**
  - MYP 1–4 criteria → MYP, MINED, USA and GPA, editable;
  - IBDP half-point table using exact hundredths;
  - cumulative GPA from Grade 9 with no double counting.
- **Report cards:** upload and OCR, then compare official grades with recorded evidence. Differences are shown as possible factors only.
- **Academic years:** periods (interims, semesters, exam season), finish year (backup + read-only archive), and a new-year wizard.
  - MYP → IBDP transition (HL/SL, TOK, EE, CAS, IA) and DP1 → DP2 carry-forward.
  - Subjects with history are archived, not deleted.
  - Past-years library with unlock and Return to current year.
- **Study timers:** stopwatch, countdown and Pomodoro, timestamp-based, with alarm sounds. One session per run, no duplicates. Exam season view.
- **Notifications:** sounds, Snooze and Mark completed actions, upcoming-lesson reminders.
- **Optional accounts and live sync** through your own free Supabase project:
  - row-level security per user;
  - offline queue;
  - both versions kept on conflicts for grades and assessments;
  - first upload only after a preview and confirmation;
  - account-mismatch protection;
  - multi-device timers.
- **iPhone Home Screen app (PWA):** offline after the first visit, with Web Push reminders (needs set-up).
- **Optional cloud AI:** any OpenAI-compatible endpoint, off by default, with disclosure and validation of results.
- **Export for AI:** PDF/Markdown subject packs plus prompts.
- Searchable Settings; GitHub Releases update check (notify only).

### Changed
- Dashboard → Today. Focus → Study → Timer. Revision → Study. Assignments, Calendar and Planner → Tasks & Calendar. Old links and shortcuts still work.

## 1.0.0
First release: an offline macOS app with assignments, calendar, planner, reminders, MYP grades, revision, notes, analytics, focus timer and an optional local AI.
