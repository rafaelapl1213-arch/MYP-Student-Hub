import { useEffect, useState, type ReactNode } from 'react';
import { GraduationCap, Eye, EyeOff, Mail, Cloud, HardDrive, ArrowLeft, Loader2, ShieldAlert, Users } from 'lucide-react';
import { inviteLooksValid } from '../../shared/cloud';
import { Button, Field, Input, cx } from '../components/ui';
import { api } from '../lib/api';
import { saveSettings } from '../lib/store';

/** Who signed in during the welcome flow, handed to the academic setup so it can link the new workspace. */
export interface WelcomeAccount {
  userId: string;
  email: string;
  name: string;
}

type Stage = 'choose' | 'signup' | 'verify' | 'signin' | 'forgot' | 'reset' | 'restore';

/** Shown at sign-up: what the Community shows about every account (disclosed before the account exists). */
export const COMMUNITY_NOTE =
  'Community: every member appears in the Student Hub member list with a username (yours is generated; you can change it). Study hours, Atlas and achievement ranks are private by default. You can choose to share them in Community → Privacy. Your email, grades, GPA, reports, assignments and records are never shown. Nova ranks (which reflect grades) appear only if you turn them on.';

export const PRIVACY_NOTE =
  'Synced data is stored in the Student Hub cloud (Supabase). It is protected by your password and by access rules that keep each student’s data separate, but it is not end-to-end encrypted: the person who runs this Student Hub cloud can technically read it.';

export function PasswordInput({ value, onChange, autoComplete, testId, autoFocus }: { value: string; onChange: (v: string) => void; autoComplete: string; testId?: string; autoFocus?: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input type={show ? 'text' : 'password'} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)} className="pr-10" data-testid={testId} autoFocus={autoFocus} />
      <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-subtle hover:text-fg" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

/** 60-second cooldown for "send the code again" (the email provider also limits how often mail is sent). */
export function useCooldown() {
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (until <= now) return;
    const t = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(t);
  }, [until, now]);
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  return { left, start: (s = 60) => { setUntil(Date.now() + s * 1000); setNow(Date.now()); } };
}

export function passwordProblem(p: string, confirm?: string) {
  if (p.length < 10) return 'Use at least 10 characters.';
  if (confirm !== undefined && confirm !== p) return 'The two passwords don’t match.';
  return null;
}

/**
 * First screen on a new device when this copy of Student Hub has a cloud: create an account, sign in, recover a
 * password, or keep everything on this device. Nothing here is required — "Continue on this device" skips it.
 */
export function Welcome({ onLocal, onAccount }: { onLocal: () => void; onAccount: (a: WelcomeAccount) => void }) {
  const [stage, setStage] = useState<Stage>('choose');
  const [f, setF] = useState({ name: '', email: '', password: '', confirm: '', code: '', invite: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [remote, setRemote] = useState<{ total: number; userId: string; email: string; name: string } | null>(null);
  const cd = useCooldown();
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const goto = (s: Stage) => (setErr(''), setInfo(''), setStage(s));
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr('');
    try {
      await fn();
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim());

  /** Signed in: if the account already has data, offer to download it; otherwise continue to the academic setup. */
  const afterSignIn = async () => {
    const st = await api.cloud.status();
    if (!st.user) throw new Error('Sign-in did not complete. Try again.');
    const p = await api.cloud.cmd('preview');
    const name = st.user.name || f.name.trim();
    if (p.remoteTotal > 0) {
      setRemote({ total: p.remoteTotal, userId: st.user.id, email: st.user.email, name });
      goto('restore');
    } else onAccount({ userId: st.user.id, email: st.user.email, name });
  };

  const signUp = () =>
    run(async () => {
      const bad = passwordProblem(f.password, f.confirm);
      if (!f.name.trim()) throw new Error('Type your name.');
      if (!emailOk) throw new Error('That email address doesn’t look right.');
      if (bad) throw new Error(bad);
      if (!inviteLooksValid(f.invite)) throw new Error('Type the 16-character invitation code you were given.');
      const r = await api.cloud.cmd('signUp', { email: f.email.trim(), password: f.password, name: f.name.trim(), invite: f.invite });
      if (r?.needsConfirmation) {
        cd.start();
        setF((x) => ({ ...x, password: '', confirm: '', code: '' }));
        goto('verify');
      } else await afterSignIn();
    });

  return (
    <div className="h-full flex flex-col" data-page="welcome">
      <div className="drag h-10 shrink-0" />
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[460px] mx-auto px-6 pb-16 pt-6">
          <div className="text-center mb-8">
            <div className="mx-auto h-16 w-16 rounded-2xl bg-gradient-to-br from-[#6d5efc] to-[#3b2fc9] flex items-center justify-center shadow-pop mb-5">
              <GraduationCap size={30} className="text-white" />
            </div>
            <h1 className="text-[26px] font-semibold tracking-tight">MYP Student Hub</h1>
            <p className="text-muted mt-2 text-[14px] leading-relaxed">Deadlines, grades, study time and your companions — on your Mac and iPhone.</p>
          </div>

          {err && <div role="alert" data-testid="auth-error" className="mb-4 rounded-xl border border-danger/40 bg-danger/10 text-danger px-3 py-2 text-[13px]">{err}</div>}
          {info && <div role="status" data-testid="auth-info" className="mb-4 rounded-xl border border-ok/40 bg-ok/10 text-ok px-3 py-2 text-[13px]">{info}</div>}

          {stage === 'choose' && (
            <div className="space-y-3 animate-in">
              <Button variant="primary" size="lg" className="w-full justify-center" data-testid="welcome-create" onClick={() => goto('signup')}>Create account</Button>
              <Button size="lg" className="w-full justify-center" data-testid="welcome-signin" onClick={() => goto('signin')}>Sign in</Button>
              <button className="w-full text-[13px] text-accent hover:underline py-1" data-testid="welcome-forgot" onClick={() => goto('forgot')}>Forgot password?</button>
              <div className="pt-4 mt-2 border-t border-line">
                <Button variant="ghost" className="w-full justify-center" icon={HardDrive} data-testid="welcome-local" onClick={onLocal}>Continue on this device only</Button>
                <p className="text-[12px] text-subtle text-center mt-2 leading-relaxed">Everything works without an account. Syncing with your iPhone or another computer needs one; you can create it later in Account &amp; Sync.</p>
              </div>
            </div>
          )}

          {stage === 'signup' && (
            <Form title="Create your account" onBack={() => goto('choose')} onSubmit={signUp}>
              <Field label="Name"><Input autoComplete="name" value={f.name} onChange={(e) => set('name')(e.target.value)} data-testid="su-name" autoFocus /></Field>
              <Field label="Email"><Input type="email" autoComplete="email" value={f.email} onChange={(e) => set('email')(e.target.value)} data-testid="su-email" /></Field>
              <Field label="Password" hint="At least 10 characters. Use one you don’t use anywhere else."><PasswordInput autoComplete="new-password" value={f.password} onChange={set('password')} testId="su-password" /></Field>
              <Field label="Confirm password"><PasswordInput autoComplete="new-password" value={f.confirm} onChange={set('confirm')} testId="su-confirm" /></Field>
              <Field label="Invitation code" hint="Student Hub accounts are by invitation. Ask the person who invited you for a code (e.g. ABCD-EFGH-JKLM-NPQR).">
                <Input autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={24} value={f.invite} onChange={(e) => set('invite')(e.target.value)} data-testid="su-invite" className="tracking-[0.12em] font-mono" />
              </Field>
              <p className="text-[11.5px] text-subtle leading-relaxed flex gap-1.5"><Users size={14} className="shrink-0 mt-0.5" />{COMMUNITY_NOTE}</p>
              <p className="text-[11.5px] text-subtle leading-relaxed flex gap-1.5"><ShieldAlert size={14} className="shrink-0 mt-0.5" />{PRIVACY_NOTE}</p>
              <Button type="submit" variant="primary" className="w-full justify-center" disabled={busy} data-testid="su-submit">{busy ? <Spin /> : 'Create account'}</Button>
            </Form>
          )}

          {stage === 'verify' && (
            <Form title="Check your email" onBack={() => goto('signup')} onSubmit={() => run(async () => { await api.cloud.cmd('confirmSignup', { email: f.email.trim(), code: f.code }); await afterSignIn(); })}>
              <p className="text-[13px] text-muted flex gap-2"><Mail size={16} className="shrink-0 text-accent mt-0.5" /><span>We sent a 6-digit code to <b className="text-fg">{f.email.trim()}</b>. It can take a minute; check spam too.</span></p>
              <Field label="6-digit code"><Input inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={f.code} onChange={(e) => set('code')(e.target.value.replace(/[^\d\s]/g, ''))} data-testid="verify-code" autoFocus className="tracking-[0.3em] text-center text-[18px]" /></Field>
              <Button type="submit" variant="primary" className="w-full justify-center" disabled={busy || f.code.replace(/\s/g, '').length < 6} data-testid="verify-submit">{busy ? <Spin /> : 'Verify email'}</Button>
              <Button type="button" variant="ghost" className="w-full justify-center" disabled={busy || cd.left > 0} data-testid="verify-resend" onClick={() => run(async () => { await api.cloud.cmd('resendSignup', { email: f.email.trim() }); cd.start(); setInfo('A new code is on its way.'); })}>
                {cd.left > 0 ? `Send a new code in ${cd.left}s` : 'Send a new code'}
              </Button>
            </Form>
          )}

          {stage === 'signin' && (
            <Form title="Sign in" onBack={() => goto('choose')} onSubmit={() => run(async () => {
              if (!emailOk) throw new Error('That email address doesn’t look right.');
              try {
                await api.cloud.cmd('signIn', { email: f.email.trim(), password: f.password });
              } catch (e: any) {
                if (/confirm your email/i.test(e.message)) {
                  await api.cloud.cmd('resendSignup', { email: f.email.trim() }).catch(() => {});
                  cd.start();
                  goto('verify');
                  return;
                }
                throw e;
              }
              await afterSignIn();
            })}>
              <Field label="Email"><Input type="email" autoComplete="email" value={f.email} onChange={(e) => set('email')(e.target.value)} data-testid="si-email" autoFocus /></Field>
              <Field label="Password"><PasswordInput autoComplete="current-password" value={f.password} onChange={set('password')} testId="si-password" /></Field>
              <Button type="submit" variant="primary" className="w-full justify-center" disabled={busy} data-testid="si-submit">{busy ? <Spin /> : 'Sign in'}</Button>
              <button type="button" className="w-full text-[13px] text-accent hover:underline" onClick={() => goto('forgot')}>Forgot password?</button>
            </Form>
          )}

          {stage === 'forgot' && (
            <Form title="Reset your password" onBack={() => goto('choose')} onSubmit={() => run(async () => {
              if (!emailOk) throw new Error('That email address doesn’t look right.');
              await api.cloud.cmd('resetPassword', { email: f.email.trim() });
              cd.start();
              setF((x) => ({ ...x, code: '', password: '', confirm: '' }));
              goto('reset');
              setInfo('If that email has an account, a 6-digit code is on its way.');
            })}>
              <p className="text-[13px] text-muted">We’ll email you a 6-digit code. It works on any device.</p>
              <Field label="Email"><Input type="email" autoComplete="email" value={f.email} onChange={(e) => set('email')(e.target.value)} data-testid="fp-email" autoFocus /></Field>
              <Button type="submit" variant="primary" className="w-full justify-center" disabled={busy} data-testid="fp-submit">{busy ? <Spin /> : 'Email me a code'}</Button>
            </Form>
          )}

          {stage === 'reset' && (
            <Form title="Choose a new password" onBack={() => goto('forgot')} onSubmit={() => run(async () => {
              const bad = passwordProblem(f.password, f.confirm);
              if (bad) throw new Error(bad);
              await api.cloud.cmd('completeReset', { email: f.email.trim(), code: f.code, password: f.password });
              await afterSignIn();
            })}>
              <Field label="6-digit code from the email"><Input inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={f.code} onChange={(e) => set('code')(e.target.value.replace(/[^\d\s]/g, ''))} data-testid="rp-code" autoFocus /></Field>
              <Field label="New password" hint="At least 10 characters."><PasswordInput autoComplete="new-password" value={f.password} onChange={set('password')} testId="rp-password" /></Field>
              <Field label="Confirm new password"><PasswordInput autoComplete="new-password" value={f.confirm} onChange={set('confirm')} testId="rp-confirm" /></Field>
              <Button type="submit" variant="primary" className="w-full justify-center" disabled={busy} data-testid="rp-submit">{busy ? <Spin /> : 'Set password and sign in'}</Button>
              <Button type="button" variant="ghost" className="w-full justify-center" disabled={busy || cd.left > 0} onClick={() => run(async () => { await api.cloud.cmd('resetPassword', { email: f.email.trim() }); cd.start(); setInfo('A new code is on its way.'); })}>
                {cd.left > 0 ? `Send a new code in ${cd.left}s` : 'Send a new code'}
              </Button>
            </Form>
          )}

          {stage === 'restore' && remote && (
            <div className="space-y-4 animate-in" data-testid="restore-offer">
              <h2 className="text-[18px] font-semibold flex items-center gap-2"><Cloud size={18} className="text-accent" /> Welcome back{remote.name ? `, ${remote.name}` : ''}</h2>
              <p className="text-[13.5px] text-muted leading-relaxed"><b className="text-fg">{remote.email}</b> already has {remote.total} saved record{remote.total === 1 ? '' : 's'} in the cloud. Download them to this device to pick up where you left off. Nothing in the cloud is changed.</p>
              <Button variant="primary" className="w-full justify-center" disabled={busy} data-testid="restore-adopt" onClick={() => run(async () => {
                const r = await api.cloud.cmd('adopt');
                if (r?.status && !['synced', 'pending', 'conflict'].includes(r.status)) throw new Error(r.message || 'Download did not finish. Try again.');
                await saveSettings({ onboarded: true });
              })}>{busy ? <Spin /> : 'Download my data'}</Button>
              <Button variant="ghost" className="w-full justify-center" disabled={busy} onClick={() => run(async () => { await api.cloud.cmd('signOut'); goto('choose'); })}>Use a different account</Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Spin() {
  return <Loader2 size={16} className="animate-spin" aria-label="Working" />;
}

function Form({ title, onBack, onSubmit, children }: { title: string; onBack: () => void; onSubmit: () => void; children: ReactNode }) {
  return (
    <form className={cx('space-y-4 animate-in')} onSubmit={(e) => (e.preventDefault(), onSubmit())} noValidate>
      <div className="flex items-center gap-2">
        <button type="button" onClick={onBack} className="p-1 -ml-1 rounded-lg text-subtle hover:text-fg" aria-label="Back"><ArrowLeft size={18} /></button>
        <h2 className="text-[18px] font-semibold">{title}</h2>
      </div>
      {children}
    </form>
  );
}
