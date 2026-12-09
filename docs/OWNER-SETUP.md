# One-time cloud setup for the person who shares the app (owner guide)

Student Hub (2.0.1 and later) can ship with a **built-in shared cloud**. You set it up once, build the app, and give it to friends. They only **create an account** with the invitation code you give them (2.2.2) — no Supabase, no keys, no setup.

> **Honest status.** Everything here was built and tested locally:
> - the SQL migrations, Row Level Security, quotas and the sync protocol were tested on a real PostgreSQL 16 server;
> - the app, the build config and the Account screens were tested in Electron and in a phone-sized browser.
>
> **Not** tested: a live Supabase project, real emails (Brevo/SMTP), a hosted web app, or a real iPhone. Nothing has been deployed for you. Do the "Check" step after each part.

Without this setup the app still works fully on each device. The Account page then honestly says **Local only**.

---

## What you need (all free, no credit card)

| Service | Free allowance (checked December 2026, can change) | Used for |
|---|---|---|
| [Supabase](https://supabase.com/pricing) Free | 2 projects, 500 MB database, 1 GB files, 50,000 monthly active users | accounts, sync, private files |
| [Brevo](https://www.brevo.com/pricing/) Free | 300 emails/day | sign-up and password-reset emails |
| [Cloudflare Pages](https://pages.cloudflare.com/) or GitHub Pages | static hosting | the iPhone web app |

**Why Brevo (custom SMTP) is required.** Supabase's built-in email is a test service. It sends about **2 emails per hour**, and only to members of your Supabase team ([Supabase docs: custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)). With 30 friends, sign-ups would fail. Resend also works (100/day, needs your own domain); Brevo works with a single verified sender address.

### Sizing for about 30 students

The 2.0.1 migration gives each account a fair-use allowance: **30,000 records, 12 MB of record data, and 30 MB of files**. For 30 accounts that is at most about 360 MB of database and 900 MB of files, so it stays inside the free plan.

A full account only stops **new** uploads. Nothing is deleted, edits still sync, and the student sees "Cloud space full". You can raise one person's limit (step 14).

---

## Steps

### Supabase project

1. Sign up at <https://supabase.com>. Click **New project**, pick a region near your school and a strong database password. Keep the password in your own password manager. **It never goes in the app.**
2. **SQL Editor → New query.** Paste `supabase/migrations/20261203000000_myp_student_hub_v2.sql` and click **Run**.
3. In a new query, paste `supabase/migrations/20261204000000_quotas.sql` and click **Run**. Both files can be run again safely.
4. **Check:** run `select public.account_quota(gen_random_uuid());` as the dashboard user. It should return `(30000,12582912,31457280)`.

### Accounts and email

5. **Authentication → Sign In / Providers → Email:**
   - keep **Enable email provider** on;
   - keep **Confirm email** on;
   - set **Minimum password length** to 10 (the app also requires 10).
6. **Brevo:** create a free account and verify a **sender** (your own email address is fine). Open **SMTP & API → SMTP** and generate an **SMTP key**. This is a secret: it goes **only** into Supabase, never into the app, the repository or a chat.
7. **Supabase → Authentication → Emails → SMTP Settings:** enable custom SMTP.
   - Host `smtp-relay.brevo.com`, port `587`.
   - Username: your Brevo SMTP login.
   - Password: the SMTP key from step 6.
   - Sender email: the verified sender. Sender name: `Student Hub`.
   - Then open **Authentication → Rate Limits** and set *emails per hour* to about 30.
8. **Email templates** (Authentication → Emails → Templates). The app finishes password resets and confirmations with a **6-digit code**, because the iPhone Home Screen app, Safari and the Mac app don't share sign-in storage, so a link opened elsewhere can fail. Add the code to two templates:
   - **Reset Password:** add `Your code: <b>{{ .Token }}</b>` above the link.
   - **Confirm signup:** add `Your code: <b>{{ .Token }}</b>` above the link.
9. **Authentication → URL Configuration:** set **Site URL** to your web-app address (step 12) and add the same address under **Redirect URLs**.
10. **Check:** in the Mac app (step 13) create an account with your own email. You should receive an email with a code. Type the code and you are signed in. Then try **Forgot password**.

### Build with the built-in cloud

11. **Project Settings → API Keys:** copy the **Project URL** and the **publishable** key (`sb_publishable_…`, or the legacy `anon` key). Then run:

    ```bash
    node scripts/configure-cloud.mjs --url https://YOUR-REF.supabase.co --key sb_publishable_YOUR_KEY --web https://YOUR-SITE.pages.dev/
    ```

    This writes `cloud.config.json` with **public values only**. The script refuses `service_role` and `sb_secret_…` keys. The publishable key is designed to be public; Row Level Security on every table is what keeps accounts private.

12. **Host the iPhone app.** Run `npm run build:web` and upload `dist-web/` to a static host:
    - Cloudflare Pages: `npx wrangler pages deploy dist-web --project-name student-hub`, or connect the Git repository with build command `npm run build:web` and output directory `dist-web`;
    - GitHub Pages works too.

    The address must be **https**. If you didn't know the final address in step 11, run step 11 again with `--web` and rebuild.

13. **Build the Mac app** with `npm run dist:mac`, or `dist:mac:arm64`. The app's Account page now shows **Student Hub cloud · Production build**. Its *Get Student Hub on iPhone* card shows your web address and a QR code.

### Running it

14. **Raise one student's limit** (optional). In the SQL Editor, using the student's user id from Authentication → Users:

    ```sql
    insert into public.account_limits (user_id, max_records, max_bytes, max_file_bytes)
    values ('USER-UUID', 60000, 25165824, 62914560)
    on conflict (user_id) do update set max_records = excluded.max_records, max_bytes = excluded.max_bytes, max_file_bytes = excluded.max_file_bytes;
    ```

15. **Pausing.** Free projects pause after about **7 days without activity**. Normal school-week use keeps the project active. If it pauses (for example over the holidays):
    - open the dashboard and click **Restore project**; data is kept;
    - students keep working offline meanwhile, and the app syncs when the project is back.

    Do **not** set up fake "keep-alive" traffic to get around this.
16. **Backups.** The free plan has no point-in-time recovery. Each student's app keeps full local backups (Backup & Restore). For a cloud copy, run `supabase db dump` with the Supabase CLI before big changes.
17. **Optional push reminders** for iPhones while the app is closed: follow [CLOUD-SETUP.md §4](CLOUD-SETUP.md#4-push-reminders-on-iphone-optional). That step needs secrets (VAPID private key, cron secret) that live only in Supabase function secrets.

### Invitations (2.2.2): only people you invite can create an account

Since 2.2.2, a new account needs an **invitation code**. The database checks it (a trigger on `auth.users`), so it can't be bypassed by calling the Auth API directly. Accounts that already exist keep working and need no code.

Run these in **Supabase → SQL Editor**. They work there because the editor runs as the database owner. Students, the app and the API keys **cannot** run them.

- **Create codes.** This example creates 5 codes, valid 14 days, each usable once:

  ```sql
  select * from private.create_invitations(5, 14, 1, 'Grade 10 friends');
  ```

  The result shows each code once, for example `K7QM-2XPA-9RTD-H4WN`, with its expiry and its last 4 characters (the hint).
  - **Copy the codes now.** Only a hash is stored, so a code can't be shown again. If you lose one, revoke it and create another.
  - Send each friend their own code privately. Codes are not case-sensitive; spaces and dashes are ignored.
  - Arguments are `(how many 1–100, valid days 1–365, uses per code, note)`. Keep *uses per code* at 1 unless you mean to share one code.
- **See your codes** (no code is shown, only the hint, note, expiry, uses and status):

  ```sql
  select * from private.list_invitations();
  ```

- **Revoke a code** (by the code itself, or by the `id` from the list):

  ```sql
  select private.revoke_invitation('K7QM-2XPA-9RTD-H4WN');
  ```

  This returns `1` when a code was revoked. Accounts already created with it are not affected.
- **Turn the requirement off or on** (on by default after the migration):

  ```sql
  select private.set_invitations_required(false);  -- anyone with the app can sign up
  select private.set_invitations_required(true);   -- invitation needed again
  ```

- **Creating a user yourself** (Authentication → Users → *Add user*) is checked too. The simplest way is to switch the requirement off, add the user, and switch it back on. A user created through the Admin API can instead carry `{"invite_code": "THE-CODE"}` in its user metadata.

**How codes resist guessing and reuse:**
- Each code has 80 random bits, so guessing one is not realistic.
- Supabase Auth's sign-up rate limit (Authentication → Rate Limits) also limits attempts.
- A code is checked and used up inside the same database transaction, under a row lock, so two simultaneous sign-ups can't both use a single-use code.
- **Limit:** failed attempts can't be listed. The refused sign-up's transaction is rolled back, and with it anything it wrote. The Auth logs in the dashboard show refused sign-ups.

---

## Security and privacy — what to tell your friends

- Each account can read and write only its own rows and files. This is enforced by PostgreSQL Row Level Security, not just by the app, and was tested with two users trying to read and change each other's data.
- Passwords are handled by Supabase Auth and stored only as hashes. The app never sees them after sign-in, and never logs them.
- **You, the project owner, can technically read the database and files** through the Supabase dashboard. Data is encrypted in transit and at rest by Supabase, but it is **not end-to-end encrypted**. Say this plainly to friends; the Account page says it too.
- Never commit or share:
  - the `service_role` / `sb_secret_…` key;
  - the database password;
  - the Brevo SMTP key;
  - VAPID private keys.

  `cloud.config.json` must only ever contain the four public fields. The build refuses anything else.
- Students under the minimum age for online services in your country need a parent or guardian's OK.

## Google sign-in (researched, not implemented)

Supabase supports "Sign in with Google", but it is not in 2.0.1. It would need:
- a Google Cloud OAuth client (consent screen, client id and secret entered in Supabase);
- a redirect back into the desktop app (a custom URL scheme or a loopback server in Electron);
- separate handling for the iPhone Home Screen app, where an OAuth redirect opens Safari instead of the installed app.

Email and password with a code works everywhere with no extra accounts, so it is the only method in this version.

## Switching the build back

- `node scripts/configure-cloud.mjs --reset` restores the development build (no built-in cloud).
- Students who set up their own project in 2.0.0 keep it. It appears as **Custom project** under Account → Advanced, and they can switch to the built-in cloud there. Switching never deletes local data and never uploads to another account without confirmation.
