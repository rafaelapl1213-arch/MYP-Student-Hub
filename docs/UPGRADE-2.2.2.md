# Applying 2.2.2: exact steps and final checklist

Nothing in this archive was deployed, published or run against your live services:
- No release was published, and nothing was deployed to Cloudflare.
- Your Supabase project, data and settings were not touched.
- No administrator credentials were requested.

Every step below is yours to run, in this order.

## 0. What you need
- Your Mac with the repository (`rafaelapl1213-arch/MYP-Student-Hub`), Node 22 and the GitHub CLI.
- Access to the Supabase dashboard (SQL Editor) for the production project.
- Nothing secret has to be typed anywhere except where you already keep it: the Supabase dashboard and the GitHub Actions secret `UPDATE_SIGNING_KEY`.

## 1. Bring the code into your local git

The archive holds the full tree, a git bundle and a patch series. The 2.2.2 work is a series of commits on top of the base you sent (`40377bc`, "2.2.2 base"); `git log 40377bc..v2` in the bundle lists them, and the patch series has one file per commit.

**Option A, recommended: apply the patch series** to your own branch. This works even if your local commit ids differ from `40377bc`, as long as your tree matches the base you sent.

```bash
cd ~/path/to/MYP-Student-Hub
```

```bash
git switch -c v2.2.2
```

```bash
git am --3way /path/to/extracted/myp-student-hub/patches-2.2.2/*.patch
```

If a patch doesn't apply, your tree differs from the base. Run `git am --abort` and use Option B.

**Option B: fetch from the bundle**, then compare or merge:

```bash
git fetch /path/to/extracted/myp-student-hub/myp-student-hub.git.bundle v2:refs/remotes/bundle/v2
```

```bash
git diff HEAD bundle/v2 --stat
```

**Then, either way:**

```bash
npm ci
```

```bash
npm test
```

On a Mac, the database tests need PostgreSQL 16. Without it they are skipped, and `MYP_REQUIRE_PG=1` makes them fail instead:

```bash
brew install postgresql@16
```

```bash
MYP_REQUIRE_PG=1 MYP_PG_BIN="$(brew --prefix postgresql@16)/bin" npm test
```

## 2. Cloud: run the 2.2.2 migration (before anyone installs 2.2.2)

1. Optional but sensible: back up first (Supabase CLI `supabase db dump`, or Database → Backups).
2. **SQL Editor** → paste the whole of `supabase/migrations/20261209000000_v222_security_community.sql` → **Run**. It is additive and safe to run again.
   - Immediately afterwards, run the entire `supabase/migrations/20261209010000_account_deletion_fix.sql` file.
   - Always apply this hotfix after the main 2.2.2 migration, including when rerunning migrations.
3. **SQL Editor** → paste `supabase/verify-cloud.sql` → **Run**. Every row must say `ok`. If a row says "missing — run the 2.2.2 migration", step 2 didn't complete.
4. **Create invitations** for new students; see `docs/OWNER-SETUP.md` → *Invitations*:

   ```sql
   select * from private.create_invitations(5, 14, 1, 'first batch');
   ```

   Copy the codes immediately: they are shown only once. Existing accounts need no code.
5. **Check Auth rate limits** (Authentication → Rate Limits) are on; they limit sign-up attempts.

What changes right away for 2.2.1 apps:
- Their sync keeps working.
- Sign-ups need a code, which 2.2.1's sign-up form can't send, so new students must use 2.2.2.
- A 2.2.1 device can't overwrite records that a 2.2.2 device saved: it is asked to update.

## 3. Build and check on your Mac (no publishing)

```bash
cat cloud.config.json
```

This must show `"mode": "production"` with your project URL and the publishable key.

```bash
npm run dist:mac
```

```bash
node scripts/check-release.mjs release
```

Every line must be ✓, including `binary architecture x86_64` for `mac` and `arm64` for `mac-arm64`, and the signature checks. Install with `./scripts/build-mac.sh --install`, as before. It runs the packaged self-test on a copy of your data first.

## 4. Manual tests on real devices (these could not be run here)

**Mac (Apple Silicon and, if you have one, Intel):**
- [ ] Sign in. If macOS asks for Keychain access, choose **Always Allow**. Quit and reopen: you stay signed in.
- [ ] Choose **Deny** once: Account & Sync says the session is in memory only; **Try the Keychain again** works.
- [ ] Sign out, quit, reopen: you are signed out, and the old session is not restored.
- [ ] Today → companion **Expand** → click the **X** at the top right: it closes. Also try the **Close** button and Esc.
- [ ] Community: the one-time notice; your podium; the members list shows no emails; change your username; hide statistics; Share Nova stays off until you turn it on.
- [ ] Account & Sync → **Verify cloud copy**: records and documents both report OK.
- [ ] Make a conflict (edit the same grade on two devices offline, then sync): the comparison table names the other device.

**iPhone (Safari, then added to the Home Screen):**
- [ ] Today: compact companion rows. Tapping the line under each one (for example "10 h to Emberling") opens and closes the details. Nothing scrolls sideways.
- [ ] Rotate to landscape: bottom tabs stay, and nothing is hidden by the notch.
- [ ] Expand a companion: the X sits below the status bar or Dynamic Island and closes it.
- [ ] More → Community works, in light and dark mode.

**Cloud:**
- [ ] Sign up a test account **without** a code: refused. Sign up **with** a fresh code: works. Reuse the same code: refused.
- [ ] `select * from private.list_invitations();` shows that code as `used`.
- [ ] Delete the test account in the app: it disappears from the Community for everyone.

## 5. Publish when you're satisfied (you, not this session)

1. Commit, push the branch, merge into `main`.
2. Tag and push (see `docs/RELEASES.md` §3):

   ```bash
   git tag v2.2.2
   ```

   ```bash
   git push origin v2.2.2
   ```

   The workflow tests (with PostgreSQL), builds both architectures, runs the release gate, signs `latest.json` with your **existing** key and publishes.
3. Web/iPhone: deploy `dist-web` to Cloudflare Pages as before (`docs/RELEASES.md` §6). Students see "A new version is ready" and tap Reload.
4. On one Mac still on 2.2.1: Settings → Updates → **Check** → **Download** → Gatekeeper asks you to confirm the first open → the data is intact.
5. Last: enable **MFA for your Supabase administrator account**, as you planned.

## 6. Rollback
- **App:** reinstall the 2.2.1 DMG. The local database is unchanged (schema 6), so 2.2.1 opens it.
- **Cloud:** the migration doesn't need to be undone for 2.2.1 apps to keep syncing. To allow sign-ups without codes again, run `select private.set_invitations_required(false);`. Don't drop the new tables while 2.2.2 apps are in use.

## 7. Files changed since the base (`40377bc`)

This list covers every commit up to the documentation commit; this file itself is also changed by the final commit. `git diff --stat 40377bc v2` in the bundle gives the exact final list.

- changed: `.github/workflows/release.yml`
- changed: `CHANGELOG.md`
- changed: `README.md`
- changed: `SECURITY.md`
- changed: `docs/MIGRATIONS.md`
- changed: `docs/OWNER-SETUP.md`
- added: `docs/PRIVACY.md`
- changed: `docs/RELEASES.md`
- changed: `docs/STATUS.md`
- changed: `docs/TROUBLESHOOTING.md`
- added: `docs/UPGRADE-2.2.2.md`
- changed: `docs/USER-GUIDE.md`
- added: `docs/artwork/higher-forms-2.2.2.png`
- changed: `docs/screenshots/22-today-companions.png`
- added: `docs/screenshots/22c-inspect.png`
- changed: `docs/screenshots/24-companions.png`
- added: `docs/screenshots/25-community-leaderboard.png`
- added: `docs/screenshots/26-community-members.png`
- changed: `docs/screenshots/web-01-today-iphone.png`
- added: `docs/screenshots/web-06-companions-iphone.png`
- added: `docs/screenshots/web-07-inspect-iphone.png`
- added: `docs/screenshots/web-09-today-dark-iphone.png`
- added: `docs/screenshots/web-10-today-landscape-iphone.png`
- changed: `electron/cloud-service.ts`
- changed: `electron/fake-cloud.ts`
- changed: `electron/main.ts`
- changed: `electron/secure.ts`
- changed: `package-lock.json`
- changed: `package.json`
- added: `scripts/check-release.mjs`
- changed: `scripts/cloud-config.mjs`
- changed: `scripts/e2e-cloud.mjs`
- changed: `scripts/e2e-web.mjs`
- changed: `scripts/e2e.mjs`
- changed: `scripts/fake-cloud-server.mjs`
- changed: `shared/cloud.ts`
- added: `shared/community.ts`
- added: `shared/conflict-view.ts`
- changed: `shared/schema.ts`
- changed: `shared/sync.ts`
- added: `shared/version.ts`
- changed: `src/App.tsx`
- changed: `src/components/Achievements.tsx`
- changed: `src/components/AlarmHost.tsx`
- changed: `src/components/CommandPalette.tsx`
- changed: `src/components/CompanionArt.tsx`
- changed: `src/components/Evolution.tsx`
- changed: `src/components/Sidebar.tsx`
- changed: `src/components/ui.tsx`
- changed: `src/index.css`
- changed: `src/lib/nav.tsx`
- changed: `src/pages/Account.tsx`
- added: `src/pages/Community.tsx`
- changed: `src/pages/More.tsx`
- changed: `src/pages/Today.tsx`
- changed: `src/pages/Welcome.tsx`
- changed: `src/platform/web.ts`
- added: `supabase/migrations/20261209000000_v222_security_community.sql`
- changed: `supabase/test/supabase-shim.sql`
- changed: `supabase/verify-cloud.sql`
- changed: `tests/cloud-hardening.test.ts`
- added: `tests/cloud-v222.test.ts`
- added: `tests/companions-v222.test.ts`
- changed: `tests/helpers/pg.ts`
- added: `tests/secure-store.test.ts`
- added: `tests/sync-v222.test.ts`
