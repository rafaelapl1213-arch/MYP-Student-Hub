/**
 * Public release settings, built into the app. Written by `npm run release:keygen` (public key) and by hand (repo).
 * Only PUBLIC values belong here: the private signing key lives in a GitHub Actions secret and never in the repository.
 */
/** Ed25519 public key (PEM) that verifies latest.json.sig. Empty: this build cannot verify, so it never offers updates. */
export const UPDATE_PUBLIC_KEY_PEM = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAU1XeVbstqgEZq7ETzDwCM4GsOgwF0ncgCxZOpTL46og=\n-----END PUBLIC KEY-----\n";
/** Default GitHub repository ("owner/name") for releases; the student can also set one in Settings. */
export const RELEASE_REPO = 'rafaelapl1213-arch/MYP-Student-Hub';
