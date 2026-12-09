/**
 * 2.2.1 signed update manifest (GitHub Releases).
 *
 * Every release carries `latest.json` and `latest.json.sig`: an Ed25519 signature (base64) over the exact bytes of
 * latest.json, made with the release signing key (kept as a GitHub Actions secret, never in the repository).
 * The app embeds only the PUBLIC key. A manifest is accepted only if:
 *  - the signature verifies against the embedded public key (so a changed repository setting, a compromised release
 *    page or a man-in-the-middle cannot offer other software),
 *  - it parses strictly, names this app, and its version equals the release tag,
 *  - its version is newer than the running one (never a downgrade).
 * Each installer listed has a size and SHA-256; the download is checked against both before it is offered.
 */
import { z } from 'zod';

export const MANIFEST_NAME = 'latest.json';
export const SIGNATURE_NAME = 'latest.json.sig';
/** Manifests and signatures are tiny; anything larger is rejected before parsing. */
export const MAX_MANIFEST_BYTES = 64 * 1024;
export const MAX_INSTALLER_BYTES = 1024 * 1024 * 1024;

const SEMVER = /^\d+\.\d+\.\d+$/;
export const manifestSchema = z
  .object({
    schema: z.literal(1),
    app: z.literal('myp-student-hub'),
    version: z.string().regex(SEMVER),
    released: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    notes: z.string().max(20000).default(''),
    files: z
      .array(
        z
          .object({
            name: z.string().regex(/^[\w.-]{1,120}\.(dmg|zip)$/),
            arch: z.enum(['arm64', 'x64', 'universal']),
            size: z.number().int().positive().max(MAX_INSTALLER_BYTES),
            sha256: z.string().regex(/^[0-9a-f]{64}$/),
          })
          .strict(),
      )
      .min(1)
      .max(8),
  })
  .strict();
export type UpdateManifest = z.infer<typeof manifestSchema>;
export type ManifestFile = UpdateManifest['files'][number];

export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

/** Installer for this Mac: the exact architecture first, then a universal build. */
export function pickFile(m: UpdateManifest, arch: string): ManifestFile | null {
  return m.files.find((f) => f.arch === arch) ?? m.files.find((f) => f.arch === 'universal') ?? null;
}

export type Verify = (data: Uint8Array, signature: Uint8Array) => boolean;

export type ManifestCheck =
  | { ok: true; manifest: UpdateManifest; newer: boolean }
  | { ok: false; reason: string };

/** Verifies and parses a downloaded manifest. `verify` checks the Ed25519 signature with the embedded public key. */
export function checkManifest(raw: Uint8Array, sigBase64: string, verify: Verify, opts: { tag: string; current: string }): ManifestCheck {
  if (raw.byteLength > MAX_MANIFEST_BYTES) return { ok: false, reason: 'The update manifest is too large.' };
  let sig: Uint8Array;
  try {
    const clean = sigBase64.trim();
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) throw new Error('bad');
    sig = Uint8Array.from(Buffer.from(clean, 'base64'));
  } catch {
    return { ok: false, reason: 'The update signature is malformed.' };
  }
  if (sig.byteLength !== 64) return { ok: false, reason: 'The update signature is malformed.' };
  let valid = false;
  try {
    valid = verify(raw, sig);
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, reason: 'The update is not signed with the MYP Student Hub release key. It was not used.' };
  let parsed: UpdateManifest;
  try {
    parsed = manifestSchema.parse(JSON.parse(Buffer.from(raw).toString('utf8')));
  } catch {
    return { ok: false, reason: 'The update manifest is not valid.' };
  }
  const tag = opts.tag.replace(/^v/, '');
  if (parsed.version !== tag) return { ok: false, reason: `The signed manifest is for ${parsed.version}, but the release is ${tag}. It was not used.` };
  return { ok: true, manifest: parsed, newer: compareVersions(parsed.version, opts.current) > 0 };
}

/** Download URLs must point at this repository's release assets on GitHub (redirects go to GitHub's CDN). */
export function isReleaseAssetUrl(url: string, repo: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'github.com' && u.pathname.startsWith(`/${repo}/releases/download/`);
  } catch {
    return false;
  }
}
export const ALLOWED_DOWNLOAD_HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'];
