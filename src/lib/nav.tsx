import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

export type Page =
  | 'today' | 'timetable' | 'tasks' | 'task' | 'grades' | 'study' | 'subjects' | 'subject'
  | 'notes' | 'reports' | 'analytics' | 'years' | 'backup' | 'settings' | 'account' | 'notifications' | 'assistant' | 'core' | 'more' | 'community';
export interface Route {
  page: Page;
  params: Record<string, string>;
}
interface NavCtx {
  route: Route;
  navigate: (page: string, params?: Record<string, string>) => void;
  back: () => void;
}
const Ctx = createContext<NavCtx>(null as any);

/** v1 page names still used by older screens map to their v2 homes. */
const ALIASES: Record<string, (p: Record<string, string>) => Route> = {
  dashboard: () => ({ page: 'today', params: {} }),
  assignments: (p) => ({ page: 'tasks', params: { tab: 'list', ...p } }),
  assignment: (p) => ({ page: 'task', params: p }),
  calendar: (p) => ({ page: 'tasks', params: { tab: 'calendar', ...p } }),
  planner: (p) => ({ page: 'tasks', params: { tab: 'planner', ...p } }),
  focus: (p) => ({ page: 'study', params: p }),
  revision: (p) => ({ page: 'study', params: { tab: 'revision', ...p } }),
};

export function NavProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<Route[]>([{ page: 'today', params: {} }]);
  const navigate = useCallback((page: string, params: Record<string, string> = {}) => {
    const r = ALIASES[page] ? ALIASES[page](params) : { page: page as Page, params };
    setStack((s) => [...s.slice(-30), r]);
    document.getElementById('main-scroll')?.scrollTo({ top: 0 });
  }, []);
  const back = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)), []);
  return <Ctx.Provider value={{ route: stack[stack.length - 1], navigate, back }}>{children}</Ctx.Provider>;
}
export const useNav = () => useContext(Ctx);
