# Releases, updates and rollback (2.2.2)

This covers how a new version reaches students: the Mac app through **GitHub Releases** with a **signed update manifest**, and the web/iPhone app through **Cloudflare Pages** with a safe service-worker update.

> **Tested vs not tested.** The manifest signature, the hash check, the refusal paths (unsigned, wrong key, altered byte, wrong tag, downgrade, redirect off GitHub, oversized download) and the download flow are covered by `tests/updater.test.ts` against a simulated GitHub. The desktop E2E checks that a build without a public key offers no update and that download/install refuse without a verified check. **Not run:** a real GitHub release, the GitHub Actions workflow, `xattr` quarantine on a real Mac, Gatekeeper's prompt, and a real Cloudflare deployment. Do one rehearsal release (steps below) before telling students.

## 1. How the Mac updater works

1. **Check** (Settings → Privacy, updates & about → Updates → Check). The app reads the latest release of the repository (built in, or set in Settings), downloads `latest.json` and `latest.json.sig`, and verifies the **Ed25519 signature** with the public key compiled into the app. Then:
   - the manifest is parsed strictly (unknown fields are rejected),
   - its version must equal the release tag,
   - it must be **newer** than the running version (no downgrades),
   - the installer it names must be an asset of the **same** release.
   A different repository in Settings cannot be used to offer other software: anything not signed with the release key is refused.
2. **Download** (only when the student clicks it):
   - First, a **verified backup** of all data is written (`safety-…json`, re-read and validated). If that fails, nothing is downloaded.
   - The installer for this Mac (`arm64` or `x64`) streams to `~/Library/Application Support/MYP Student Hub/updates/`. Its size and **SHA-256** are checked against the signed manifest, and a mismatch deletes the file.
   - Redirects are followed by hand and are only allowed to GitHub's release hosts.
3. **Quarantine is kept.** The verified disk image gets the standard `com.apple.quarantine` flag. Gatekeeper therefore checks the new app when it is opened. If the flag cannot be set and read back, the file is deleted rather than offered without it.
4. **Guided install.** *Open installer* opens the disk image in Finder. The student quits the app, drags it to Applications, chooses **Replace**, and opens it. The app never replaces itself, never runs `xattr -d`, never disables Gatekeeper, and never asks for an administrator password.

Data lives in `~/Library/Application Support/MYP Student Hub/`, outside the app bundle, so replacing the app does not touch it. On first start, the new version migrates the database with its own pre-migration backup, as every version since 2.0 has.

## 2. One-time setup (you, the owner)

1. Create the signing key on your Mac. The private key is written outside the repository and is never printed:

   ```bash
   npm run release:keygen
   ```

2. Store the private key as a GitHub Actions secret, keep an offline copy (for example on a USB stick), then delete the file:

   ```bash
   gh secret set UPDATE_SIGNING_KEY < ~/myp-release-signing-key.pem
   ```

3. Put your repository name in `electron/release-config.ts` (`RELEASE_REPO = 'owner/name'`) and commit it together with the public key that the key-generation script wrote. Both are public values.
4. Build and install that version once by hand (`./scripts/build-mac.sh --install`). Only builds that contain the public key can verify later updates.

**Losing or rotating the key.** If you lose the private key, or replace it with `--rotate`, installed apps will refuse every new release. Students then have to install one version by hand, as in step 4. Keep the offline copy.

## 3. Publishing a release

1. Update `version` in `package.json` and add a `## x.y.z` section to `CHANGELOG.md`.
2. Commit, then create and push a tag:

   ```bash
   git tag v2.2.2
   ```

   ```bash
   git push origin v2.2.2
   ```

3. The workflow (`.github/workflows/release.yml`) then:
   - checks that the tag matches `package.json`,
   - runs `npm audit` and the unit tests, with PostgreSQL 16 installed and `MYP_REQUIRE_PG=1`, so the database tests run instead of skipping,
   - builds `MYP-Student-Hub-<version>-arm64.dmg` and `-x64.dmg` (plus zips),
   - runs `scripts/check-release.mjs`, the **release gate**. It fails the release if:
     - the production cloud configuration is not built in (a test build has none);
     - the update public key is not built in;
     - an `app-update.yml` is shipped;
     - a `.app` has the wrong CPU architecture (`lipo`);
     - its ad-hoc signature fails `codesign --verify`,
   - writes and signs `latest.json`, and verifies the signature against the public key built into the app (a mismatched key stops the release),
   - writes `SHA256SUMS.txt`,
   - publishes everything to the GitHub release.

**Rehearsal.** Before the first real release, tag a test version in a private copy of the repository. Install the previous version, use *Check* then *Download*, and confirm three things:

- the backup appears in Settings → Backups;
- `xattr -p com.apple.quarantine` on the downloaded `.dmg` prints a value;
- macOS asks for confirmation when the new app is first opened.

**Why there is no `app-update.yml` any more (2.2.2).** electron-builder writes update metadata for *electron-updater* (`app-update.yml` in the app; `latest-mac.yml` when publishing) whenever a publish provider is configured or detected. That metadata is **not signed**, and Student Hub never used it: its updater reads only the Ed25519-signed `latest.json`. Leftover, unsigned update metadata is what electron-builder warns about, so `build.publish` is now `null`. electron-builder writes no update metadata and publishes nothing; the workflow publishes with `gh release create`. The Ed25519 key is unchanged, and installed 2.2.1 apps verify 2.2.2 with the same key.

**`cloud.config.json` must be the production one when you tag.** It is committed and holds only public values. The release gate refuses a build without it.

## 4. Code signing investigation: what is possible for free

| Option | Cost | Result |
|---|---|---|
| **Apple Developer ID + notarization** | US$99 per year (Apple Developer Program) | The only way for Gatekeeper to open the app without a warning. Requires `CSC_LINK`/`CSC_KEY_PASSWORD` and `APPLE_ID`/`APPLE_APP_SPECIFIC_PASSWORD`/`APPLE_TEAM_ID` secrets, plus `hardenedRuntime: true` and `notarize: true` in `package.json`. **Not configured**, because no account was provided. |
| **Ad-hoc signature (current)** | free | The app is signed after the Electron fuses are applied, so it is internally consistent and runs on Apple Silicon. Gatekeeper still treats it as coming from an unidentified developer. The first open needs **System Settings → Privacy & Security → Open Anyway**, or right-click → Open. That is the student's own decision, and the app never makes it for them. |
| **Self-signed certificate** | free | No benefit over ad-hoc signing for Gatekeeper. Not used. |
| **Ed25519 manifest signature (added in 2.2.1)** | free | This does not replace Apple signing. It proves that an update was published with your key and was not altered: GitHub, a mirror or the network cannot substitute a different installer. |

**What was rejected:** removing the quarantine flag, instructing `xattr -cr`, `spctl --master-disable`, or self-installing updates through scripts that run as administrator. Each of these would bypass Gatekeeper.

## 5. Rollback

- **Mac app:** every release stays on GitHub. Download the previous version's `.dmg` and verify it against that release's `SHA256SUMS.txt`:

  ```bash
  shasum -a 256 MYP-Student-Hub-2.2.0-arm64.dmg
  ```

  Then drag the older app to Applications. Data written by a newer version is protected: older versions refuse to open a newer database and do not overwrite newer cloud data (version guard). To return to the state before an update, restore the `safety-…` backup made before the download, from Settings → Backups.
- **Web app:** in Cloudflare Pages → Deployments, choose the previous deployment → **Rollback to this deployment**. Students see "Reload to update" and move back to that version.
- **Cloud database:** schema migrations are additive. `supabase/migrations/` and `docs/CLOUD-SETUP.md` describe the version guard and how to restore a Supabase backup.

## 6. Web / iPhone updates (Cloudflare Pages)

- `public/_headers` makes `index.html`, `sw.js`, `precache.json` and the manifest `no-cache`, so a new deployment is always found. Hashed `assets/*` are cached as immutable, and frame, sniffing and referrer protections are added.
- The service worker installs a new version **in the background** and **waits**. Nothing changes until the student taps **Reload to update**. Then every open tab reloads once onto the new version, so a page never runs old code against new files or a newer schema. The first install activates immediately because nothing is being replaced. If any file of the new version fails to download, the install fails and the current version keeps working.
- Deploy steps are in [CLOUD-SETUP.md §3](CLOUD-SETUP.md#3-host-the-iphone-app-cloudflare-pages-free). The Pages project for this setup is `https://studenthub-4ug.pages.dev/`.
