// electron-builder afterSign hook.
// On macOS electron-builder ad-hoc signs the app itself ("mac.sign.identity": "-"). That is free, needs no Apple
// Developer account and is required for the app to launch on Apple Silicon. It runs AFTER the Electron fuses are
// flipped, so the signature covers the hardened binary. This hook only double-checks the result.
// It is not notarization: Gatekeeper still asks you to confirm the first launch (see README → "First launch").
const { execFileSync } = require('node:child_process');
const path = require('node:path');

exports.default = async function afterSign(ctx) {
  if (ctx.electronPlatformName !== 'darwin' || process.platform !== 'darwin') return;
  const app = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`);
  console.log('  • verifying ad-hoc signature', app);
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app], { stdio: 'inherit' });
};
