# Advanced: your own cloud project (accounts, sync, iPhone app, push reminders)

> **2.0.1:** if you are sharing the app with friends, use [OWNER-SETUP.md](OWNER-SETUP.md) instead: you set up one shared cloud and friends only create an account. This page is for running **your own private project** (the 2.0.0 way), which still works: in the app it is under **Account → Advanced**.

**You don't need any of this.** The Mac app is complete without an account. Set this up only if you want:

- the same data on your Mac and iPhone, kept in sync;
- the iPhone Home Screen app hosted on the web;
- reminders on the iPhone while the app is closed (Web Push).

Everything below uses free tiers that don't ask for a credit card. You create **your own** projects, so no one else (including the app's author) runs a server that holds your data.

> **Tested vs not tested.** The database schema, row-level security and the sync protocol were tested against a real PostgreSQL 16 server, simulating two users and two devices (`tests/cloud-security.test.ts`, `tests/sync.test.ts`). Nothing below was run against a live Supabase project, Cloudflare Pages, Apple's push service or a real iPhone. Follow the "Check it works" steps; [docs/STATUS.md](STATUS.md) has the full list.

---

## 0. Free-tier limits (checked December 2026; they can change)

| Service | Free tier | What it means here |
|---|---|---|
| **Supabase Free** ([pricing](https://supabase.com/pricing)) | 2 projects; 500 MB database; 1 GB file storage; 5 GB egress per month; 50,000 monthly active users | Text records are tiny, so years of school data fit easily. Attachments (PDFs, timetable images) are what use storage, and uploading documents is a separate opt-in switch. **Free projects are paused after about 7 days without activity.** Open the dashboard and click *Restore*; data is kept. The app works offline meanwhile and syncs once the project is back. |
| **Cloudflare Pages Free** ([limits](https://developers.cloudflare.com/pages/platform/limits/)) | 500 builds/month; unlimited bandwidth; 20,000 files; 25 MiB per file | The web build is about 50 files and the largest is under 5 MB. |
| **Web Push** | Free (Apple's and browsers' push services) | Needs iOS/iPadOS 16.4+ with the app added to the Home Screen. |
| **Supabase Edge Functions** | 500,000 invocations/month | The reminder sender runs once a minute, about 44,640 calls a month. |

If a limit is ever reached, the app keeps working locally and sync pauses. Nothing is deleted.

---

## 1. Create the Supabase project

1. Sign up at <https://supabase.com> (GitHub or email; no card).
2. **New project.** Choose a region close to you and a strong database password. You won't need the password in the app.
3. Open **SQL Editor → New query**. Paste the whole file `supabase/migrations/20261203000000_myp_student_hub_v2.sql` and click **Run**. This creates:
   - `sync_records` (every synced item), `devices` and `push_reminders`;
   - row-level security, so each user can only read and write their own rows;
   - the `sync_push` / `sync_counts` / `delete_my_account` functions;
   - the private `attachments` storage bucket, where each user may only use their own folder.

   Then run `supabase/migrations/20261204000000_quotas.sql` the same way (2.0.1: usage display and fair-use limits; recommended even for one user).
4. Go to **Project Settings → API** (or **API Keys**) and copy:
   - the **Project URL** (`https://<ref>.supabase.co`);
   - the **anon** / **publishable** key (`eyJ…` or `sb_publishable_…`). It is designed to be public, and RLS is what protects the data.
   - **Never** copy the `service_role` or `sb_secret_…` key into the app, a `.env` used for the web build, or GitHub. The app refuses these keys if pasted.

### Email sign-in settings

**Authentication → URL Configuration**:

- **Site URL:** your web app address from step 3 (e.g. `https://myp-hub.pages.dev`). For Mac-only use, any page you control is fine; the confirmation link opens there, then you sign in inside the app.
- **Redirect URLs:** add the same address. Password-reset links return to it.

Keep **Confirm email** on (Authentication → Providers → Email). The built-in email sender is limited to about 2 emails per hour and only to members of your Supabase team, so for anyone else connect a free SMTP provider ([OWNER-SETUP.md](OWNER-SETUP.md) steps 6–8, including adding `{{ .Token }}` to the Reset Password and Confirm signup templates so codes work).

### Check it works

In the SQL editor, run:

```sql
select count(*) from public.sync_records;
```

The result should be `0` and no error.

---

## 2. Connect the Mac app

1. In the app, open **Account & Sync → Advanced: use your own Supabase project**, paste the Project URL and anon/publishable key, and click **Use this project**.
2. **Create account** (or **Sign in**). The session is stored encrypted with the macOS Keychain.
3. The first time, the app shows a **preview**: how many records of each kind would be uploaded and to which account.
   - Before uploading, it makes a full backup.
   - Nothing is uploaded until you confirm.
   - If the account already holds data from someone else, the app refuses to merge.
4. After upload, the app compares the counts on the server with the local ones.

Attachments upload only if you turn on **Include documents**.

### Check it works

In Supabase, open **Table Editor → sync_records**. You should see rows with your user id, and nothing in the `data` column should contain a password or token. Add a task on the Mac; a new row should appear within a few seconds.

---

## 3. Host the iPhone app (Cloudflare Pages, free)

The iPhone app is the same React app built for the browser, in `dist-web/`.

### Option A: from GitHub (rebuilds on every push)

1. Push this repository to your GitHub account (it can be private).
2. In <https://dash.cloudflare.com> go to **Workers & Pages → Create → Pages → Connect to Git** and pick the repository.
3. Configure the build:

   | Setting | Value |
   |---|---|
   | Build command | `npm run build:web` |
   | Output directory | `dist-web` |
   | Environment variables | `NODE_VERSION=22`, `VITE_SUPABASE_URL=…`, `VITE_SUPABASE_ANON_KEY=…` (anon/publishable only), optional `VITE_VAPID_PUBLIC_KEY=…` |

4. **Deploy.** You get `https://<name>.pages.dev`.

**Updates and caching (both options).** `public/_headers` is copied into `dist-web/` and Cloudflare applies it: `index.html`, `sw.js`, `precache.json` and the manifest are sent `no-cache`, hashed `assets/*` are immutable, and anti-framing / no-sniff / referrer headers are added. Students already using the app get a **"A new version is ready — Reload to update"** banner; the new version only takes over when they tap it, so an open tab never runs old code against new files. Details and rollback: [RELEASES.md §6](RELEASES.md#6-web--iphone-updates-cloudflare-pages).

### Option B: upload from your Mac

```bash
cp .env.example .env.local
```

Edit `.env.local` with your URL and anon key, then:

```bash
npm run build:web
```

```bash
npx wrangler pages deploy dist-web --project-name myp-hub
```

`VITE_` values are compiled into public JavaScript. That's expected for the anon key and never acceptable for a secret key. If you leave them out, the web app asks for the URL and key on its Account page instead.

### Put it on the iPhone

1. Open the address in **Safari**.
2. Tap **Share → Add to Home Screen**.
3. Open it from the Home Screen. It runs full screen and works offline after the first load.
4. Sign in to the **same account**. It downloads your data.

Data saved by the iPhone app is stored in Safari's storage for that Home Screen app. iOS may clear website data that goes unused for weeks, so keep sync on if the iPhone holds anything you don't also have on the Mac.

---

## 4. Push reminders on iPhone (optional)

The reminder sender is a small server function in *your* Supabase project. Only it holds the `service_role` key, which Supabase provides to functions automatically. It is never in an app.

1. Generate a VAPID key pair (free, local):

   ```bash
   npx web-push generate-vapid-keys
   ```

2. Install the Supabase CLI via `npx`, then log in and link the project:

   ```bash
   npx supabase login
   ```

   ```bash
   npx supabase link --project-ref <your-ref>
   ```

3. Set the function's secrets. `CRON_SECRET` is any long random string, e.g. from `openssl rand -hex 32`.

   ```bash
   npx supabase secrets set VAPID_PUBLIC_KEY=<public> VAPID_PRIVATE_KEY=<private> VAPID_SUBJECT=mailto:<your-email> CRON_SECRET=<random>
   ```

4. Deploy the function. `--no-verify-jwt` is needed because the scheduler authenticates with `CRON_SECRET` instead.

   ```bash
   npx supabase functions deploy send-reminders --no-verify-jwt
   ```

5. Schedule it every minute. Enable the **pg_cron** and **pg_net** extensions (Database → Extensions), then run this in the SQL editor:

   ```sql
   select vault.create_secret('<the same CRON_SECRET>', 'cron_secret');
   select cron.schedule('myp-send-reminders', '* * * * *', $$
     select net.http_post(
       url := 'https://<your-ref>.supabase.co/functions/v1/send-reminders',
       headers := jsonb_build_object('content-type', 'application/json',
         'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
       body := '{}'::jsonb);
   $$);
   ```

6. Rebuild the web app with `VITE_VAPID_PUBLIC_KEY` set to the public key.
7. Sign in on the iPhone (Account & Sync), then go to **Settings → Notifications → Allow notifications on this device** and tap **Allow**.

**Privacy:** push reminders upload the reminder title and time, e.g. "Physics: Unit 4 test tomorrow", to `push_reminders` in your project. Only your account can read them through the API. The function deletes nothing else and reads nothing else.

### Check it works

Create a reminder for 2 minutes from now and lock the phone. If nothing arrives, check:

- **Edge Functions → send-reminders → Logs**;
- `select * from cron.job_run_details order by start_time desc limit 5;`
- that `devices` has a `push_endpoint` for your phone.

---

## 5. Turning it off

- **Stop syncing on one device:** Account & Sync → **Sign out**. Local data stays on that device.
- **Delete your cloud data:** Account & Sync → **Delete account**. This removes your rows, files and login from your project. Local copies on your devices stay.
- **Delete everything:** delete the Supabase project and the Pages project.

## Privacy for students under 18

- Cloud sync is **off by default**. The Mac app collects no analytics and contacts no server unless you set one up.
- Supabase's terms of service set their own rules about use by minors. Read them, and if you're under the age they require (or under your country's digital-consent age), have a parent or guardian create and own the Supabase project.
- Only you (the project owner) can see the data in your Supabase dashboard. Don't share the database password or a `service_role` key with anyone.
