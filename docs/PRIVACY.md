# Privacy (2.2.2)

This page covers what Student Hub keeps, where it keeps it, and who can see it. It focuses on the **Community** added in 2.2.2.

## Where your data is

- **On your device:** everything you enter (timetable, tasks, grades, reports, notes, files, study sessions). It stays there and works offline.
- **In the shared cloud**, only if you sign in and sync: a copy of your records and files, in the school group's Supabase project.
  - The database itself (Row Level Security), not only the app, makes sure your records and files can be read and changed only by your account.
  - **The person who runs the project (the owner) can technically read the database through the Supabase dashboard.** Data is encrypted in transit and at rest, but not end-to-end.
- **Sign-in on a Mac:** stored encrypted with the macOS Keychain. If the Keychain can't be used, the session is kept in memory only and you sign in again next time. It is never written to disk unencrypted.

## The Community: what other students see

Every confirmed account is listed **automatically**. Only people the owner invited can create an account, so the Community is limited to that group. To see it you must be signed in.

| Shown to other members | Never shown |
|---|---|
| Your **username**. It starts as `scholar-` plus 6 characters derived from your internal account id, until you choose one; your real name and email are not used. | Email address |
| Your **equipped Atlas companion** (form and aura), only if statistics sharing is enabled | Grades, MYP levels, GPA, averages |
| **Study hours**: this week, this month and all time, only if statistics sharing is enabled | Report cards, reports, exam results |
| Your **number of achievements**, only if statistics sharing is enabled | Assignments, tasks, notes, timetable, files |
| Your **Nova** companion, form and board, **only if you turn on "Share Nova"** (off by default). Nova's form follows your official average, so it says something about your grades. | Your study sessions themselves, subjects, times |
| Your position on each board, and whether you hid your statistics | Your time zone, devices, sign-in details |

**Choices**, in Community → Privacy:
- **Hide my statistics.** Statistics are private by default. You stay listed with your username, but your study hours, Atlas form and achievements are hidden unless you enable sharing. Others see "statistics hidden".
- **Share Nova:** off by default; turn it on separately.
- **Username:** 3–20 letters, digits, `_`, `.` or `-`. Each username belongs to one account.

Achievements that reveal grades (academic and effort awards) count on the achievements board only when Share Nova is on.

The visibility rules are shown when you create an account and once in the app (Today) before you first open the Community.

**Nobody can change another student's profile or rank.** Profiles and statistics are not readable or writable directly. All access goes through three functions that act only on the signed-in account and return only the fields above. This was tested with two accounts on the real SQL.

## How study hours are counted, and what can't be verified

The server computes hours from your **synced** focus sessions and study sessions:
- Breaks, unfinished and deleted sessions don't count.
- Overlapping sessions (for example the same hour recorded on two devices) count **once**.
- A single session counts at most 16 h.
- For the boards, at most **10 h per day** counts, so a mistaken or inflated entry can't take over a board.
- Weeks and months follow your own time zone.

**What isn't verified:** the app records study time on your device. A determined person could enter time they didn't study, and no server can prove it. Treat the boards as friendly motivation, not as evidence.

The same applies to the other boards:
- The **Nova form** is published by your app from your grades on the device. The server only checks that the number is a valid form; it can't check your grades.
- The **achievements** count comes from the achievement records your app syncs. The server counts them but can't re-prove them.
- The **Atlas form** and the Galactic Ascension score follow from the server-computed hours (and, if shared, the Nova form). The 10-hours-a-day cap limits the effect of a mistake or an exaggeration, but it is not a guarantee.

## Healthy use

The Community and companions are free, and nothing can be bought. Nothing is taken away for a missed day, and there are no streak penalties or notifications pushing you to study more. The daily cap also means studying beyond 10 hours a day earns nothing on the boards.

## Updates and network use

The Community loads when you open it and is cached for 5 minutes. There is no background polling. Your own numbers change only after your sessions sync.

## Deleting your account

Account & Sync → **Delete account** removes:
- your account and all your synced records;
- your files;
- your Community profile and statistics;
- your rate-limit counters.

Your data on each device stays until you remove it there.

If you joined with an invitation, the owner's invitation list keeps a record that the code was used: an internal account id, without your email or name.

## Owner checklist

- Tell friends plainly that you, as owner, can read the cloud data.
- Students under the minimum age for online services in your country need a parent or guardian's OK.
- Never share the `service_role`/secret key, the database password, the SMTP key or VAPID private keys.
