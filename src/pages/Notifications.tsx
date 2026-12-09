import { useEffect, useState } from 'react';
import { Bell, Check, CheckCheck, Clock, Trash2, BellOff, AlarmClock, History } from 'lucide-react';
import { Button, Card, Empty, PageHeader, Segmented, cx, useDialogs, Badge, IconButton } from '../components/ui';
import { useNav } from '../lib/nav';
import { useSettings, useTable, saveSettings } from '../lib/store';
import { api, db } from '../lib/api';
import { fmtTs } from '../lib/format';
import type { ReminderCandidate } from '../../shared/reminders';

export function Notifications() {
  const { route, navigate } = useNav();
  const all = useTable('notifications');
  const settings = useSettings();
  const { toast, confirm } = useDialogs();
  const [filter, setFilter] = useState<'all' | 'unread' | 'missed'>((route.params.filter as any) ?? 'all');
  const [upcoming, setUpcoming] = useState<ReminderCandidate[]>([]);
  useEffect(() => {
    api.notify.upcoming().then(setUpcoming).catch(() => {});
  }, [all.length, settings]);
  const list = all
    .filter((n) => !n.dismissed && (filter === 'all' || (filter === 'unread' ? !n.read : n.missed)))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const open = (n: (typeof all)[number]) => {
    if (!n.read) db.update('notifications', n.id, { read: true });
    if (n.ref_type === 'assignment' && n.ref_id) navigate('assignment', { id: n.ref_id });
    else if (n.ref_type === 'exam') navigate('revision', { exam: n.ref_id ?? '' });
    else if (n.ref_type === 'event' || n.ref_type === 'study_session') navigate('calendar');
    else if (n.ref_type === 'overdue') navigate('assignments', { filter: 'overdue' });
    else if (n.ref_type === 'weekly') navigate('planner');
  };
  const paused = settings.notifications.paused_until && Date.parse(settings.notifications.paused_until) > Date.now();
  const unread = all.filter((n) => !n.read && !n.dismissed);

  return (
    <div>
      <PageHeader
        title="Notifications"
        subtitle="Every reminder is also kept here, including ones delivered during quiet hours or while paused."
        actions={
          <>
            <Segmented value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'unread', label: `Unread${unread.length ? ' · ' + unread.length : ''}` }, { value: 'missed', label: 'Missed' }]} />
            <Button icon={CheckCheck} onClick={async () => { for (const n of unread) await db.update('notifications', n.id, { read: true }); }} disabled={!unread.length}>Mark all read</Button>
          </>
        }
      />
      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-8">
          <div className="card divide-y divide-line">
            {list.map((n) => (
              <div key={n.id} className={cx('flex items-start gap-3 px-4 py-3 group', !n.read && 'bg-accent-soft/30')}>
                <div className={cx('h-2 w-2 rounded-full mt-1.5 shrink-0', n.read ? 'bg-transparent' : 'bg-accent')} />
                <button className="flex-1 text-left min-w-0" onClick={() => open(n)}>
                  <div className="text-[13.5px] font-medium flex items-center gap-2">{n.title}{n.missed && <Badge tone="warn">Missed while closed</Badge>}</div>
                  {n.body && <div className="text-[12.5px] text-muted mt-0.5">{n.body}</div>}
                  <div className="text-[11.5px] text-subtle mt-1">{fmtTs(n.created_at)}</div>
                </button>
                <div className="flex opacity-60 group-hover:opacity-100">
                  {n.dedupe_key && <IconButton icon={Clock} label="Snooze 1 hour" onClick={async () => { try { await api.notify.snooze(n.id, 60); toast('Snoozed for 1 hour'); } catch (e: any) { toast(e.message, 'danger'); } }} />}
                  <IconButton icon={n.read ? Bell : Check} label={n.read ? 'Mark unread' : 'Mark read'} onClick={() => db.update('notifications', n.id, { read: !n.read })} />
                  <IconButton icon={Trash2} label="Dismiss" onClick={() => db.update('notifications', n.id, { dismissed: true, read: true })} />
                </div>
              </div>
            ))}
            {!list.length && <Empty icon={Bell} title={filter === 'all' ? 'No notifications' : 'Nothing here'}>Reminders appear here when they are due.</Empty>}
          </div>
          {all.some((n) => n.dismissed) && (
            <Button size="sm" variant="ghost" className="mt-2" icon={History} onClick={async () => { if (await confirm({ title: 'Clear dismissed history?', message: 'Dismissed notifications will be permanently removed. Reminders will not repeat.', confirmLabel: 'Clear', danger: true })) for (const n of all.filter((x) => x.dismissed)) await db.remove('notifications', n.id); }}>Clear dismissed history</Button>
          )}
        </div>
        <div className="col-span-4 space-y-4">
          <Card title="Status" icon={paused ? BellOff : Bell}>
            <div className="text-[13px] space-y-2">
              <div className="flex justify-between"><span className="text-muted">Reminders</span><span className="font-medium">{!settings.notifications.enabled ? 'Off' : paused ? 'Paused' : 'On'}</span></div>
              {paused && <div className="flex justify-between"><span className="text-muted">Paused until</span><span>{fmtTs(settings.notifications.paused_until!)}</span></div>}
              <div className="flex justify-between"><span className="text-muted">Quiet hours</span><span>{settings.notifications.quiet_enabled ? `${settings.notifications.quiet_start}–${settings.notifications.quiet_end}` : 'Off'}</span></div>
            </div>
            <div className="flex gap-2 mt-3 flex-wrap">
              {paused ? <Button size="sm" onClick={() => saveSettings({ notifications: { paused_until: null } })}>Resume</Button> : <Button size="sm" icon={AlarmClock} onClick={() => saveSettings({ notifications: { paused_until: new Date(Date.now() + 3600000).toISOString() } })}>Pause 1 hour</Button>}
              <Button size="sm" variant="ghost" onClick={() => api.notify.test().then(() => toast('Test notification sent'))}>Send test</Button>
              <Button size="sm" variant="ghost" onClick={() => navigate('settings', { tab: 'notifications' })}>Settings</Button>
            </div>
            <p className="text-[11.5px] text-subtle mt-3 leading-relaxed">Notifications are delivered by MYP Student Hub while it is running — with the window open, or closed with the app still in the menu bar. If the app is fully quit, reminders due in the meantime are shown as a catch-up summary next time it opens.</p>
          </Card>
          <Card title="Coming up (48 h)" icon={Clock}>
            {upcoming.length ? (
              <div className="space-y-2">
                {upcoming.slice(0, 10).map((u) => (
                  <div key={u.key} className="text-[12.5px]">
                    <div className="font-medium">{u.title}</div>
                    <div className="text-muted">{new Date(u.fireAt).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}{u.fireAt !== u.originalFireAt && ' (after quiet hours)'}</div>
                  </div>
                ))}
              </div>
            ) : <div className="text-[13px] text-subtle">No reminders scheduled in the next 48 hours.</div>}
          </Card>
        </div>
      </div>
    </div>
  );
}
