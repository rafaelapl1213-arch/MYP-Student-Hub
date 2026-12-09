import { Community } from './pages/Community';
import { useEffect, useState, lazy, Suspense } from 'react';
import { UpdateBanner } from './components/UpdateBanner';
import { NavProvider, useNav } from './lib/nav';
import { DialogProvider, Modal, Kbd, Button, useDialogs } from './components/ui';
import { EditorsProvider, useEditors } from './components/editors';
import { QuickAddProvider, useQuickAdd } from './components/QuickAdd';
import { ItemSheetProvider } from './components/ItemSheet';
import { CollectionProvider } from './components/Achievements';
import { Sidebar, MobileTabs, PastYearBanner } from './components/Sidebar';
import { CommandPalette } from './components/CommandPalette';
import { useLoaded, useSettings } from './lib/store';
import { api } from './lib/api';
import { Onboarding } from './pages/Onboarding';
import { Welcome, type WelcomeAccount } from './pages/Welcome';
import { Today } from './pages/Today';
import { TaskDetail } from './pages/AssignmentDetail';
import { Tasks } from './pages/Tasks';
import { GradesHome } from './pages/GradesHome';
import { AlarmHost } from './components/AlarmHost';
import { Study } from './pages/Study';
import { Subjects } from './pages/Subjects';
import { SubjectPage } from './pages/Subject';
import { Notes } from './pages/Notes';
import { Notifications } from './pages/Notifications';
import { SettingsPage } from './pages/Settings';
import { More } from './pages/More';
import { Years } from './pages/Years';
import { Backup } from './pages/Backup';
import { Account } from './pages/Account';
import { Core } from './pages/Core';

// Heavier, optional areas load on demand (charts, OCR, AI chat).
const Timetable = lazy(() => import('./pages/Timetable').then((m) => ({ default: m.Timetable })));
const Reports = lazy(() => import('./pages/Reports').then((m) => ({ default: m.Reports })));
const Analytics = lazy(() => import('./pages/Analytics').then((m) => ({ default: m.Analytics })));
const Assistant = lazy(() => import('./pages/Assistant').then((m) => ({ default: m.Assistant })));

function useTheme() {
  const s = useSettings();
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = s.appearance.theme === 'dark' || (s.appearance.theme === 'system' && mq.matches);
      const root = document.documentElement;
      root.classList.toggle('dark', dark);
      root.classList.toggle('contrast', s.appearance.high_contrast);
      root.classList.toggle('reduce-motion', s.appearance.reduced_motion || window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      root.style.setProperty('--scale', String(s.appearance.font_scale));
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0e0f13' : '#f7f7f5');
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [s.appearance]);
}

export const PHONE_QUERY = '(max-width: 760px), (max-height: 500px) and (pointer: coarse)';
export function useIsPhone() {
  // A phone held sideways is wider than 760 px but short and touch-driven: keep the phone layout there too.
  const q = PHONE_QUERY;
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const h = () => setM(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);
  return m;
}

function Shell() {
  const { route, navigate } = useNav();
  const ed = useEditors();
  const quick = useQuickAdd();
  const { toast } = useDialogs();
  const phone = useIsPhone();
  const [palette, setPalette] = useState(false);
  const [sidebar, setSidebar] = useState(true);
  const [shortcuts, setShortcuts] = useState(false);
  const [migrated, setMigrated] = useState<{ from: number; backup: string | null } | null>(null);

  useEffect(() => {
    api.app.migrationInfo?.().then((m: any) => m?.migratedFrom && setMigrated({ from: m.migratedFrom, backup: m.backup })).catch(() => {});
    const offNav = api.on('navigate', (n: { page: string; params?: Record<string, string> }) => navigate(n.page, n.params));
    const offMissed = api.on('notifications:missed', (count: number) => toast(`${count} reminder${count === 1 ? '' : 's'} came due while the app was closed`, 'info', { label: 'Review', run: () => navigate('notifications', { filter: 'missed' }) }));
    const offMenu = api.on('menu', async (c: string) => {
      if (c === 'quick-add') quick.open();
      if (c === 'new-assignment') quick.open('assignment');
      if (c === 'new-event') quick.open('event');
      if (c === 'new-session') quick.open('study');
      if (c === 'new-assessment') quick.open('grade');
      if (c === 'new-note') navigate('notes', { new: String(Date.now()) });
      if (c === 'search') setPalette(true);
      if (c === 'toggle-sidebar') setSidebar((x) => !x);
      if (c === 'shortcuts') setShortcuts(true);
      if (c === 'backup') {
        try {
          await api.archive.create({});
          toast('Full backup saved and verified');
        } catch (e: any) {
          toast(e.message, 'danger');
        }
      }
    });
    const key = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') (e.preventDefault(), setPalette(true));
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'n' && api.platform === 'web') (e.preventDefault(), quick.open());
    };
    window.addEventListener('keydown', key);
    return () => (offNav(), offMenu(), offMissed(), window.removeEventListener('keydown', key));
  }, []);
  void ed;

  const page = (() => {
    switch (route.page) {
      case 'today': return <Today />;
      case 'timetable': return <Timetable />;
      case 'tasks': return <Tasks />;
      case 'task': return <TaskDetail id={route.params.id} />;
      case 'grades': return <GradesHome />;
      case 'study': return <Study />;
      case 'subjects': return <Subjects />;
      case 'subject': return <SubjectPage id={route.params.id} />;
      case 'notes': return <Notes />;
      case 'reports': return <Reports />;
      case 'analytics': return <Analytics />;
      case 'years': return <Years />;
      case 'backup': return <Backup />;
      case 'account': return <Account />;
      case 'core': return <Core />;
      case 'assistant': return <Assistant />;
      case 'notifications': return <Notifications />;
      case 'settings': return <SettingsPage />;
      case 'more': return <More />;
      case 'community': return <Community />;
      default: return <Today />;
    }
  })();

  const isMac = navigator.platform.toLowerCase().includes('mac');
  const mod = isMac ? '⌘' : 'Ctrl';
  return (
    <div className="flex h-full">
      {!phone && sidebar && <Sidebar onSearch={() => setPalette(true)} />}
      <main className="flex-1 min-w-0 flex flex-col h-full">
        {!phone && <div className={'drag shrink-0 ' + (isMac && api.platform === 'desktop' ? 'h-[38px]' : 'h-2')} />}
        <div id="main-scroll" className="flex-1 overflow-y-auto" style={phone ? { paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'calc(80px + env(safe-area-inset-bottom))', paddingLeft: 'env(safe-area-inset-left)', paddingRight: 'env(safe-area-inset-right)' } : undefined}>
          <div key={route.page + (route.params.id ?? '')} className={phone ? 'px-4 pt-4 pb-6 animate-in' : 'max-w-[1240px] mx-auto px-8 pb-16 pt-2 animate-in'}>
            <PastYearBanner />
            <Suspense fallback={<div className="py-20 text-center text-muted text-[13px]">Loading…</div>}>{page}</Suspense>
          </div>
        </div>
      </main>
      {phone && <MobileTabs />}
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
      <AlarmHost />
      <Modal open={shortcuts} onClose={() => setShortcuts(false)} title="Keyboard shortcuts" width={460} footer={<Button onClick={() => setShortcuts(false)}>Close</Button>}>
        <div className="grid grid-cols-[1fr_auto] gap-y-2 text-[13px]">
          {[['Quick Add', `${mod} N`], ['Search & commands', `${mod} K`], ['New note', `${mod} ⇧ N`], ['New event', `${mod} ⇧ E`], ['Plan study session', `${mod} ⇧ S`], ['Enter a grade', `${mod} ⇧ G`], ['Full backup now', `${mod} ⇧ B`], ['Today … Academic History', `${mod} 1 … 9`], ['Settings', `${mod} ,`], ['Toggle sidebar', `${mod} \\`], ['Study timer: start / pause', 'Space (on Study)'], ['Flashcards: show / grade', 'Space, 1–4']].map(([l, k]) => (
            <div key={l} className="contents"><span className="text-muted">{l}</span><Kbd>{k}</Kbd></div>
          ))}
        </div>
      </Modal>
      <Modal open={!!migrated} onClose={() => setMigrated(null)} title="Updated to MYP Student Hub 2.0" width={520} footer={<><Button onClick={() => (setMigrated(null), navigate('grades', { tab: 'review' }))}>Review records</Button><Button variant="primary" onClick={() => setMigrated(null)}>Got it</Button></>}>
        <div className="text-[13.5px] text-muted space-y-2 leading-relaxed">
          <p>All your existing subjects, assignments, grades, notes, files and settings were kept. Before upgrading, an exact copy of your previous database was saved{migrated?.backup ? <> to <code className="text-[12px] break-all">{migrated.backup}</code></> : ''}.</p>
          <p>Version 2 adds academic years, interim/semester periods and summative/formative classification. Your existing records were placed in one academic year and marked <b>Unclassified</b> with no period, because version 1 never recorded that. Nothing was guessed. You can review and bulk-assign them in <b>Grades → Needs review</b>, and check the year's dates in <b>Academic History</b>.</p>
        </div>
      </Modal>
    </div>
  );
}

/** Packaged self-test: the first screen must render without errors (Today, or first-run setup on a new profile). */
function SelfTestReporter({ firstRun = false }: { firstRun?: boolean }) {
  useEffect(() => {
    let errors: string[] = [];
    const onErr = (e: ErrorEvent) => errors.push(e.message);
    window.addEventListener('error', onErr);
    api.app.info().then(async (info: any) => {
      if (!info?.selfTest) return;
      await new Promise((r) => setTimeout(r, 2500));
      const sidebar = !!document.querySelector('nav[aria-label="Main"]');
      const today = !!document.querySelector('[data-page="today"]');
      const onboarding = !!document.querySelector('[data-page="onboarding"], [data-page="welcome"]');
      const counts = await api.db.counts();
      const rendered = firstRun ? onboarding : sidebar && today;
      api.selfTestReady({ ok: !errors.length && rendered, firstRun, sidebar, today, onboarding, errors, rendererCounts: counts });
    });
    return () => window.removeEventListener('error', onErr);
  }, []);
  return null;
}

/** New device: offer an account first when this copy has a cloud; otherwise go straight to the academic setup. */
function FirstRun() {
  const [stage, setStage] = useState<'checking' | 'welcome' | 'setup'>('checking');
  const [account, setAccount] = useState<WelcomeAccount | null>(null);
  useEffect(() => {
    let live = true;
    api.cloud
      .status()
      .then((st: any) => {
        if (!live) return;
        // Already signed in and linked (e.g. just switched to an account that has no workspace yet): go to the setup.
        if (st?.user && st.linkedUserId === st.user.id) {
          setAccount({ userId: st.user.id, email: st.user.email, name: st.user.name ?? '' });
          setStage('setup');
        } else setStage(st?.configured ? 'welcome' : 'setup');
      })
      .catch(() => live && setStage('setup'));
    return () => void (live = false);
  }, []);
  if (stage === 'checking') return <div className="h-full drag" data-page="onboarding" />;
  if (stage === 'welcome') return <Welcome onLocal={() => setStage('setup')} onAccount={(a) => (setAccount(a), setStage('setup'))} />;
  return <Onboarding account={account} />;
}

export function App() {
  useTheme();
  const loaded = useLoaded('settings', 'subjects', 'academic_years');
  const settings = useSettings();
  if (!window.api) return <div className="p-10">This interface must run inside the MYP Student Hub app.</div>;
  if (!loaded) return <div className="h-full drag" />;
  return (
    <DialogProvider>
      <UpdateBanner />
      <NavProvider>
        <EditorsProvider>
          <QuickAddProvider>
          <ItemSheetProvider>
            {settings.onboarded ? (
              <CollectionProvider>
                <Shell />
                <SelfTestReporter />
              </CollectionProvider>
            ) : (
              <>
                <FirstRun />
                <SelfTestReporter firstRun />
              </>
            )}
          </ItemSheetProvider>
          </QuickAddProvider>
        </EditorsProvider>
      </NavProvider>
    </DialogProvider>
  );
}
