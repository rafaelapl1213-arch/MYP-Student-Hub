# Troubleshooting and recovery

## Installing

| Problem | What to do |
|---|---|
| `build-mac.sh` stops at **check** | Install what it lists: `xcode-select --install`, Node.js 20+. |
| Stops at **tests** | Don't work around it: a failing test means the build isn't safe to install. Your installed app and data are untouched. Save the output and report it. (On a Mac, 18 cloud tests are *skipped* unless PostgreSQL 16 is installed. Skipped is normal; failed is not.) |
| Stops at **upgrade rehearsal** | The new version was tried on a *copy* of your data and something didn't match. Nothing was installed and your data is unchanged. The details are in `~/Documents/MYP Student Hub Backups/before-<version>-…/upgrade-rehearsal-check.json`. |
| "is still running" | Quit from the menu-bar icon → **Quit** (closing the window keeps it running), then run the script again. |
| `npm ci` fails with network errors | Retry. It needs the internet once to download dependencies. |
| Gatekeeper blocks the app | See README → *First launch of an app copied from another Mac*. |
| A Keychain prompt asks to allow "MYP Student Hub Safe Storage" | The rebuilt app has a new ad-hoc signature, so macOS asks once. Choose **Always Allow**. It's used only for your sign-in session and an optional AI key. |

## Data

| Problem | What to do |
|---|---|
| "could not open its data" at startup | Your data was not changed. The dialog names the backups folder. If it says *newer version*, install that version again. |
| Records look missing after upgrading | Check the **year switcher** at the top of the sidebar. A past year's records only show while you view that year. Also check **Grades → Needs review**. Every migrated record is kept (the installer counted them). |
| The database was damaged (crash, full disk) | The app recovers from `myp-student-hub.sqlite.prev` automatically and tells you. You can also restore any backup from **Backup & Restore**. |
| Disk full | The app keeps the last good copy and refuses to write a partial file. Free space, then reopen. |

Check any database file read-only:

```bash
node scripts/verify-data.mjs inspect "$HOME/Library/Application Support/MYP Student Hub/myp-student-hub.sqlite"
```

## Going back to an earlier version

1. Quit MYP Student Hub (menu-bar icon → Quit).
2. Open the folder `~/Documents/MYP Student Hub Backups/before-<version>-<date>/` (e.g. `before-2.2.1-…` to return to 2.2.0) and follow `HOW-TO-GO-BACK.txt`. In short:
   - Put the old app (kept in that folder) back in Applications.
   - Move the 2.0 data folder aside.
   - Copy `data/` back to `~/Library/Application Support/MYP Student Hub`.
3. Open the app.

2.2.0 and 2.2.1 share schema 6, so 2.2.0 can open 2.2.1 data; your 2.2.1 companion choices (equipped form, aura) may be reset, and effort awards stay marked revoked. Otherwise an older version can't read data saved by a newer one (2.1.0 refuses schema 6; 2.0.1 refuses schema 5; 2.0.0 refuses schema 4+; 1.0 refuses schema 3+). It refuses to open it rather than damaging it, which is why the data copy is restored too. Anything entered after upgrading stays in the folder you moved aside.

The app also keeps `Backups/pre-migration-schema5-to-6-<time>.sqlite` (2.1.0 data), `pre-migration-schema4-to-…` (2.0.1 data), `pre-migration-schema3-to-…` (2.0.0 data) or `pre-migration-schema2-to-…` (1.0 data). It is a verified copy of the database made by the app itself just before upgrading.

## Timetable import

- **Cells read wrongly.** Fix them in the review table; highlighted cells are the uncertain ones. A sharper screenshot (zoom in before capturing) helps more than anything else.
- **No grid found.** Pages without visible lines are read from the text layout instead. Check the column split in the review.
- **Spreadsheet or CSV.** These skip OCR entirely and are exact.

## Sync

| Symptom | Cause / fix |
|---|---|
| Sync shows *offline* or an error for days | Free Supabase projects pause after about a week without use. Open the Supabase dashboard → **Restore project**. Local changes are queued and upload afterwards. |
| "Update required" | Another device runs a newer version with a newer data format. Update this device; nothing is lost. |
| "This device is linked to a different account" | The app refuses to mix two people's data. Sign out and sign in with the account this device was linked to. To switch accounts, use Account & Sync → **Back up and switch account**. |
| A conflict appears | Two devices changed the same grade or assessment while offline. Choose a version in Account & Sync → Conflicts. Both were kept. |
| iPhone reminders don't arrive | They need iOS 16.4+, the app opened from the Home Screen, notifications allowed for it, and the push set-up in CLOUD-SETUP §4. The function logs are in Supabase → Edge Functions. |

## Notifications on the Mac

**System Settings → Notifications → MYP Student Hub** controls alerts and sound. **Settings → Notifications → Send test notification** shows one immediately. Reminders need the app running. Closing the window keeps it running in the menu bar.

## Companions and updates (2.2.1)

- **My companion has a different name after updating.** 2.2.1 has new companion forms, so your form names changed. Your hours and grades didn't change; see [ACHIEVEMENTS.md](ACHIEVEMENTS.md).
- **My Effort award shows as revoked.** 2.2.0 awarded effort medals from the GPA by mistake. They now use your average effort grade (3.6 / 3.8 / 4.0 out of 4). The award stays listed and comes back with its original date if your effort grades qualify.
- **The evolution doesn't play.** It plays once, on Today, when the app is open. Replay it from My Collection → Companions. With Animations off or Reduce motion on, you see a still reveal.
- **"This build has no update signing key…" or "No GitHub repository is set for updates."** The person who distributes the app hasn't set up signed GitHub releases yet ([RELEASES.md](RELEASES.md)). Get the new version from them directly.
- **The update was refused (signature, checksum, or host).** Nothing was installed and your data was not changed. Don't install a file from elsewhere; tell the distributor.
- **iPhone/web: "A new version is ready" doesn't go away.** Tap **Reload to update**. If it keeps coming back, close every tab or Home Screen window of the app and open it again.

## Grades, semesters and exams (2.2.0)

- **Semester 2 hasn't started although the date has passed.** This is intended: Semester 2 never starts by date. Open Grades → Current Semester → **Start Semester 2**.
- **I started Semester 2 by mistake.** Use **Undo semester start**, next to the semester title. Dates, statuses and every record moved by the switch return to where they were.
- **The period selector of an assessment is empty or shows "Set up semesters".** The year has no periods. Set them up in Academic History. Upgraded years already have "Semester 1".
- **An old "End-of-year examinations" season doesn't change my timetable.** Seasons created by 2.1.0 are labels only. Import the exam timetable on the Timetable page (**Import Exam Timetable**) to get exam days that replace lessons.
- **Exam days still show lessons.** In the season's **Edit** settings, set display to *replace lessons*. *Alongside* keeps lessons visible on purpose.
- **Week A/B is off after an exam season.** Check the season's rotation setting. *Interrupted* means fully paused exam weeks don't advance Week A/B. *Continues* keeps alternating through the season. "This week should actually be Week A/B" corrects it from this week on.
- **An exam result counts twice.** It shouldn't. Each result is linked to one assessment, and an existing manual record is linked rather than duplicated. Open the exam report and set that result's *For the semester* option to **Link to my existing record** or **Official result only**. If it still happens, it is a bug: keep the report and the assessment for diagnosis.

## Companions and achievements

- **Atlas didn't grow after a study session.** Only completed time counts. Breaks, cancelled sessions and time overlapping other study are excluded, and the widget updates within a second of saving.
- **Nova didn't change after I entered grades.** Nova changes only with a verified official semester (or annual) report. The estimate is shown as a preview.
- **An achievement disappeared.** A correction made its rule no longer true, so it was revoked. If it is earned again it keeps its original date.
- **Turn it all off:** Settings → Appearance → Companions & achievements. Progress keeps being recorded.

## Account, Keychain and Community (2.2.2)

- **"Invitation code not accepted."** Codes are single-use and expire. Ask the owner for a new one; capitals, spaces and dashes don't matter. Existing accounts never need a code.
- **Account & Sync says your sign-in is "kept in memory only".** macOS refused or cancelled Keychain access, or the Keychain is locked. Click **Try the Keychain again** and choose **Always Allow**. Your session works in the meantime. Nothing is saved unencrypted.
- **"Update required" when syncing.** Another device saved that record with a newer Student Hub. Update this device; your change stays on it until then.
- **"Sign in to join the Community."** The Community needs a signed-in, confirmed account with sync on.
- **My hours on the board are lower than in My Collection.** The boards count at most 10 h a day, and only sessions that have synced. My Collection counts everything on this device.
- **A document says "not uploaded".** Account & Sync → Documents shows why: missing from the device, over 20 MB, or the account's storage allowance is full.
