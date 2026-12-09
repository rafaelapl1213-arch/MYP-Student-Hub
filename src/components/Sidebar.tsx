import { useEffect, useState } from 'react';
import { Sun, CalendarRange, ListTodo, GraduationCap, Timer, BookOpen, ChevronDown, Search, Plus, NotebookPen, FileText, BarChart3, Library, Archive, Settings as SettingsIcon, Cloud, Bell, Sparkles, Award, MoreHorizontal, Star, CornerUpLeft, Trophy } from 'lucide-react';
import { useNav, type Page } from '../lib/nav';
import { useNow, useSettings, useSubjects, useAllTable, useTable, useYear, saveSettings } from '../lib/store';
import { cx, SubjectDot, Kbd } from './ui';
import { isOverdue } from '../../shared/insights';
import { useQuickAdd } from './QuickAdd';
import { api } from '../lib/api';

export const PRIMARY: { page: Page; label: string; icon: any }[] = [
  { page: 'today', label: 'Today', icon: Sun },
  { page: 'timetable', label: 'Timetable', icon: CalendarRange },
  { page: 'tasks', label: 'Tasks & Calendar', icon: ListTodo },
  { page: 'grades', label: 'Grades', icon: GraduationCap },
  { page: 'assistant', label: 'AI Assistant', icon: Sparkles },
  { page: 'study', label: 'Study', icon: Timer },
  { page: 'subjects', label: 'Subjects', icon: BookOpen },
];
export const SECONDARY: { page: Page; label: string; icon: any; keywords: string; params?: Record<string, string> }[] = [
  { page: 'notes', label: 'Knowledge Bank', icon: NotebookPen, keywords: 'notes resources files pdf links knowledge bank study materials' },
  { page: 'reports', label: 'Reports', icon: FileText, keywords: 'report card interim semester transcript upload analysis official grades' },
  { page: 'analytics', label: 'Analytics', icon: BarChart3, keywords: 'charts graphs gpa trends performance predictions' },
  { page: 'years', label: 'Academic History', icon: Library, keywords: 'academic history past years archive finish new year progression ibdp periods interim semester exams' },
  { page: 'core', label: 'IB Core', icon: Award, keywords: 'tok ee cas extended essay theory of knowledge creativity activity service internal assessment ia' },
  { page: 'notifications', label: 'Notifications', icon: Bell, keywords: 'notifications reminders alerts' },
  { page: 'backup', label: 'Backup & Restore', icon: Archive, keywords: 'backup restore export import archive recovery' },
  { page: 'account', label: 'Account & Sync', icon: Cloud, keywords: 'account login sign in sync iphone cloud supabase devices' },
  { page: 'settings', label: 'Settings', icon: SettingsIcon, keywords: 'settings preferences appearance grade conversion timers sounds' },
];

export function useSyncDot() {
  const [st, setSt] = useState<{ status: string; message: string } | null>(null);
  useEffect(() => {
    api.cloud.status().then((s: any) => setSt(s?.sync ?? null)).catch(() => {});
    return api.on('cloud:state', (s) => setSt(s));
  }, []);
  return st;
}
export function SyncDot({ compact }: { compact?: boolean }) {
  const st = useSyncDot();
  const { navigate } = useNav();
  if (!st) return null;
  const color = { synced: 'bg-ok', syncing: 'bg-accent animate-pulse', pending: 'bg-warn', offline: 'bg-subtle', error: 'bg-danger', conflict: 'bg-warn', update_required: 'bg-danger', account_mismatch: 'bg-danger', not_linked: 'bg-subtle', disabled: 'bg-subtle', quota: 'bg-warn' }[st.status] ?? 'bg-subtle';
  const label = { synced: 'Synced', syncing: 'Syncing…', pending: 'Changes pending', offline: 'Offline', error: 'Sync failed', conflict: 'Needs review', update_required: 'Update required', account_mismatch: 'Account mismatch', not_linked: 'Not linked', disabled: 'Sync off', quota: 'Cloud space full' }[st.status] ?? st.status;
  return (
    <button onClick={() => navigate('account')} className="no-drag flex items-center gap-1.5 text-[11.5px] text-muted hover:text-ink" title={st.message}>
      <span className={cx('h-2 w-2 rounded-full', color)} />
      {!compact && label}
    </button>
  );
}

export function YearSwitcher() {
  const { year, years, setView, viewId, active } = useYear();
  const [open, setOpen] = useState(false);
  const { navigate } = useNav();
  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} className="no-drag w-full flex items-center gap-2 h-8 px-2.5 rounded-lg border border-line bg-panel/70 text-[12.5px] hover:bg-hover" aria-haspopup="listbox" aria-expanded={open}>
        <span className="flex-1 text-left truncate">{year ? `${year.name} · ${year.grade_level}` : 'No active year'}</span>
        {year?.status === 'archived' && <Archive size={12} className="text-subtle" />}
        <ChevronDown size={13} className="text-subtle" />
      </button>
      {open && (
        <div className="absolute z-40 mt-1 w-full card p-1 shadow-pop animate-in" role="listbox">
          {[...years].sort((a, b) => b.start_date.localeCompare(a.start_date)).map((y) => (
            <button key={y.id} role="option" aria-selected={y.id === viewId} onClick={() => (setView(y.id === active?.id ? null : y.id), setOpen(false), navigate('today'))} className={cx('w-full text-left px-2.5 py-1.5 rounded-md text-[12.5px] hover:bg-hover', y.id === viewId && 'bg-accent-soft')}>
              <div className="font-medium">{y.name}{y.id === active?.id && <span className="text-accent"> · current</span>}</div>
              <div className="text-subtle text-[11.5px]">{y.grade_level} · {y.programme.toUpperCase()}{y.status === 'archived' ? ' · archived' : ''}</div>
            </button>
          ))}
          <button onClick={() => (setOpen(false), navigate('years'))} className="w-full text-left px-2.5 py-1.5 rounded-md text-[12.5px] text-accent hover:bg-hover">Manage academic years…</button>
        </div>
      )}
    </div>
  );
}

export function Sidebar({ onSearch }: { onSearch: () => void }) {
  const { route, navigate } = useNav();
  const { active } = useSubjects();
  const notifications = useAllTable('notifications');
  const assignments = useTable('assignments');
  const settings = useSettings();
  const { wall } = useNow();
  const quick = useQuickAdd();
  const [moreOpen, setMoreOpen] = useState(true);
  const [q, setQ] = useState('');
  const unread = notifications.filter((n) => !n.read && !n.dismissed).length;
  const overdue = assignments.filter((a) => isOverdue(a, wall)).length;
  const isMac = navigator.platform.toLowerCase().includes('mac');
  const favs = settings.nav.favorites;
  const secondary = SECONDARY.filter((s) => s.page !== 'core' || settings.nav.show_ib_core).filter((s) => !q || (s.label + ' ' + s.keywords).toLowerCase().includes(q.toLowerCase()));

  const Item = ({ page, label, icon: Icon, badge, params, color, fav }: { page: Page; label: string; icon?: any; badge?: number; params?: Record<string, string>; color?: string; fav?: boolean }) => {
    const on = route.page === page && (!params || Object.entries(params).every(([k, v]) => route.params[k] === v));
    return (
      <div className="group relative">
        <button
          onClick={() => navigate(page, params)}
          className={cx('no-drag w-full flex items-center gap-2.5 h-[30px] px-2.5 rounded-lg text-[13px] transition-colors', on ? 'bg-panel text-ink font-medium shadow-card dark:bg-hover' : 'text-muted hover:text-ink hover:bg-hover/70')}
          aria-current={on ? 'page' : undefined}
        >
          {color ? <SubjectDot color={color} /> : <Icon size={15} className={on ? 'text-accent' : ''} strokeWidth={on ? 2.2 : 1.9} />}
          <span className="truncate flex-1 text-left">{label}</span>
          {!!badge && <span className={cx('text-[11px] min-w-[18px] h-[18px] px-1 rounded-full flex items-center justify-center font-semibold tabular', page === 'tasks' ? 'bg-danger/15 text-danger' : 'bg-accent text-accent-ink')}>{badge}</span>}
        </button>
        {fav !== undefined && (
          <button className={cx('absolute right-1.5 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100', fav && 'opacity-100 text-warn')} aria-label={fav ? `Unpin ${label}` : `Pin ${label}`} onClick={() => saveSettings({ nav: { favorites: fav ? favs.filter((f) => f !== page) : [...favs, page] } })}>
            <Star size={12} className={fav ? 'fill-warn' : ''} />
          </button>
        )}
      </div>
    );
  };

  return (
    <aside className="sidebar-bg w-[240px] shrink-0 border-r border-line flex flex-col h-full">
      <div className={cx('drag shrink-0', isMac ? 'h-[46px]' : 'h-3')} />
      <div className="px-3 pb-2 space-y-2">
        <div className="flex items-center gap-2.5 px-1.5">
          <div className="h-7 w-7 rounded-lg bg-gradient-to-br from-[#6d5efc] to-[#3b2fc9] flex items-center justify-center shadow-sm">
            <GraduationCap size={15} className="text-white" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-semibold tracking-tight leading-tight">MYP Student Hub</div>
            <SyncDot />
          </div>
        </div>
        <YearSwitcher />
        <div className="flex gap-1.5">
          <button onClick={() => quick.open()} className="no-drag flex-1 h-8 rounded-lg bg-accent text-accent-ink text-[12.5px] font-medium flex items-center justify-center gap-1.5 hover:brightness-110 shadow-sm">
            <Plus size={14} /> Quick Add <span className="opacity-60 text-[11px]">{isMac ? '⌘N' : 'Ctrl N'}</span>
          </button>
          <button onClick={onSearch} className="no-drag h-8 w-8 rounded-lg border border-line bg-panel/70 text-subtle flex items-center justify-center hover:text-ink" aria-label="Search (⌘K)" title="Search  ⌘K">
            <Search size={14} />
          </button>
        </div>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 pb-3 space-y-4" aria-label="Main">
        <div className="space-y-0.5">
          {PRIMARY.map((it) => <Item key={it.page} {...it} badge={it.page === 'tasks' ? overdue : undefined} />)}
          {favs.map((f) => SECONDARY.find((s) => s.page === f)).filter(Boolean).map((s) => <Item key={'f' + s!.page} page={s!.page} label={s!.label} icon={s!.icon} badge={s!.page === 'notifications' ? unread : undefined} />)}
        </div>
        <div className="space-y-0.5">
          <div className="section-title px-2.5 pb-1 pt-1">Community</div>
          <Item page="community" label="Community & Leaderboards" icon={Trophy} />
        </div>
        <div className="space-y-0.5">
          <button onClick={() => setMoreOpen(!moreOpen)} className="no-drag w-full flex items-center gap-1 px-2.5 pb-1 pt-1 section-title hover:text-muted" aria-expanded={moreOpen}>
            <ChevronDown size={11} className={cx('transition-transform', !moreOpen && '-rotate-90')} /> More
          </button>
          {moreOpen && (
            <>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a section…" className="no-drag w-full h-7 px-2.5 mb-1 rounded-md bg-transparent border border-line/70 text-[12px] placeholder:text-subtle outline-none focus:border-accent" aria-label="Find a section" />
              {secondary.map((it) => <Item key={it.page} page={it.page} label={it.label} icon={it.icon} badge={it.page === 'notifications' ? unread : undefined} fav={favs.includes(it.page)} />)}
            </>
          )}
        </div>
        {active.length > 0 && (
          <div className="space-y-0.5">
            <div className="section-title px-2.5 pb-1 pt-1">Subjects</div>
            {active.map((s) => <Item key={s.id} page="subject" params={{ id: s.id }} label={s.name + (s.level ? ` ${s.level}` : '')} color={s.color} />)}
          </div>
        )}
      </nav>
      <div className="px-4 py-2.5 border-t border-line text-[11.5px] text-subtle truncate">{settings.profile.name ? `${settings.profile.name}` : 'Local profile'} · <Kbd>{isMac ? '⌘' : 'Ctrl'} K</Kbd> to search</div>
    </aside>
  );
}

/** Phone layout: bottom tab bar + floating Quick Add. */
export function MobileTabs() {
  const { route, navigate } = useNav();
  const quick = useQuickAdd();
  const tabs: { page: Page; label: string; icon: any }[] = [
    { page: 'today', label: 'Today', icon: Sun },
    { page: 'timetable', label: 'Timetable', icon: CalendarRange },
    { page: 'tasks', label: 'Tasks', icon: ListTodo },
    { page: 'grades', label: 'Grades', icon: GraduationCap },
    { page: 'more', label: 'More', icon: MoreHorizontal },
  ];
  return (
    <>
      <button onClick={() => quick.open()} className="fixed z-40 h-14 w-14 rounded-full bg-accent text-accent-ink shadow-pop flex items-center justify-center active:scale-95" style={{ bottom: 'calc(72px + env(safe-area-inset-bottom))', right: 'calc(16px + env(safe-area-inset-right))' }} aria-label="Quick add">
        <Plus size={24} />
      </button>
      <nav className="fixed z-40 bottom-0 inset-x-0 bg-panel/95 backdrop-blur border-t border-line flex" style={{ paddingBottom: 'env(safe-area-inset-bottom)', paddingLeft: 'env(safe-area-inset-left)', paddingRight: 'env(safe-area-inset-right)' }} aria-label="Main">
        {tabs.map((t) => {
          const on = route.page === t.page || (t.page === 'more' && !tabs.some((x) => x.page === route.page));
          return (
            <button key={t.page} onClick={() => navigate(t.page)} className={cx('flex-1 flex flex-col items-center justify-center gap-0.5 h-[58px] text-[11.5px] font-medium', on ? 'text-accent' : 'text-subtle')} aria-current={on ? 'page' : undefined}>
              <t.icon size={21} strokeWidth={on ? 2.3 : 1.8} />
              {t.label}
            </button>
          );
        })}
      </nav>
    </>
  );
}

export function PastYearBanner() {
  const { isPast, year, readOnly, setView } = useYear();
  const { navigate } = useNav();
  if (!isPast || !year) return null;
  return (
    <div className="mb-4 rounded-xl border border-warn/30 bg-warn/[0.07] px-4 py-2.5 flex items-center gap-3 text-[13px]">
      <Archive size={15} className="text-warn" />
      <span className="flex-1">Viewing <b>{year.name}</b> ({year.grade_level}, {year.programme.toUpperCase()}){readOnly ? ' — archived and read-only.' : year.status === 'archived' ? ' — unlocked for corrections.' : '.'}</span>
      <button className="text-accent font-medium flex items-center gap-1" onClick={() => (setView(null), navigate('today'))}><CornerUpLeft size={14} /> Return to current year</button>
    </div>
  );
}
