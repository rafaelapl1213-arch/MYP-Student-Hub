/**
 * Public cloud configuration baked in at build time (see cloud.config.json and scripts/configure-cloud.mjs).
 * Only values that are designed to be public live here: the project URL and the publishable/anon key,
 * which only work together with Row Level Security. No secret is ever read at build time.
 */
import { validateConfig } from './cloud';

export interface BuiltinCloud {
  /** 'production' = a real project was configured; 'development' = no built-in cloud (self-built copy). */
  mode: 'production' | 'development';
  supabaseUrl: string;
  publishableKey: string;
  webAppUrl: string;
}

declare const __MYP_CLOUD__: BuiltinCloud | undefined;

const EMPTY: BuiltinCloud = { mode: 'development', supabaseUrl: '', publishableKey: '', webAppUrl: '' };

export function builtinCloud(): BuiltinCloud {
  const c = typeof __MYP_CLOUD__ !== 'undefined' && __MYP_CLOUD__ ? __MYP_CLOUD__ : EMPTY;
  // Never trust a malformed build config: treat it as "no built-in cloud" rather than half-working.
  if (c.mode !== 'production' || validateConfig({ url: c.supabaseUrl, anonKey: c.publishableKey })) return { ...EMPTY, webAppUrl: c.webAppUrl || '' };
  return c;
}

export type CloudMode = 'builtin' | 'custom' | 'none';

/**
 * Which project this device talks to.
 * - A project URL stored in settings = an advanced/custom project (this is how 2.0.0 "bring your own" users keep working).
 * - Otherwise the built-in production project, if this build has one.
 * - Otherwise nothing: the app works fully offline/local.
 */
export function effectiveCloud(sync: { supabase_url?: string; anon_key?: string }, built: BuiltinCloud = builtinCloud()): { mode: CloudMode; url: string; anonKey: string } {
  if (sync.supabase_url && sync.anon_key) return { mode: 'custom', url: sync.supabase_url, anonKey: sync.anon_key };
  if (built.mode === 'production') return { mode: 'builtin', url: built.supabaseUrl, anonKey: built.publishableKey };
  return { mode: 'none', url: '', anonKey: '' };
}
