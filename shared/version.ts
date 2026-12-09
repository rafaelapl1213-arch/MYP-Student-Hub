/**
 * The app build number sent with every synced change: major·10000 + minor·100 + patch (2.2.2 → 20202).
 * The cloud refuses to let an older build overwrite a record a newer build saved (same schema or not), so a
 * new field added by a newer app is never silently dropped by an older one. Kept equal to package.json (unit test).
 */
export const APP_VERSION = '2.2.2';
export const buildNumber = (v: string) => {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
  return m ? Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]) : 0;
};
export const APP_BUILD = buildNumber(APP_VERSION);
