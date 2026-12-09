# MYP Student Hub 2.2.2

A free academic companion for IB students, from MYP Year 5 (Grade 10) through the IB Diploma. It is a macOS desktop app that also works on iPhone as a Home Screen web app. It covers timetable, tasks and calendar, grades with your school's conversion tables, study timers, report cards, academic years and optional sync between devices.

- **Free.** Every part uses free software or a free tier. No subscriptions, credit cards, paid APIs or Apple Developer membership.
- **Local first.** Without an account everything stays on your Mac. Sync is optional: a shared free cloud set up once by whoever distributes the app (friends just create an account), or your own Supabase project.
- **Your data is safe across the upgrade.** 2.2.2 opens 2.2.1 and 2.2.0 data unchanged and upgrades 2.1.0, 2.0.1, 2.0.0 and 1.0 data in place. Before changing anything it writes a verified backup, and if any step fails it leaves the data untouched.

Stack: Electron 45 · React 18 · TypeScript · Vite · Tailwind CSS · SQLite (sql.js/WebAssembly) · Tesseract.js (local OCR) · Supabase (optional sync).

| Document | For |
|---|---|
| [docs/USER-GUIDE.md](docs/USER-GUIDE.md) | Using the app, including where 1.0 features moved |
| [docs/OWNER-SETUP.md](docs/OWNER-SETUP.md) | One-time shared cloud for ~30 friends (Supabase + Brevo, free), building with it, hosting the iPhone app |
| [docs/CLOUD-SETUP.md](docs/CLOUD-SETUP.md) | Advanced: your own private project; push reminders |
| [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) | Problems and recovery |
| [docs/STATUS.md](docs/STATUS.md) | What has been tested and what has not |
| [docs/ACHIEVEMENTS.md](docs/ACHIEVEMENTS.md) | Companion forms and the 36 achievements, with their exact rules |
| [docs/RELEASES.md](docs/RELEASES.md) | Publishing signed updates (GitHub Releases, Cloudflare Pages), rollback |
| [docs/MIGRATIONS.md](docs/MIGRATIONS.md) | Database versions, what each upgrade changes, sync with older devices |
| [SECURITY.md](SECURITY.md) · [CHANGELOG.md](CHANGELOG.md) | Security model · changes |

---

## 1. Upgrade from 2.2.0, 2.1.0, 2.0.1, 2.0.0 or 1.0 (or install) on your Mac

You need macOS 12 or newer (Apple Silicon or Intel), about 4 GB of free disk space, Apple's free Command Line Tools and Node.js 20 or newer.

```bash
xcode-select --install
```

```bash
brew install node@22
```

(Or use the Node.js LTS installer from <https://nodejs.org>.)

From the project folder:

```bash
./scripts/build-mac.sh --install --open
```

The script works in this order and **stops at the first problem without installing anything**:

1. Checks your Mac (`scripts/check-mac.sh`).
2. Installs dependencies (`npm ci`) and runs all automated tests. Any failure stops it.
3. Builds and packages the app, then checks its code signature. The signature is a free "ad-hoc" one.
4. Runs the packaged app's self-test on an empty test profile.
5. Quits the running app (if open) so the database is not being written.
6. **Backs up your whole data folder** with `ditto` to `~/Documents/MYP Student Hub Backups/before-2.2.2-<date>/`. It then verifies every file by SHA-256 and runs SQLite's integrity check on the database.
7. **Rehearses the upgrade on a copy of your data.** The new app opens the copy in self-test mode and the script checks that every table kept every row. Your real data folder is checked to be byte-for-byte unchanged.
8. Writes `HOW-TO-GO-BACK.txt` into the backup folder.
9. Asks before replacing the app (`--yes` skips the question). The old app is **moved into the backup folder**, not deleted.
10. Installs to `/Applications`. With `--open`, it opens the app and confirms your data was upgraded (schema 6, integrity ok).

Without `--install` the script only builds and verifies, and touches neither `/Applications` nor your data. `--both` also builds for the other chip.

When 2.2.2 opens data from before 2.2.0 for the first time, it also keeps its own verified copy in `…/MYP Student Hub/Backups/pre-migration-schema5-to-6-<time>.sqlite` (from 2.1.0), `…schema4-to-6…` (from 2.0.1), `…schema3-to-6…` (from 2.0.0) or `…schema2-to-6…` (from 1.0). The 2.1.0 → 2.2.0 upgrade changes no grade, report, classification or timetable. It assigns no record to a semester and never starts Semester 2. Its only new rows are a "Semester 1" for an active year that had none, and that semester marked as current. 2.2.0 → 2.2.1 has no database migration; it only corrects the effort awards 2.2.0 derived from the GPA (kept, marked revoked) and adds new companion settings. 2.2.1 → 2.2.2 has no database migration either. Details: [MIGRATIONS](docs/MIGRATIONS.md).

### First launch of an app copied from another Mac

A locally built app isn't quarantined. A copied or downloaded one is blocked once by Gatekeeper, because notarization needs a paid Apple account.

- **macOS 15 and later:** try to open it and click **Done**. Then go to **System Settings → Privacy & Security** and click **Open Anyway**.
- **macOS 12–14:** Control-click the app, choose **Open**, then **Open** again.

### Going back to 2.0.1 (or earlier)

Follow `HOW-TO-GO-BACK.txt` in the backup folder (`before-2.2.2-<date>`). An older version refuses to open a newer database rather than damaging it, so going back means restoring both the old app and the data copy. Anything entered after upgrading stays in the folder you move aside. See [TROUBLESHOOTING](docs/TROUBLESHOOTING.md#going-back-to-an-earlier-version).

---

## 2. Where your data lives

| What | Location |
|---|---|
| Database (same file as 1.0) | `~/Library/Application Support/MYP Student Hub/myp-student-hub.sqlite` |
| Last-known-good copy | `…/myp-student-hub.sqlite.prev` |
| Attachments (PDFs, timetable originals, report cards) | `…/MYP Student Hub/Resources/` |
| In-app backups (pre-migration, automatic, manual, safety) | `…/MYP Student Hub/Backups/` |
| Encrypted sign-in session and optional AI key | `…/secure-store.bin`, encrypted with the macOS Keychain |
| Installer backups | `~/Documents/MYP Student Hub Backups/` |

The app identity is unchanged from 1.0 (bundle id `org.mypstudenthub.app`, name "MYP Student Hub"), so 2.0 uses the same folder.

Every save is atomic: the app writes a temporary file, flushes it to disk and renames it into place. The database is SQLite running inside the app (sql.js), so there are no `-wal`/`-shm` side files to lose.

**Backup & Restore** in the app makes full backups: a `.mypbackup` zip with a SHA-256 manifest. A full backup contains the database, attachments and settings. It never contains your password, sign-in tokens or API keys. You can preview a backup, check its integrity and restore it. A safety backup of your current data is always made before a restore.

---

## 3. What's in 2.2.2

**New in 2.2.2** (details in [CHANGELOG](CHANGELOG.md); owner steps in [UPGRADE-2.2.2](docs/UPGRADE-2.2.2.md)):
- **Community & leaderboards:**
  - every member, with their username and companion;
  - weekly, monthly and all-time study hours, Atlas, Nova (opt-in), Galactic Ascension and achievements;
  - podiums and rank effects.

  Emails, grades and records are never shown ([PRIVACY](docs/PRIVACY.md)).
- **Invitation-only accounts:** new sign-ups need a code from the owner.
- **Keychain fix:** a denied or failed Keychain no longer breaks sign-in. The session stays in memory, and *Try the Keychain again* is offered.
- **Sync:**
  - default settings never cause conflicts;
  - conflicts are shown field by field, with the device name;
  - document uploads have their own status;
  - Verify cloud copy checks documents too.
- **iPhone:** compact companions, landscape support, safe areas and larger touch targets.
- **Companions:**
  - the Expand view's X works on the Mac again;
  - higher forms have their own emblems.
- **Security:** an outdated app can't overwrite newer records; rate limits; storage quotas checked at upload; Electron hardening; a release gate.

**New in 2.2.1** (details in [CHANGELOG](CHANGELOG.md)):
- **Security:**
  - zero `npm audit` findings;
  - Electron fuses;
  - a cloud hardening migration, so an older app can't overwrite newer data.
- **Accounts:** a welcome screen with create account, 6-digit email verification, sign-in, forgot password, or continue on this device only.
- **Effort awards** use the average effort grade, never the GPA.
- **Companions redesigned:**
  - Atlas, a dragon with 26 forms by study hours;
  - Nova, a phoenix with 11 forms by verified grades;
  - a cinematic evolution, a larger Today panel and a full collection with auras, colours and accessories, all free.
- **Signed updates:**
  - Mac: from GitHub Releases, with a verified backup first and no Gatekeeper bypass;
  - web: a "Reload to update" banner that never swaps code under an open page.

**New in 2.2.0** (details in [CHANGELOG](CHANGELOG.md)):
- the empty academic period selector is fixed at its root;
- Grades has three areas: GPA Overview with a progression graph from official reports, Current Semester with criterion cards, and Academic Years with an annual summary;
- Semester 2 starts only through a manual wizard, which can be undone;
- exam seasons imported on the Timetable page replace lessons and pause Week A/B, without changing the A/B timetables;
- exam reports are linked to exams and semesters without double counting;
- Reports are grouped by year and semester;
- optional companions (Atlas for study time, Nova for official averages) and 36 achievements, listed in [docs/ACHIEVEMENTS.md](docs/ACHIEVEMENTS.md).

**New in 2.1.0** (details in [CHANGELOG](CHANGELOG.md)): the Week A/B date bug is fixed at its root; simpler timetable setup and a week bar; exam timetable import; catch-up assessments that never count twice; personal time blocks and calendar hours respected by the planner; Classic grade layout (removed in 2.2.0); grade import from screenshots; previous academic years with report history and cumulative GPA; Stop Alarm everywhere the alarm can ring.

**New in 2.0.1** (details in [CHANGELOG](CHANGELOG.md)): Grades to verify (decimal averages and one-point-below-boundary alerts, amber, never official); Week A/B timetables with a neutral design and date-specific highlights; click any period to schedule; separate tasks, meetings, events and reminders that never affect grades; a shared cloud where friends just create an account; and the AI Assistant in the main navigation with per-message context and a preview of what is sent.

| Area | Summary |
|---|---|
| **Navigation** | Sidebar with Today, Timetable, Tasks & Calendar, Grades, AI Assistant, Study, Subjects, plus a searchable **More** list. Analytics is hidden until you open it. On iPhone the app uses bottom tabs with a Quick Add button. |
| **Today** | Current and next lesson, today's timetable, deadlines, summative assessments, assignments and events. Optional widgets. |
| **Timetable** | Import a PDF, image, Excel, CSV or Word file. Text is recognised on your Mac (Tesseract, English and Spanish). The review step shows the original side by side with the result and highlights uncertain cells. Supports A/B weeks, day cycles, double, free and study periods, breaks, holidays, temporary timetables and versions. Lessons with assessments are colour-highlighted. Shows current and next lesson. |
| **Quick Add** (⌘N) | Assessment, assignment, learning experience, grade, event, meeting, study session or reminder. Dates take quick chips or plain language ("next Tuesday", "el viernes") and always show the resolved date. "Next lesson" uses your timetable. |
| **Classification** | Summative, formative, learning experience or unclassified, kept separate from the format (test, essay, lab…). Formative results never count toward grades unless you allow them as supporting evidence. |
| **Grades** | Your school's **exact MYP conversion table**: the 1–4 criteria columns and MINED, USA letter and GPA, editable. A total of zero shows "undefined". The **IBDP half-point table** is decimal-safe. Predictions are explained, with a method you choose. **Cumulative GPA** runs from Grade 9 with no double counting. |
| **Report cards** | Upload a report card (OCR). The app compares the official grades with your recorded evidence. Possible reasons for differences are shown as possibilities, never as facts. Recorded grades are never changed. |
| **Academic years** | Academic periods: interims, semesters and an exam season. **Finish year** creates a verified backup and then archives the year read-only; nothing is deleted. **Start new year** opens a setup wizard that copies subjects and resources selectively. Covers the MYP → IBDP transition (HL/SL, TOK, EE, CAS, IA) and DP1 → DP2 carry-forward. A library holds past years with "Return to current year". |
| **Study** | Stopwatch, countdown and Pomodoro timers based on timestamps, accurate through sleep and restarts, with alarm sounds. One session is saved per run, never duplicated. Also spaced-repetition flashcards, quizzes and exam revision (from 1.0). |
| **Notifications** | Native macOS notifications with sound, Snooze and Mark completed. Upcoming-lesson reminders. Web Push on iPhone needs the optional cloud setup. |
| **Accounts & sync** (optional) | Email and password on the shared Student Hub cloud (if the build includes one) or your own free Supabase project (Account → Advanced). Fair-use limits per account; a full account never loses data. Row-level security isolates each user. Changes from other devices arrive live. Works offline with a queue. On conflicting edits of grades and assessments **both versions are kept** for you to choose. Uploading local data requires an explicit preview and confirmation, and data is never merged into a different account. |
| **iPhone** | The same app as a Home Screen web app (PWA). It works offline after the first visit and stores data on the phone. |
| **AI Assistant** | Offline rule-based answers always; Local AI via Ollama on the Mac; or a cloud model with **your own free key** (Gemini, Groq, OpenRouter, Mistral presets). Saved conversations. Nothing from your records is sent unless you tick it, with a preview of the exact text. "Ask AI" buttons in Grades, Subjects, Assignments, Reports and Timetable never send automatically. **Export for AI** makes PDF or Markdown subject packs plus prompts for StudyLab-style tools. |
| **Updates** | Optional check against a GitHub repository's Releases. It only tells you about a new version and never downloads or installs anything. |

### Keyboard shortcuts

| Action | Shortcut |
|---|---|
| Quick Add | ⌘N |
| Search & commands | ⌘K |
| New note / event / study session / grade | ⌘⇧N / ⌘⇧E / ⌘⇧S / ⌘⇧G |
| Full backup now | ⌘⇧B |
| Today … Academic History | ⌘1 … ⌘9 |
| Settings | ⌘, |
| Toggle sidebar | ⌘\ |
| Study timer start/pause | Space (on Study) |

---

## 4. Reminders: what to expect

- **Mac:** reminders are delivered while the app is running. Closing the window keeps it in the menu bar by default. If the app was fully quit, missed reminders are collected into one summary at the next launch. **Launch at login** is opt-in.
- **iPhone:** reminders while the web app is closed need the free Web Push setup in [CLOUD-SETUP](docs/CLOUD-SETUP.md). They also need iOS 16.4 or later and the app added to the Home Screen.

---

## 5. Development

```bash
npm ci
```

| Command | What it does |
|---|---|
| `npm run dev` | Desktop app with hot reload |
| `npm test` | Unit and integration tests: migration from a real 1.0 database, every grade conversion, OCR import, years, timers, sync, cloud security. The cloud and sync tests need a local PostgreSQL 16 and are skipped otherwise. |
| `npm run build` | Typecheck, renderer and Electron main |
| `npm run test:e2e` | Drives the real Electron app (30 checks). On Linux, run it under `xvfb-run -a`. Set `MYP_E2E_EXECUTABLE=<packaged binary>` to test a packaged build. |
| `npm run build:web` / `npm run test:web` | iPhone/web build into `dist-web/` / its end-to-end test in an emulated iPhone viewport (12 checks, including a service-worker update) |
| `xvfb-run -a npm run test:e2e:cloud` | Two Macs and two students against a local fake of Supabase Auth on the real SQL migrations (9 steps; needs PostgreSQL 16) |
| `npm run release:keygen` / `npm run release:manifest` | Update-signing key pair / signed `latest.json` for a GitHub release ([RELEASES](docs/RELEASES.md)) |
| `npm run dist:mac` | `.dmg` + `.zip` for both chips (on a Mac) |
| `node scripts/verify-data.mjs inspect <db>` | Read-only integrity and row-count check of a database file |

**Version history.** The source archive contains `myp-student-hub.git.bundle`, the full git history. To get a working repository: `git clone myp-student-hub.git.bundle myp-student-hub-history`.

Project layout: `shared/` holds the platform-neutral logic and database core used by both Mac and web. `electron/` holds the main process, Keychain, backups, scheduler and IPC. `src/` holds the React UI and the web platform layer (`src/platform/web.ts`). `supabase/` holds the cloud schema, RLS policies and the reminder edge function. `web/sw.js` is the service worker.

## License

MIT. OCR language data: tessdata_best via @tesseract.js-data, integer-quantised (Apache 2.0).

## Screenshots

Taken automatically by the end-to-end tests, using made-up data.

| | |
|---|---|
| ![Timetable: Week A, Mon 7 – Fri 11 Dec](docs/screenshots/06b-timetable-week-ab.png) | ![Quick Add: catch-up assessment](docs/screenshots/13-catch-up-quick-add.png) |
| ![Calendar: catch-up at 11:40 and a time block](docs/screenshots/14-calendar-time-block.png) | ![Grades: Classic layout](docs/screenshots/15-grades-classic.png) |
| ![Grades to verify](docs/screenshots/08a-grades-to-verify.png) | ![Timetable: meetings at break and after school](docs/screenshots/07b-timetable-overlays.png) |
| ![AI Assistant: preview of what is sent](docs/screenshots/09a-ai-assistant-preview.png) | ![Tasks & Calendar: meetings](docs/screenshots/07c-tasks-meetings.png) |
| ![iPhone: Account](docs/screenshots/web-05-account-iphone.png) | ![iPhone: Week A/B](docs/screenshots/web-03b-week-ab-iphone.png) |
| ![Community: weekly leaderboard (2.2.2)](docs/screenshots/25-community-leaderboard.png) | ![Community: members, no emails (2.2.2)](docs/screenshots/26-community-members.png) |
| ![iPhone: compact companions (2.2.2)](docs/screenshots/web-06-companions-iphone.png) | ![iPhone: landscape (2.2.2)](docs/screenshots/web-10-today-landscape-iphone.png) |
| ![Today](docs/screenshots/02-today.png) | ![Timetable](docs/screenshots/06-timetable.png) |
| ![Timetable import review](docs/screenshots/05-timetable-review.png) | ![Grade entry with live conversion](docs/screenshots/04-grade-entry.png) |
| ![Report analysis](docs/screenshots/09-report-analysis.png) | ![Past year, read-only](docs/screenshots/11-past-year.png) |
| ![iPhone: Today](docs/screenshots/web-01-today-iphone.png) | ![iPhone: Quick Add grade](docs/screenshots/web-02-quick-grade-iphone.png) |
