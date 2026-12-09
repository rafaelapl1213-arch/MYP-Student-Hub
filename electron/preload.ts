import { contextBridge, ipcRenderer } from 'electron';

type Result<T> = { ok: true; data: T } | { ok: false; error: string; code?: string };

async function call<T = any>(channel: string, ...args: unknown[]): Promise<T> {
  const r: Result<T> = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) {
    const err = new Error(r.error) as Error & { code?: string };
    err.code = r.code;
    throw err;
  }
  return r.data;
}

const EVENTS = ['db:changed', 'navigate', 'menu', 'timer:state', 'timer:finished', 'cloud:state', 'notifications:new', 'notifications:missed', 'ai:chunk', 'ai:pull-progress', 'alarm:stop'] as const;

/** The only bridge between the sandboxed renderer and the main process. No Node.js APIs are exposed. */
const api = {
  db: {
    list: (t: string, q?: unknown) => call('db:list', t, q),
    get: (t: string, id: string) => call('db:get', t, id),
    create: (t: string, row: unknown) => call('db:create', t, row),
    createMany: (t: string, rows: unknown[]) => call('db:createMany', t, rows),
    update: (t: string, id: string, patch: unknown) => call('db:update', t, id, patch),
    remove: (t: string, id: string) => call('db:remove', t, id),
    impact: (t: string, id: string) => call('db:impact', t, id),
    updateMany: (t: string, ids: string[], patch: unknown) => call('db:updateMany', t, ids, patch),
    counts: () => call('db:counts'),
  },
  semesters: {
    start: (yearId: string, input: unknown) => call('semesters:start', yearId, input),
    undo: (yearId: string) => call('semesters:undo', yearId),
  },
  examReports: {
    save: (input: unknown) => call('reports:saveExam', input),
    setInvalid: (id: string, invalid: boolean) => call('reports:setInvalid', id, invalid),
  },
  seasons: {
    save: (input: unknown) => call('seasons:save', input),
    cancel: (id: string, removeExams: boolean) => call('seasons:cancel', id, removeExams),
  },
  years: {
    summary: (id: string) => call('years:summary', id),
    finish: (id: string) => call('years:finish', id),
    start: (input: unknown) => call('years:start', input),
    activate: (id: string) => call('years:activate', id),
    unlock: (id: string, v: boolean) => call('years:unlock', id, v),
  },
  archive: {
    create: (o: { attachments?: boolean; saveAs?: boolean }) => call('archive:create', o),
    exportSettings: () => call('archive:exportSettings'),
    exportAttachments: () => call('archive:exportAttachments'),
    exportDatabase: () => call('archive:exportDatabase'),
    inspect: (file: string | null) => call('archive:inspect', file),
    restore: () => call('archive:restore'),
  },
  timer: { get: () => call('timer:get'), command: (c: unknown) => call('timer:command', c) },
  /** 2.1.0: tells the main process an alarm is ringing, so the notification and menu bar can offer Stop Alarm. */
  alarm: { state: (ringing: boolean) => call('alarm:state', ringing) },
  cloud: { status: () => call('cloud:status'), cmd: (cmd: string, a?: unknown) => call('cloud:cmd', cmd, a) },
  secret: { set: (k: 'ai_cloud_key', v: string) => call('secret:set', k, v), has: (k: 'ai_cloud_key') => call('secret:has', k) },
  aiCloud: { extract: (o: unknown) => call('ai:cloudExtract', o), chat: (messages: unknown[]) => call('ai:cloudChat', messages) as Promise<string> },
  platform: 'desktop' as 'desktop' | 'web',
  selfTestReady: (report: unknown) => ipcRenderer.send('selftest:ready', report),
  settings: { get: () => call('settings:get'), set: (patch: unknown) => call('settings:set', patch) },
  app: {
    info: () => call('app:info'),
    openFolder: (w: 'data' | 'backups' | 'resources') => call('app:openDataFolder', w),
    openExternal: (url: string) => call('app:openExternal', url),
    checkUpdate: () => call('app:checkUpdate'),
    downloadUpdate: () => call('update:download'),
    updateStatus: () => call('update:status'),
    openUpdate: () => call('update:open'),
    migrationInfo: () => call('app:migrationInfo'),
    exportPdf: (html: string, name: string) => call('export:pdf', html, name),
    wipe: (confirm: string) => call('app:wipe', confirm),
  },
  notify: {
    test: () => call('notify:test'),
    snooze: (id: string, minutes: number) => call('notify:snooze', id, minutes),
    upcoming: () => call('notify:upcoming'),
    runNow: () => call('notify:runNow'),
  },
  backup: {
    create: () => call('backup:create'),
    saveAs: () => call('backup:saveAs'),
    list: () => call('backup:list'),
    inspect: (file: string | null) => call('backup:inspect', file),
    restore: (mode: 'replace' | 'merge') => call('backup:restore', mode),
    exportCsv: () => call('export:csv'),
  },
  ics: { export: (items: unknown[]) => call('ics:export', items), pick: () => call('ics:pick') },
  files: {
    import: (ctx: unknown) => call('files:import', ctx),
    open: (id: string, reveal?: boolean) => call('files:open', id, reveal),
    pickDocument: (o: { purpose: 'timetable' | 'report'; subject_id?: string | null }) => call('files:pickDocument', o),
    readResource: (id: string) => call('files:readResource', id),
  },
  ai: {
    status: () => call('ai:status'),
    chat: (messages: unknown[], id: string) => call('ai:chat', messages, id),
    pull: (model: string, id: string) => call('ai:pull', model, id),
    abort: (id: string) => call('ai:abort', id),
  },
  on(channel: (typeof EVENTS)[number], fn: (payload: any) => void) {
    if (!EVENTS.includes(channel)) throw new Error('Unknown event');
    const h = (_e: unknown, payload: unknown) => fn(payload);
    ipcRenderer.on(channel, h);
    return () => {
      ipcRenderer.removeListener(channel, h);
    };
  },
};

contextBridge.exposeInMainWorld('api', api);
export type Api = typeof api;
