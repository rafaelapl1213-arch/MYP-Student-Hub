import { useEffect, useState } from 'react';
import { Archive, Download, Upload, FolderOpen, Check, AlertTriangle, FileArchive, Database, Settings2, Paperclip } from 'lucide-react';
import { Button, Card, Field, Modal, PageHeader, Select, Badge, useDialogs } from '../components/ui';
import { api } from '../lib/api';
import { useSettings, saveSettings } from '../lib/store';
import { fileSize, fmtTs } from '../lib/format';

export function Backup() {
  const s = useSettings();
  const { toast, confirm } = useDialogs();
  const [list, setList] = useState<any[]>([]);
  const [inspect, setInspect] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => api.backup.list().then(setList).catch(() => {});
  useEffect(() => void refresh(), []);
  const run = async (fn: () => Promise<any>, ok: (r: any) => string) => {
    setBusy(true);
    try {
      const r = await fn();
      if (r) toast(ok(r));
      refresh();
    } catch (e: any) {
      toast(e.message, 'danger');
    } finally {
      setBusy(false);
    }
  };
  const restore = async () => {
    if (inspect?.legacy) {
      const r = await api.backup.inspect(inspect.file);
      if (!(await confirm({ title: 'Restore a version 1 JSON backup?', message: 'Records are merged: newer versions of each item win. A safety backup is made first.', confirmLabel: 'Merge' }))) return;
      const out = await api.backup.restore('merge');
      toast(`Merged: ${out.result.added} added, ${out.result.updated} updated`);
      void r;
      return setInspect(null);
    }
    if (!(await confirm({ title: 'Replace your data with this backup?', message: 'A full safety backup of your current data is created first, then the app restarts with the restored data.', danger: true, confirmLabel: 'Restore and restart', typeToConfirm: 'RESTORE' }))) return;
    await api.archive.restore();
  };
  return (
    <div>
      <PageHeader title="Backup & Restore" subtitle="Full backups include your database, every attachment and settings — never account passwords or sign-in tokens." />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card title="Create a backup" icon={FileArchive}>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={Archive} disabled={busy} onClick={() => run(() => api.archive.create({}), () => 'Full backup saved and verified')}>Back up now</Button>
            <Button icon={Download} disabled={busy} onClick={() => run(() => api.archive.create({ saveAs: true }), () => 'Portable backup saved')}>Save portable backup…</Button>
          </div>
          <div className="text-[12.5px] text-muted mt-3">Each backup is a single <code>.mypbackup</code> file with SHA-256 checksums. It is checked right after writing. Copy it to iCloud Drive or a USB stick for safekeeping.</div>
          <div className="grid grid-cols-2 gap-3 mt-4">
            <Field label="Automatic backups"><Select value={s.backup.auto} onChange={(e) => saveSettings({ backup: { auto: e.target.value } })}><option value="off">Off</option><option value="daily">Daily</option><option value="weekly">Weekly</option></Select></Field>
            <Field label="Keep automatic backups" hint="Only old automatic backups are pruned; manual and safety backups are never deleted."><Select value={s.backup.keep} onChange={(e) => saveSettings({ backup: { keep: +e.target.value } })}>{[5, 10, 20, 50].map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field>
          </div>
        </Card>
        <Card title="Restore" icon={Upload}>
          <Button icon={Upload} onClick={async () => { try { const r = await api.archive.inspect(null); if (r) setInspect(r); } catch (e: any) { toast(e.message, 'danger'); } }}>Choose a backup file…</Button>
          <div className="text-[12.5px] text-muted mt-3">Accepts <code>.mypbackup</code> (version 2), <code>.sqlite</code> database copies, including the automatic <b>pre-migration</b> backups, and version 1 <code>.json</code> backups. You see a preview and integrity check before anything changes.</div>
        </Card>
        <Card title="Export" icon={Download}>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={Database} onClick={() => run(() => api.archive.exportDatabase(), () => 'Database exported')}>Database (.sqlite)</Button>
            <Button size="sm" icon={Paperclip} onClick={() => run(() => api.archive.exportAttachments(), (r) => `${r.count} attachments exported`)}>All attachments (.zip)</Button>
            <Button size="sm" icon={Settings2} onClick={() => run(() => api.archive.exportSettings(), () => 'Settings exported')}>Settings</Button>
            <Button size="sm" onClick={() => run(() => api.backup.saveAs(), () => 'JSON exported')}>JSON</Button>
            <Button size="sm" onClick={() => run(() => api.backup.exportCsv(), () => 'CSV files exported')}>CSV</Button>
          </div>
        </Card>
        <Card title="If something goes wrong" icon={AlertTriangle}>
          <ul className="text-[12.5px] text-muted list-disc pl-4 space-y-1">
            <li>Before any database upgrade, an exact copy is saved as <code>pre-migration-schema…sqlite</code> in the Backups folder.</li>
            <li>If the app cannot open its data, it changes nothing and shows where the backups are.</li>
            <li>To roll back to version 1: reinstall 1.0.0, then restore the pre-migration <code>.sqlite</code> backup here — not the upgraded database, which an older version refuses to open.</li>
          </ul>
          <Button size="sm" variant="ghost" icon={FolderOpen} className="mt-2" onClick={() => api.app.openFolder('backups')}>Show Backups folder</Button>
        </Card>
      </div>
      <Card title="Backups on this Mac" className="mt-4">
        <div className="divide-y divide-line max-h-96 overflow-y-auto">
          {list.map((b) => (
            <div key={b.file} className="flex items-center gap-3 py-2 text-[12.5px]">
              <Badge tone={b.name.startsWith('pre-migration') ? 'warn' : b.kind === 'manual' ? 'accent' : 'muted'}>{b.name.startsWith('pre-migration') ? 'pre-migration' : b.name.startsWith('year-end') ? 'year-end' : b.kind}</Badge>
              <span className="flex-1 truncate">{b.name}</span>
              <span className="text-subtle">{fileSize(b.size)} · {fmtTs(b.created)}</span>
              <Button size="sm" variant="ghost" onClick={async () => { try { setInspect(await api.archive.inspect(b.file)); } catch (e: any) { toast(e.message, 'danger'); } }}>Restore…</Button>
            </div>
          ))}
          {!list.length && <div className="text-[13px] text-subtle py-2">No backups yet.</div>}
        </div>
      </Card>
      <Modal open={!!inspect} onClose={() => setInspect(null)} title="Backup preview" width={560} footer={<><Button onClick={() => setInspect(null)}>Cancel</Button><Button variant="danger" disabled={!inspect?.legacy && !inspect?.preview?.ok} onClick={restore}>Restore…</Button></>}>
        {inspect && (
          <div className="space-y-3 text-[13px]">
            <div className="text-muted break-all">{inspect.file}</div>
            {inspect.legacy ? <div>Version 1 JSON backup — it will be merged into your current data.</div> : inspect.preview.ok ? (
              <>
                <div className="flex items-center gap-2 text-ok"><Check size={15} /> Verified (checksums and database integrity){inspect.preview.manifest ? ` · created ${fmtTs(inspect.preview.manifest.created_at)} by version ${inspect.preview.manifest.app_version} (schema ${inspect.preview.manifest.schema_version})` : ''}</div>
                <div className="grid grid-cols-3 gap-1.5 text-[12px]">{Object.entries(inspect.preview.counts).filter(([, n]) => (n as number) > 0).map(([t, n]) => <div key={t} className="bg-hover rounded-md px-2 py-1"><span className="text-muted">{t.replace('_', ' ')}</span> <b>{n as number}</b></div>)}</div>
                <div className="text-muted">{inspect.preview.attachments} attachment file(s).</div>
              </>
            ) : <div className="text-danger">{inspect.preview.errors.join(' · ')}</div>}
          </div>
        )}
      </Modal>
    </div>
  );
}
