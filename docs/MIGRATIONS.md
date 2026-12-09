# Database migrations

The local database is a single SQLite file (`myp-student-hub.sqlite` in the app's data folder). Its schema version is stored in the `meta` table. On first launch of a newer version the app:

1. Copies the untouched database to `Backups/pre-migration-schema<old>-to-<new>-<time>.sqlite`, reads it back and checks its size and SQLite integrity. If the copy can't be verified, it stops without changing anything.
2. Runs every step from the old version to the new one in **one transaction**. New tables and columns are added, and existing ones are never dropped. If any step fails, the transaction is rolled back and the file on disk stays byte-identical.
3. Writes the result atomically. Re-opening does not migrate again.

An older app refuses to open a newer database (`NEWER_SCHEMA`) instead of damaging it.

| Schema | Version | Change |
|---|---|---|
| 2 | 1.0.0 | — |
| 3 | 2.0.0 | Academic years. 1.0 records are linked to one year built from the profile (dates marked *Check dates*). Classification becomes **unclassified**, never guessed. |
| 4 | 2.0.1 | Record types (`item_type` derived only from the stored format/type), event status, reminders table. Timetables stay "every week" and years single-week until the student sets up Week A/B. |
| 5 | 2.1.0 | Additive only. New columns: assignments `catch_up`, `original_id`, `end_time`, `catch_up_status`; exams `instructions`, `assignment_id`, `source_resource_id`; events `exam_display`. New table `time_blocks`. New settings `grading.layout` and `calendar`. Index on `assignments.original_id`. **No existing value is rewritten.** The Week A/B date fix is in the logic (`shared/timetable.ts`), so 2.0.1 timetables are read correctly as stored. |
| 6 | 2.2.0 | **Mostly additive.** New columns: years `active_semester_id` and `semester_log`; periods `status`, `display_mode`, `rotation`, `resource_id`, `schedule_items`; exam fields on report entries; `season_id`, `report_id`, `exam_id` and `period_id` links; exams `end_time`; reports `invalid`. New table `achievements`. **New rows:** an active year with no semester gets one "Semester 1" covering the whole year (deterministic id `per-s1-<year id>`, so synced devices create the same record), and the year's first semester is marked active. No record is assigned to a period, no grade or report changes, and no year is moved to Semester 2 by date. 2.1.0 exam-season periods and exam-window events keep their 2.1.0 behaviour: they are labels or overlays and do not replace lessons. |

| 6 | 2.2.1 | **No schema change and no migration.** Opening a 2.2.0 database writes nothing (`tests/migration-v5.test.ts` and the packaged self-test). On first use, three things are corrected or added; none is deleted:
- **Effort awards** that 2.2.0 derived from the GPA are marked revoked (`revoked_at`), with the row and its original date kept.
- **New companion settings keys** (`atlas_best`, `atlas_form`, `nova_form`, `atlas_aura`, `nova_aura`) are written. The 2.2.0 keys `atlas_look` and `nova_look` are never written by 2.2.1, so a 2.2.0 app can still read the settings (checked with the real 2.2.0 code).
- **Cloud:** run `supabase/migrations/20261208000000_v221_hardening.sql` once; it changes no student data. |

| 6 | 2.2.2 | **No local schema change and no migration.** Opening a 2.2.1 or 2.2.0 database writes nothing (packaged self-test on every fixture from 1.0.0 to 2.2.0). The only new settings key is `community.notice_seen`, which is read with its default. |

### Cloud SQL migrations (run in order, in the Supabase SQL editor)

| File | Version | What it does |
|---|---|---|
| `20261203000000_myp_student_hub_v2.sql` | 2.0 | Tables, RLS, sync functions, storage bucket |
| `20261204000000_quotas.sql` | 2.0.1 | Per-account fair-use limits |
| `20261208000000_v221_hardening.sql` | 2.2.1 | Schema version guard, explicit grants |
| `20261208010000_advisor_hardening.sql` | owner | Your Security Advisor fixes (already applied) |
| `20261209000000_v222_security_community.sql` | **2.2.2** | Invitations, rate limits, the build guard, no hard deletes, upload-time storage quota, row caps, `search_path=''`, Community profiles and statistics |
| `20261209010000_account_deletion_fix.sql` | 2.2.2 hotfix | Correct account deletion order and remove dependent usage records |

**Important:** Apply the account deletion hotfix after the 2.2.2 security migration. If the security migration is rerun, apply the hotfix again afterwards.


The 2.2.2 migration is **additive and rerunnable**. It:
- creates objects with `if not exists`;
- replaces functions in place;
- backfills a Community profile for each confirmed account.

It **changes no student record and deletes nothing**. Two behaviours change for existing accounts:
- DELETE on synced records through the API is refused; apps have always sent tombstones, so nothing breaks.
- From then on, sign-ups need an invitation.

`tests/cloud-v222.test.ts` applies it twice on PostgreSQL 16, on top of the earlier migrations with an existing account and record. It checks that the account and record are kept and keep syncing, that confirmed accounts get a profile, and that the verification script passes. Check afterwards with `supabase/verify-cloud.sql`; every row should say `ok`.

**Mixed versions.** A 2.2.1 app can still sync with a 2.2.2 cloud. Its changes carry no build number, so they count as build 0. As a result, a 2.2.1 device **can't overwrite a record that a 2.2.2 device has saved**: it is told to update, and its change stays on that device. Update every device to 2.2.2. The Community needs 2.2.2.

New fields read with their defaults (`catch_up = false`, the others empty), so existing records behave exactly as before.

**Sync with devices still on 2.2.0.** Both versions use schema 6, so they sync with each other, and the cloud version guard (which compares schemas) does not stop a 2.2.0 device. The only 2.2.1-only data is in the companion settings. If a 2.2.0 device saves its settings, those new keys can be lost, and the companion goes back to "current form" with no aura. No study time, grade or achievement is affected. **Going back to 2.2.0 on one Mac** works the same way: 2.2.0 opens the database (checked); the effort awards stay marked revoked; the 2.2.1 companion choices may be dropped when 2.2.0 saves settings. Update every device.

**Sync with devices still on 2.1.0.** This works like the 2.0.1 case below. A 2.1.0 device stops downloading when it sees a schema-6 row. If it edits a record that 2.2.0 gave new fields (a semester's status, an exam season's display), its upload can drop those fields. **Update every device.** The `achievements` table syncs like any other. Its ids are stable (`ach-<key>`), so two devices record one unlock, not two. This was reasoned from the code, not tested against a live project.

**Sync with devices still on 2.0.1.** The cloud code is unchanged; the new fields and the `time_blocks` table sync like any other record. Every synced row carries its schema version. A device still on 2.0.1 therefore stops downloading as soon as it sees a schema-5 row, and shows "Another device uses a newer version… Update this app". It does still upload its own edits before it stops. If such a device edits a record that 2.1.0 has given new fields (a catch-up's link to its original, an exam session's display choice), its upload can drop those fields. **Update every device** (each Mac, and the hosted iPhone web build if you use one) before relying on them. This mixed-version case was reasoned from the code, not tested against a live project.

## Tests
- `tests/migration.test.ts`: from a real 1.0.0 database.
- `tests/migration-v2.test.ts`: from a real 2.0.0 database (`tests/fixtures/v2.0.0-data`).
- `tests/migration-v3.test.ts`: from a real 2.0.1 database (`tests/fixtures/v2.0.1-data`, written by the unchanged 2.0.1 code).
- `tests/migration-v4.test.ts`: from a real, populated 2.1.0 database (`tests/fixtures/v2.1.0-data`, written by the unchanged 2.1.0 code; generator in `GENERATOR-2.1.0.ts.txt`). It holds an active IBDP year with semesters and an interim, assessments inside and outside periods, a confirmed grade check, an interim report, an archived past year with a report, a legacy exam window, a legacy season label, an exam, focus logs (with a break and a manual log), completed and cancelled study sessions, a catch-up and a time block. It checks:
  - byte-for-byte preservation and a verified `pre-migration-schema5-to-6` backup;
  - Semester 1 active and Semester 2 not started;
  - no `period_id` changed and report kinds kept;
  - legacy exam data behaves as in 2.1.0;
  - achievements are derived and dated as historical;
  - idempotency, and a failed save leaving the file untouched.

- `tests/migration-v5.test.ts`: from a real, populated 2.2.0 database (`tests/fixtures/v2.2.0-data`, written by the unchanged 2.2.0 code at commit `21eb99b`; generator in `GENERATOR-2.2.0.ts.txt`). It holds about 32 h of study, a verified Semester 1 report with effort grades, an exam season, an exam report, 2.2.0 companion settings and the 16 achievements 2.2.0 stored. It checks:
  - nothing is written on open;
  - the 2.2.0 settings are kept;
  - Atlas and Nova are placed on the new tables (Nova from grades only);
  - the three GPA-based effort awards are corrected without deleting anything;
  - settings stay readable by 2.2.0.

- `tests/cloud-v222.test.ts`: the 2.2.2 cloud migration on PostgreSQL 16 (rerun, invitations, guards, storage, Community, deletion).
- `tests/companions-v222.test.ts`: every Atlas and Nova evolution with synthetic data.

Each checks that every row and column value is kept byte-for-byte, that the pre-migration backup equals the original, and that a failed save leaves the original file byte-identical.
