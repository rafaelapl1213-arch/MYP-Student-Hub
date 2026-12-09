import { ListTodo, CalendarDays, Route, Columns3 } from 'lucide-react';
import { Segmented } from '../components/ui';
import { useNav } from '../lib/nav';
import { Assignments } from './Assignments';
import { CalendarPage } from './Calendar';
import { Planner } from './Planner';
import { Agenda } from './Agenda';

/** Tasks & Calendar: one list of every category, the academic board, the calendar and study planning. */
export function Tasks() {
  const { route, navigate } = useNav();
  const tab = (route.params.tab as 'list' | 'academic' | 'calendar' | 'planner') ?? 'list';
  return (
    <div>
      <div className="mb-4 overflow-x-auto">
        <Segmented value={tab} onChange={(t) => navigate('tasks', { ...route.params, tab: t })} options={[{ value: 'list', label: 'All items', icon: ListTodo }, { value: 'academic', label: 'Assignments board', icon: Columns3 }, { value: 'calendar', label: 'Calendar', icon: CalendarDays }, { value: 'planner', label: 'Study planner', icon: Route }]} />
      </div>
      {tab === 'list' && <Agenda />}
      {tab === 'academic' && <Assignments />}
      {tab === 'calendar' && <CalendarPage />}
      {tab === 'planner' && <Planner />}
    </div>
  );
}
