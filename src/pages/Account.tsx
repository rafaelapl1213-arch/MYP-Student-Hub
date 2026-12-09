import { useEffect, useState } from 'react';
import { Cloud, LogIn, LogOut, RefreshCw, ShieldCheck, Smartphone, AlertTriangle, Check, Trash2, Link2, Key, Info, Copy } from 'lucide-react';
import { Button, Card, Field, Input, Modal, PageHeader, Badge, useDialogs, Checkbox } from '../components/ui';
import { api } from '../lib/api';
import { useSettings, saveSettings } from '../lib/store';
import { fmtTs } from '../lib/format';
import { SyncDot } from '../components/Sidebar';
import { validateConfig } from '../../shared/cloud';
import { compareVersions } from '../../shared/conflict-view';
import { QrCode } from '../components/QrCode';
import { PasswordInput, useCooldown, passwordProblem, PRIVACY_NOTE, COMMUNITY_NOTE } from './Welcome';

export function Account() {
  const s = useSettings();
  const { toast, confirm } = useDialogs();
  const [st, setSt] = useState<any>(null);
  const [cfg, setCfg] = useState({ url: s.sync.supabase_url, key: s.sync.anon_key });
  const [auth, setAuth] = useState({ name: '', email: '', password: '', confirm: '', code: '', invite: '', mode: 'signin' as 'signin' | 'signup' | 'reset' | 'confirm' });
  const [pw, setPw] = useState<{ password: string; confirm: string } | null>(null);
  const cd = useCooldown();
  const [usage, setUsage] = useState<any>(null);
  const deviceWord = typeof navigator !== 'undefined' && /iPhone|iPad/.test(navigator.userAgent) ? 'device' : 'Mac';
  const [preview, setPreview] = useState<any>(null);
  const [verify, setVerify] = useState<any>(null);
  const [conflicts, setConflicts] = useState<any[]>([]);
  const [devices, setDevices] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    try {
      const x = await api.cloud.status();
      setSt(x);
      if (x.user) {
        setConflicts(await api.cloud.cmd('conflicts'));
        setDevices(await api.cloud.cmd('devices').catch(() => []));
        setUsage(await api.cloud.cmd('usage').catch(() => null));
      }
    } catch (e: any) {
      setSt({ configured: false, mode: s.sync.supabase_url ? 'custom' : 'none', error: e.message });
    }
  };
  useEffect(() => {
    void refresh();
    return api.on('cloud:state', () => void refresh());
  }, [s.sync.supabase_url, s.sync.anon_key]);
  const go = async (fn: () => Promise<any>, ok?: string) => {
    setBusy(true);
    try {
      const r = await fn();
      if (ok) toast(ok);
      await refresh();
      return r;
    } catch (e: any) {
      toast(e.message, 'danger');
    } finally {
      setBusy(false);
    }
  };
  const cfgError = cfg.url || cfg.key ? validateConfig({ url: cfg.url.trim().replace(/\/$/, ''), anonKey: cfg.key.trim() }) : null;
  const linked = st?.linkedUserId;
  const user = st?.user;
  return (
    <div>
      <PageHeader title="Account & Sync" subtitle="Optional. Sign in to use Student Hub on your iPhone with live sync. Everything keeps working on this device without an account." actions={<SyncDot />} />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card title="Your account" icon={LogIn}>
          <div className="flex items-center gap-2 flex-wrap mb-3 text-[12px]" data-testid="cloud-mode">
            {st?.mode === 'builtin' && <Badge tone="ok">Student Hub cloud</Badge>}
            {st?.mode === 'custom' && <Badge tone="accent">Custom project</Badge>}
            {st?.mode === 'none' && <Badge tone="muted">Local only</Badge>}
            {st?.buildMode && <Badge tone="muted">{st.buildMode === 'production' ? 'Production build' : 'Development build'}</Badge>}
            {st?.projectHost && <span className="text-subtle">{st.projectHost}</span>}
          </div>
          {!st ? <div className="text-[13px] text-subtle">Checking…</div> : st.mode === 'none' ? (
            <div className="text-[13px] text-muted space-y-2" data-testid="no-cloud">
              <p>This copy of Student Hub was built without a shared cloud, so there is no account to sign in to yet. Everything works on this {deviceWord} without one.</p>
              <p className="text-[12.5px]">To sync with an iPhone, whoever distributes the app sets up the free cloud once (docs/OWNER-SETUP.md) and rebuilds it — or you can connect your own project under <b>Advanced</b> below.</p>
            </div>
          ) : user ? (
            <div className="space-y-3 text-[13px]">
              <div className="flex items-center gap-2"><Check size={15} className="text-ok" /> Signed in as <b>{user.email}</b>{!user.confirmed && <Badge tone="warn">email not confirmed</Badge>}</div>
              {!st.persistentSession && (
                <div role="status" data-testid="keychain-warning" className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-[12px] text-warn space-y-1.5">
                  <div>{st.secure?.message ?? 'The macOS Keychain is unavailable, so your session is kept in memory only — you will need to sign in again after restarting.'}</div>
                  <Button size="sm" data-testid="keychain-retry" disabled={busy} onClick={() => go(async () => { const r: any = await api.cloud.cmd('retryKeychain'); await refresh(); if (r?.state !== 'ok') throw new Error(r?.message ?? 'The Keychain still refused.'); }, 'Sign-in saved with your Keychain')}>Try the Keychain again</Button>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" icon={Key} onClick={() => setPw({ password: '', confirm: '' })}>Change password</Button>
                <Button size="sm" icon={LogOut} onClick={() => go(() => api.cloud.cmd('signOut'), 'Signed out — your data stays on this device')}>Sign out</Button>
                <Button size="sm" variant="ghost" onClick={() => go(() => api.cloud.cmd('signOutEverywhere'), 'Signed out on all devices')}>Sign out everywhere</Button>
              </div>
            </div>
          ) : auth.mode === 'reset' || auth.mode === 'confirm' ? (
            <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), auth.mode === 'reset'
              ? go(() => api.cloud.cmd('completeReset', { email: auth.email, code: auth.code, password: auth.password }), 'Password changed — you are signed in')
              : go(() => api.cloud.cmd('confirmSignup', { email: auth.email, code: auth.code }), 'Email confirmed — you are signed in'))}>
              <p className="text-[12.5px] text-muted">{auth.mode === 'reset' ? <>We emailed a code to <b>{auth.email}</b>. Type it here with a new password. (The code works on any device, even if the link in the email opens somewhere else.)</> : <>Type the code from the confirmation email sent to <b>{auth.email}</b>, or open the link in that email and then sign in.</>}</p>
              <Field label="6-digit code from the email"><Input inputMode="numeric" autoComplete="one-time-code" value={auth.code} onChange={(e) => setAuth({ ...auth, code: e.target.value })} /></Field>
              {auth.mode === 'reset' && <Field label="New password" hint="At least 10 characters."><PasswordInput autoComplete="new-password" value={auth.password} onChange={(v) => setAuth({ ...auth, password: v })} /></Field>}
              <div className="flex gap-2 flex-wrap">
                <Button type="submit" variant="primary" disabled={busy || !auth.code}>{auth.mode === 'reset' ? 'Set new password' : 'Confirm email'}</Button>
                <Button type="button" variant="ghost" disabled={busy || cd.left > 0} onClick={() => go(async () => { await api.cloud.cmd(auth.mode === 'reset' ? 'resetPassword' : 'resendSignup', { email: auth.email }); cd.start(); }, 'A new code is on its way')}>{cd.left > 0 ? `New code in ${cd.left}s` : 'Send a new code'}</Button>
                <Button type="button" variant="ghost" onClick={() => setAuth({ ...auth, mode: 'signin', code: '' })}>Back to sign in</Button>
              </div>
            </form>
          ) : (
            <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), auth.mode === 'signin'
              ? go(() => api.cloud.cmd('signIn', auth), 'Signed in')
              : passwordProblem(auth.password, auth.confirm) ? toast(passwordProblem(auth.password, auth.confirm)!, 'danger')
              : go(() => api.cloud.cmd('signUp', { name: auth.name, email: auth.email, password: auth.password, invite: auth.invite }).then((r: any) => r?.needsConfirmation && (cd.start(), setAuth((x) => ({ ...x, mode: 'confirm', password: '', confirm: '' }))))))}>
              <p className="text-[12.5px] text-muted">{auth.mode === 'signin' ? 'Sign in to use Student Hub on your iPhone with live sync. Optional — nothing changes on this device until you choose to link it.' : 'Create a free account with your email. Use a password you don’t use anywhere else.'}</p>
              {auth.mode === 'signup' && <Field label="Name"><Input autoComplete="name" value={auth.name} onChange={(e) => setAuth({ ...auth, name: e.target.value })} /></Field>}
              <Field label="Email"><Input type="email" autoComplete="email" value={auth.email} onChange={(e) => setAuth({ ...auth, email: e.target.value })} /></Field>
              <Field label="Password" hint={auth.mode === 'signup' ? 'At least 10 characters.' : undefined}><PasswordInput autoComplete={auth.mode === 'signup' ? 'new-password' : 'current-password'} value={auth.password} onChange={(v) => setAuth({ ...auth, password: v })} /></Field>
              {auth.mode === 'signup' && <Field label="Confirm password"><PasswordInput autoComplete="new-password" value={auth.confirm} onChange={(v) => setAuth({ ...auth, confirm: v })} /></Field>}
              {auth.mode === 'signup' && <Field label="Invitation code" hint="Accounts are by invitation: ask the person who invited you."><Input autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={24} value={auth.invite} onChange={(e) => setAuth({ ...auth, invite: e.target.value })} className="font-mono tracking-[0.12em]" /></Field>}
              {auth.mode === 'signup' && <p className="text-[11.5px] text-subtle">{PRIVACY_NOTE} {COMMUNITY_NOTE}</p>}
              <div className="flex gap-2 flex-wrap">
                <Button type="submit" variant="primary" disabled={busy}>{auth.mode === 'signin' ? 'Sign in' : 'Create account'}</Button>
                <Button type="button" variant="ghost" onClick={() => setAuth({ ...auth, mode: auth.mode === 'signin' ? 'signup' : 'signin' })}>{auth.mode === 'signin' ? 'Create an account' : 'I have an account'}</Button>
                {auth.mode === 'signin' && <Button type="button" variant="ghost" onClick={() => auth.email ? go(async () => { await api.cloud.cmd('resetPassword', { email: auth.email }); setAuth((x) => ({ ...x, mode: 'reset', password: '', code: '' })); }, 'If that email has an account, a reset code is on its way') : toast('Type your email first', 'info')}>Forgot password</Button>}
              </div>
            </form>
          )}
        </Card>
        <Card title="Get Student Hub on iPhone" icon={Smartphone}>
          {st?.webAppUrl ? (
            <div className="flex gap-4 items-start flex-wrap">
              <QrCode text={st.webAppUrl} label={`QR code for ${st.webAppUrl}`} />
              <div className="flex-1 min-w-[200px] text-[12.5px] text-muted space-y-2">
                <div className="flex items-center gap-2"><code className="text-[12px] text-fg break-all" data-testid="web-app-url">{st.webAppUrl}</code></div>
                <Button size="sm" icon={Copy} onClick={() => { navigator.clipboard?.writeText(st.webAppUrl).then(() => toast('Link copied'), () => toast('Copy failed — select the link instead', 'danger')); }}>Copy link</Button>
                <ol className="list-decimal pl-4 space-y-0.5">
                  <li>Scan the code with the iPhone camera (or open the link in <b>Safari</b>).</li>
                  <li>Tap <b>Share</b> → <b>Add to Home Screen</b>.</li>
                  <li>Open it from the Home Screen and sign in with the same account.</li>
                  <li>Allow notifications when asked (iOS 16.4 or later).</li>
                </ol>
              </div>
            </div>
          ) : <div className="text-[13px] text-subtle" data-testid="no-web-url">This build doesn’t include the iPhone web app address yet. The person who distributes the app sets it in cloud.config.json (docs/OWNER-SETUP.md).</div>}
        </Card>
        <Card title="Link this device’s data" icon={Link2} className="lg:col-span-2">
          {!user ? <div className="text-[13px] text-subtle">Sign in first.</div> : linked && linked !== user.id ? (
            <div className="space-y-2 text-[13px]">
              <div className="text-danger flex items-center gap-2"><AlertTriangle size={15} /> This Mac’s data belongs to a different account. Nothing has been uploaded.</div>
              <div className="text-muted">Sign in with the original account, or switch this Mac to <b>{user.email}</b>: a verified backup of the current data is saved first, then this Mac shows only that account’s data.</div>
              <Button size="sm" variant="danger" onClick={async () => (await confirm({ title: `Switch this Mac to ${user.email}?`, message: 'Your current local data is backed up first and then replaced with this account’s cloud data.', danger: true, confirmLabel: 'Back up and switch', typeToConfirm: 'SWITCH' })) && go(() => api.cloud.cmd('switchAccount', { userId: user.id }), 'Switched account')}>Back up and switch account</Button>
            </div>
          ) : linked ? (
            <div className="space-y-3 text-[13px]">
              <div className="flex items-center gap-2 flex-wrap"><Check size={15} className="text-ok" /> Linked · {st.sync?.message} {st.sync?.lastSyncAt && <span className="text-muted">· last synced {fmtTs(st.sync.lastSyncAt)}</span>}{st.sync?.pending > 0 && <Badge tone="warn">{st.sync.pending} pending</Badge>}</div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" icon={RefreshCw} disabled={busy} onClick={() => go(() => api.cloud.cmd('syncNow'))}>Sync now</Button>
                <Button size="sm" variant="ghost" onClick={() => go(async () => setVerify(await api.cloud.cmd('verify')))}>Verify cloud copy</Button>
                <Button size="sm" variant="ghost" onClick={async () => (await confirm({ title: 'Stop syncing this Mac?', message: 'Your data stays on this Mac and in the cloud. You can link again later.', confirmLabel: 'Stop syncing' })) && go(() => api.cloud.cmd('unlink'), 'Sync stopped')}>Stop syncing</Button>
              </div>
              <Checkbox checked={s.sync.include_documents} onChange={(v) => saveSettings({ sync: { include_documents: v } })} label="Also upload attachments, timetable images and report cards to my private cloud storage (needed to open them on iPhone)" />
              {st.fileSync && (
                <div data-testid="file-sync" className={st.fileSync.status === 'failed' ? 'rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-[12px] text-warn' : 'text-[12px] text-muted'}>
                  <b>Documents:</b>{' '}
                  {st.fileSync.status === 'failed' ? `${st.fileSync.failed.length} not uploaded (records are synced separately and are fine).` : st.fileSync.status === 'uploading' ? `uploading ${st.fileSync.pending}…` : st.fileSync.at ? `up to date${st.fileSync.uploaded ? ` · ${st.fileSync.uploaded} uploaded ${fmtTs(st.fileSync.at)}` : ''}.` : 'waiting for the next sync.'}
                  {st.fileSync.status === 'failed' && <ul className="mt-1 list-disc pl-4">{st.fileSync.failed.slice(0, 5).map((f: any, i: number) => <li key={i}>{f.name}: {f.reason}</li>)}</ul>}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3 text-[13px]">
              <p className="text-muted">Upload this Mac’s academic data to <b>{user.email}</b>. A full backup is saved first, records keep their IDs, and nothing is merged into another account without your confirmation. If the upload is interrupted, run it again — it won’t create duplicates.</p>
              <Button variant="primary" disabled={busy} onClick={() => go(async () => setPreview(await api.cloud.cmd('preview')))}>Review what will be uploaded</Button>
            </div>
          )}
        </Card>
        {conflicts.length > 0 && (
          <Card title={`Changes to review (${conflicts.length})`} icon={AlertTriangle} className="lg:col-span-2">
            <p className="text-[12.5px] text-muted mb-2">These were changed on two devices at the same time. Both versions are kept until you choose.</p>
            {conflicts.map((c) => (
              <div key={c.id} className="border border-line rounded-lg p-3 mb-2 text-[12.5px]">
                <div className="font-medium mb-1">{c.tbl.replace('_', ' ')} · {(c.local ?? c.remote)?.title ?? (c.local ?? c.remote)?.name ?? c.row_id}</div>
                <ConflictTable c={c} />
                <div className="flex gap-2 mt-2"><Button size="sm" onClick={() => go(() => api.cloud.cmd('resolve', { id: c.id, keep: 'local' }), 'Kept this Mac’s version')}>Keep this Mac’s</Button><Button size="sm" onClick={() => go(() => api.cloud.cmd('resolve', { id: c.id, keep: 'remote' }), 'Kept the other version')}>Keep other device’s</Button></div>
              </div>
            ))}
          </Card>
        )}
        {user && (
          <Card title="Devices" icon={Smartphone}>
            {devices.length ? devices.map((d) => <div key={d.device_id} className="flex items-center gap-2 text-[12.5px] py-1"><span className="flex-1">{d.name || d.device_id} <span className="text-subtle">{d.platform}</span>{d.push && <Badge tone="ok" className="ml-1">push</Badge>}</span><span className="text-subtle">{fmtTs(d.last_seen)}</span>{d.device_id !== st.deviceId && <button className="text-danger text-[12px]" onClick={() => go(() => api.cloud.cmd('removeDevice', { deviceId: d.device_id }))}>Remove</button>}</div>) : <div className="text-[13px] text-subtle">No devices registered yet.</div>}
          </Card>
        )}
        <Card title="Advanced: use your own Supabase project" icon={Cloud} className="lg:col-span-2">
          <details data-testid="advanced-cloud" open={st?.mode === 'custom' || undefined}>
            <summary className="cursor-pointer text-[12.5px] text-muted">Only if you run your own project (for example, the setup from Student Hub 2.0.0). Most students should just sign in above.</summary>
            <div className="space-y-3 mt-3 max-w-xl">
              <Field label="Project URL"><Input value={cfg.url} onChange={(e) => setCfg({ ...cfg, url: e.target.value })} placeholder="https://abcdefgh.supabase.co" /></Field>
              <Field label="Publishable (anon) key" hint="Designed to be public: Row Level Security on the server keeps every account private. Never paste the service-role or secret key."><Input value={cfg.key} onChange={(e) => setCfg({ ...cfg, key: e.target.value })} placeholder="sb_publishable_… or eyJ…" /></Field>
              {cfgError && <div className="text-[12.5px] text-danger">{cfgError}</div>}
              <div className="flex gap-2 flex-wrap">
                <Button variant="primary" disabled={!!cfgError || !cfg.url || !cfg.key} onClick={() => go(() => saveSettings({ sync: { supabase_url: cfg.url.trim().replace(/\/$/, ''), anon_key: cfg.key.trim() } }), 'Saved — sign in with an account on that project')}>Use this project</Button>
                {st?.mode === 'custom' && (
                  <Button variant="ghost" onClick={async () => (await confirm({ title: st.buildMode === 'production' ? 'Switch back to the Student Hub cloud?' : 'Remove the custom project?', message: 'You are signed out of the custom project. Nothing on this device is deleted, and nothing is uploaded to another account without your confirmation.', confirmLabel: 'Switch' })) && go(async () => { await api.cloud.cmd('signOut').catch(() => {}); await saveSettings({ sync: { supabase_url: '', anon_key: '', enabled: false } }); setCfg({ url: '', key: '' }); }, 'Custom project removed')}>{st.buildMode === 'production' ? 'Use the Student Hub cloud instead' : 'Remove custom project'}</Button>
                )}
              </div>
            </div>
          </details>
        </Card>
        <Card title="Privacy & free limits" icon={ShieldCheck}>
          {usage?.max_records && (
            <div className="mb-3 space-y-1.5 text-[12px]" data-testid="usage">
              <UsageBar label="Records" used={usage.records} max={usage.max_records} />
              <UsageBar label="Record data" used={usage.bytes} max={usage.max_bytes} bytes />
              <UsageBar label="Files" used={usage.file_bytes} max={usage.max_file_bytes} bytes />
            </div>
          )}
          <ul className="text-[12.5px] text-muted list-disc pl-4 space-y-1">
            <li>Each account can only read its own rows and files. This is enforced by the database itself (Row Level Security), not only by the app.</li>
            <li>Data is encrypted in transit and at rest by the provider, but it is <b>not end-to-end encrypted</b>: whoever administers the cloud project (the person who set it up) can technically access its database. Passwords are stored only as hashes by the sign-in service.</li>
            <li>The shared cloud uses a free plan with a fair-use allowance per account. If yours is full, new changes stay on your devices and nothing is deleted.</li>
            <li>No advertising, analytics or telemetry. Nothing is sent to an AI service unless you choose to.</li>
            <li>Ask a parent or guardian if you are under the minimum age for online accounts in your country.</li>
          </ul>
          {user && <Button size="sm" variant="ghost" icon={Trash2} className="mt-3 !text-danger" onClick={async () => (await confirm({ title: 'Delete your account?', message: 'Your cloud data and uploaded documents are permanently deleted. Data on this device is not affected.', danger: true, confirmLabel: 'Delete account', typeToConfirm: 'DELETE MY ACCOUNT' })) && go(() => api.cloud.cmd('deleteAccount'), 'Account deleted')}>Delete account</Button>}
        </Card>
      </div>
      <Modal open={!!preview} onClose={() => setPreview(null)} title="Link this Mac to your account" width={560} footer={<><Button onClick={() => setPreview(null)}>Cancel</Button><Button variant="primary" disabled={busy} onClick={() => go(async () => { const r = await api.cloud.cmd('link', { userId: preview.userId }); setPreview(null); setVerify(r); }, 'Upload finished')}>{busy ? 'Uploading…' : preview?.remoteTotal ? 'Merge and upload' : 'Upload'}</Button></>}>
        {preview && (
          <div className="space-y-3 text-[13px]">
            <div>This Mac: <b>{preview.localTotal}</b> records · Cloud account: <b>{preview.remoteTotal}</b> records</div>
            {preview.remoteTotal > 0 && <div className="rounded-lg border border-warn/30 bg-warn/[0.06] p-2.5 text-[12.5px]"><Info size={13} className="inline mr-1" />This account already has data (perhaps from another device). Records are merged by ID; where the same record was changed on both sides, both versions are kept for you to review.</div>}
            <div className="grid grid-cols-3 gap-1.5 text-[12px]">{Object.entries(preview.local).filter(([, n]) => (n as number) > 0).map(([t, n]) => <div key={t} className="bg-hover rounded-md px-2 py-1"><span className="text-muted">{t.replace('_', ' ')}</span> <b>{n as number}</b></div>)}</div>
            <div className="text-muted text-[12px]">A full backup is created before uploading. Attachments upload only if you turn that on afterwards.</div>
          </div>
        )}
      </Modal>
      <Modal open={!!pw} onClose={() => setPw(null)} title="Change password" width={420} footer={<><Button onClick={() => setPw(null)}>Cancel</Button><Button variant="primary" disabled={busy || !!(pw && passwordProblem(pw.password, pw.confirm))} onClick={() => go(async () => { await api.cloud.cmd('changePassword', { password: pw!.password }); setPw(null); }, 'Password changed')}>Change password</Button></>}>
        {pw && (
          <div className="space-y-3">
            <Field label="New password" hint="At least 10 characters."><PasswordInput autoComplete="new-password" value={pw.password} onChange={(v) => setPw({ ...pw, password: v })} autoFocus /></Field>
            <Field label="Confirm new password" hint={pw.confirm && passwordProblem(pw.password, pw.confirm) ? passwordProblem(pw.password, pw.confirm) : undefined}><PasswordInput autoComplete="new-password" value={pw.confirm} onChange={(v) => setPw({ ...pw, confirm: v })} /></Field>
          </div>
        )}
      </Modal>
      <Modal open={!!verify} onClose={() => setVerify(null)} title={verify?.ok ? 'Cloud copy verified' : 'Upload incomplete'} width={480} footer={<Button onClick={() => setVerify(null)}>Close</Button>}>
        {verify && (
          <div className="text-[12.5px]">
            <div className="font-medium mb-1">Records</div>
            <div className={(verify.recordsOk ?? verify.ok) ? 'text-ok mb-2' : 'text-warn mb-2'}>{(verify.recordsOk ?? verify.ok) ? 'Every record on this Mac is in the cloud.' : `${verify.pending} change(s) still queued — they will retry automatically, or press Sync now.`}</div>
            <table className="w-full"><tbody>{verify.rows.filter((r: any) => r.local || r.cloud).map((r: any) => <tr key={r.table} className="border-b border-line/60"><td className="py-1">{r.table.replace('_', ' ')}</td><td className="text-right tabular">{r.local}</td><td className="text-right tabular">{r.cloud}</td><td className="w-6 text-right">{r.cloud >= r.local ? <Check size={12} className="text-ok inline" /> : <AlertTriangle size={12} className="text-warn inline" />}</td></tr>)}</tbody></table>
            <div className="font-medium mt-3 mb-1">Documents</div>
            {!verify.files ? <div className="text-muted">Document upload is off, so attachments stay on this Mac only.</div> : !verify.files.checked ? <div className="text-muted">This connection cannot list stored files.</div> : (
              <div data-testid="verify-files" className={verify.files.missing.length ? 'text-warn' : 'text-ok'}>
                {verify.files.present} of {verify.files.total} documents are in your private cloud storage.
                {verify.files.missing.length > 0 && <ul className="mt-1 list-disc pl-4 text-fg">{verify.files.missing.slice(0, 10).map((n: string, i: number) => <li key={i}>{n} — missing or failed{verify.fileSync?.failed?.find((f: any) => f.name === n)?.reason ? `: ${verify.fileSync.failed.find((f: any) => f.name === n).reason}` : ''}</li>)}</ul>}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
function ConflictTable({ c }: { c: any }) {
  const v = compareVersions(c.local, c.remote);
  const other = c.from_device ? `${c.from_device}${c.from_at ? ` · ${fmtTs(c.from_at)}` : ''}` : 'Other device';
  if (v.deletedMine || v.deletedTheirs) return <div className="text-[12.5px]" data-testid="conflict-deleted">{v.deletedTheirs ? `${other} deleted this; this Mac still has it.` : `This Mac deleted this; ${other} changed it.`}</div>;
  return (
    <table className="w-full text-[12.5px]" data-testid="conflict-table">
      <thead><tr className="text-left text-muted"><th className="font-medium py-1 pr-2">What changed</th><th className="font-medium py-1 pr-2">This Mac{c.local?.updated_at ? ` · ${fmtTs(c.local.updated_at)}` : ''}</th><th className="font-medium py-1">{other}</th></tr></thead>
      <tbody>{v.rows.map((r) => <tr key={r.field} className="border-t border-line/60 align-top"><td className="py-1 pr-2 text-muted">{r.label}</td><td className="py-1 pr-2 break-words">{r.mine}</td><td className="py-1 break-words">{r.theirs}</td></tr>)}</tbody>
    </table>
  );
}

function UsageBar({ label, used, max, bytes }: { label: string; used: number; max: number; bytes?: boolean }) {
  const pct = Math.min(100, Math.round((used / Math.max(max, 1)) * 100));
  const f = (n: number) => (bytes ? `${(n / 1048576).toFixed(n < 1048576 ? 2 : 1)} MB` : String(n));
  return (
    <div>
      <div className="flex justify-between text-muted"><span>{label}</span><span className="tabular">{f(used)} / {f(max)}</span></div>
      <div className="h-1.5 rounded-full bg-hover overflow-hidden"><div className={pct >= 90 ? 'h-full bg-warn' : 'h-full bg-accent'} style={{ width: `${pct}%` }} /></div>
    </div>
  );
}
