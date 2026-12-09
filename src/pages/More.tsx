import { useState } from 'react';
import { Search, Timer, BookOpen, Sparkles, Trophy } from 'lucide-react';
import { Input, PageHeader } from '../components/ui';
import { useNav } from '../lib/nav';
import { useSettings } from '../lib/store';
import { SECONDARY, SyncDot, YearSwitcher } from '../components/Sidebar';

/** Secondary sections (phone "More" tab, and searchable from the desktop sidebar). */
export function More() {
  const { navigate } = useNav();
  const settings = useSettings();
  const [q, setQ] = useState('');
  const items = [
    { page: 'assistant', label: 'AI Assistant', icon: Sparkles, keywords: 'ai assistant chat gemini groq ollama help explain practise' },
    { page: 'study', label: 'Study', icon: Timer, keywords: 'timer stopwatch pomodoro countdown study log exam season flashcards quizzes' },
    { page: 'subjects', label: 'Subjects', icon: BookOpen, keywords: 'subjects teachers classrooms' },
    ...SECONDARY,
  ].filter((s) => s.page !== 'core' || settings.nav.show_ib_core).filter((s) => !q || (s.label + ' ' + s.keywords).toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <PageHeader title="More" actions={<SyncDot />} />
      <div className="mb-4"><YearSwitcher /></div>
      <div className="relative mb-4">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
        <Input className="!pl-9 !h-11" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search sections and settings" aria-label="Search sections" />
      </div>
      {!q && (
        <section aria-label="Community" className="mb-4">
          <div className="section-title px-1 pb-1.5">Community</div>
          <button onClick={() => navigate('community')} data-testid="more-community" className="w-full card flex items-center gap-3 px-4 min-h-[64px] text-left hover:bg-hover">
            <span className="h-10 w-10 rounded-xl bg-gradient-to-br from-[#f5c542] to-[#d48a00] text-white flex items-center justify-center shrink-0"><Trophy size={20} /></span>
            <span className="flex-1 min-w-0"><span className="block text-[15px] font-medium">Community &amp; Leaderboards</span><span className="block text-[12.5px] text-muted truncate">Members, weekly hours, Atlas, Nova and achievements</span></span>
            <span className="text-subtle">›</span>
          </button>
        </section>
      )}
      <div className="card divide-y divide-line">
        {items.map((it) => (
          <button key={it.page} onClick={() => navigate(it.page)} className="w-full flex items-center gap-3 px-4 h-14 text-left hover:bg-hover">
            <it.icon size={19} className="text-accent" />
            <span className="flex-1 text-[15px]">{it.label}</span>
            <span className="text-subtle">›</span>
          </button>
        ))}
      </div>
    </div>
  );
}
