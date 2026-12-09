import { createContext, forwardRef, useCallback, useContext, useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { X, Check, AlertTriangle, Info, CheckCircle2, type LucideIcon } from 'lucide-react';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'soft';
const variants: Record<Variant, string> = {
  primary: 'bg-accent text-accent-ink hover:brightness-110 shadow-sm',
  secondary: 'bg-panel border border-line text-ink hover:bg-hover shadow-sm',
  ghost: 'text-muted hover:text-ink hover:bg-hover',
  danger: 'bg-danger text-white hover:brightness-110 shadow-sm',
  soft: 'bg-accent-soft text-accent hover:brightness-95 dark:hover:brightness-125',
};
export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; icon?: LucideIcon; kbd?: string }>(
  ({ variant = 'secondary', size = 'md', icon: Icon, kbd, className, children, ...p }, ref) => (
    <button
      ref={ref}
      {...p}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-all select-none whitespace-nowrap disabled:opacity-50 disabled:pointer-events-none active:scale-[0.98]',
        size === 'sm' ? 'h-7 px-2.5 text-[12.5px]' : size === 'lg' ? 'h-10 px-4 text-[14px]' : 'h-8 px-3 text-[13px]',
        variants[variant],
        className,
      )}
    >
      {Icon && <Icon size={size === 'sm' ? 14 : 15} strokeWidth={2} />}
      {children}
      {kbd && <span className="ml-1 text-[11px] opacity-60">{kbd}</span>}
    </button>
  ),
);

export function IconButton({ icon: Icon, label, className, size = 16, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string; size?: number }) {
  return (
    <button aria-label={label} title={label} {...p} className={cx('inline-flex items-center justify-center h-8 w-8 rounded-lg text-muted hover:text-ink hover:bg-hover transition-colors disabled:opacity-40', className)}>
      <Icon size={size} />
    </button>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => <input ref={ref} {...p} className={cx('input', className)} />);
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => <textarea ref={ref} {...p} className={cx('input', className)} />);
export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...p} className={cx('input pr-8 appearance-none bg-no-repeat bg-[length:14px] bg-[right_10px_center]', className)} style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%238f8f96' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")` }}>
      {children}
    </select>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="label">{label}</span>
      {children}
      {hint && <span className="block text-[12px] text-subtle mt-1">{hint}</span>}
    </label>
  );
}

export function Switch({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; description?: ReactNode; disabled?: boolean }) {
  const btn = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx('relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50', checked ? 'bg-accent' : 'bg-line')}
    >
      <span className={cx('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
    </button>
  );
  if (!label) return btn;
  return (
    <div className="flex items-start justify-between gap-6 py-2.5">
      <div>
        <div className="text-[13.5px] font-medium">{label}</div>
        {description && <div className="text-[12.5px] text-muted mt-0.5 max-w-xl">{description}</div>}
      </div>
      {btn}
    </div>
  );
}

export function Checkbox({ checked, onChange, label, className, color, strike = false }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; className?: string; color?: string; /** Cross out the label when checked (to-do lists only). */ strike?: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} onClick={(e) => (e.stopPropagation(), onChange(!checked))} className={cx('group inline-flex items-center gap-2 text-left', className)}>
      <span
        className={cx('h-[18px] w-[18px] rounded-[6px] border-[1.5px] flex items-center justify-center transition-all shrink-0', checked ? 'border-transparent' : 'border-subtle/70 group-hover:border-accent')}
        style={checked ? { background: color ?? 'rgb(var(--accent))' } : undefined}
      >
        {checked && <Check size={12} strokeWidth={3} className="text-white" />}
      </span>
      {label && <span className={cx('text-[13.5px]', strike && checked && 'line-through text-subtle')}>{label}</span>}
    </button>
  );
}

export function Card({ title, action, children, className, padded = true, icon: Icon }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; padded?: boolean; icon?: LucideIcon }) {
  return (
    <section className={cx('card', className)}>
      {(title || action) && (
        <header className="flex items-center justify-between px-4 pt-3.5 pb-2 gap-2">
          <h3 className="text-[13.5px] font-semibold flex items-center gap-2 tracking-tight">
            {Icon && <Icon size={15} className="text-subtle" />}
            {title}
          </h3>
          {action}
        </header>
      )}
      <div className={cx(padded && 'px-4 pb-4', !title && padded && 'pt-4')}>{children}</div>
    </section>
  );
}

const tones = {
  default: 'bg-hover text-muted',
  accent: 'bg-accent-soft text-accent',
  danger: 'bg-danger/10 text-danger',
  warn: 'bg-warn/15 text-warn',
  ok: 'bg-ok/15 text-ok',
  muted: 'bg-hover text-subtle',
};
export function Badge({ tone = 'default', children, className, color }: { tone?: keyof typeof tones; children: ReactNode; className?: string; color?: string }) {
  return (
    <span className={cx('chip', !color && tones[tone], className)} style={color ? { background: color + '1f', color } : undefined}>
      {children}
    </span>
  );
}

export function SubjectDot({ color, size = 8 }: { color?: string; size?: number }) {
  return <span className="inline-block rounded-full shrink-0" style={{ width: size, height: size, background: color ?? 'rgb(var(--subtle))' }} />;
}

export function Progress({ value, color, className, height = 6 }: { value: number; color?: string; className?: string; height?: number }) {
  return (
    <div className={cx('w-full rounded-full bg-hover overflow-hidden', className)} style={{ height }} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full transition-all duration-500" style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: color ?? 'rgb(var(--accent))' }} />
    </div>
  );
}

export function Empty({ icon: Icon, title, children, action, compact }: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode; compact?: boolean }) {
  return (
    <div className={cx('flex flex-col items-center justify-center text-center', compact ? 'py-6' : 'py-14')}>
      <div className="h-11 w-11 rounded-2xl bg-accent-soft text-accent flex items-center justify-center mb-3">
        <Icon size={20} />
      </div>
      <div className="font-semibold text-[14px]">{title}</div>
      {children && <div className="text-[13px] text-muted mt-1 max-w-sm">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options, size = 'md' }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; icon?: LucideIcon }[]; size?: 'sm' | 'md' }) {
  return (
    <div className="inline-flex p-0.5 rounded-lg bg-hover border border-line" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'inline-flex items-center gap-1.5 rounded-md font-medium transition-all',
            size === 'sm' ? 'h-6 px-2 text-[12px]' : 'h-7 px-3 text-[12.5px]',
            value === o.value ? 'bg-panel text-ink shadow-card' : 'text-muted hover:text-ink',
          )}
        >
          {o.icon && <o.icon size={13} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex items-center h-5 px-1.5 rounded border border-line bg-elev text-[11px] text-muted font-sans">{children}</kbd>;
}

export function Modal({ open, onClose, title, children, footer, width = 560, description }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; width?: number; description?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => {
      const el = ref.current?.querySelector<HTMLElement>('[data-autofocus], input, textarea, select, button');
      el?.focus();
    }, 20);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      }
      if (e.key === 'Tab' && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.hasAttribute('disabled'));
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) (e.preventDefault(), f[f.length - 1].focus());
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) (e.preventDefault(), f[0].focus());
      }
    };
    window.addEventListener('keydown', key, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', key, true);
      prev?.focus?.();
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="overlay-root modal-root fixed inset-0 z-50 flex items-start justify-center pt-[8vh] px-4 animate-fade">
      <div className="absolute inset-0 bg-black/30 dark:bg-black/55 backdrop-blur-[2px]" onClick={onClose} />
      <div ref={ref} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} className="relative bg-panel border border-line rounded-2xl shadow-pop w-full max-h-[84vh] flex flex-col animate-in" style={{ maxWidth: width }}>
        <header className="flex items-start justify-between px-5 pt-4 pb-3 border-b border-line">
          <div>
            <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
            {description && <p className="text-[12.5px] text-muted mt-0.5">{description}</p>}
          </div>
          <IconButton icon={X} label="Close" onClick={onClose} className="modal-close -mr-2 -mt-1 shrink-0" data-testid="modal-close" />
        </header>
        <div className="px-5 py-4 overflow-y-auto">{children}</div>
        {footer && <footer className="px-5 py-3 border-t border-line flex justify-end gap-2 bg-elev rounded-b-2xl">{footer}</footer>}
      </div>
    </div>
  );
}

/* ---------------- confirm + toast service ---------------- */
interface ConfirmOpts {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  typeToConfirm?: string;
}
interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'danger' | 'info';
  action?: { label: string; run: () => void };
}
const DialogCtx = createContext<{ confirm: (o: ConfirmOpts) => Promise<boolean>; toast: (text: string, tone?: Toast['tone'], action?: Toast['action']) => void }>(null as any);
export const useDialogs = () => useContext(DialogCtx);

export function DialogProvider({ children }: { children: ReactNode }) {
  const [c, setC] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const [typed, setTyped] = useState('');
  const [toasts, setToasts] = useState<Toast[]>([]);
  const confirm = useCallback((o: ConfirmOpts) => new Promise<boolean>((resolve) => (setTyped(''), setC({ ...o, resolve }))), []);
  const toast = useCallback((text: string, tone: Toast['tone'] = 'ok', action?: Toast['action']) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, text, tone, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 7000 : 3800);
  }, []);
  const close = (v: boolean) => {
    c?.resolve(v);
    setC(null);
  };
  const blocked = !!c?.typeToConfirm && typed !== c.typeToConfirm;
  return (
    <DialogCtx.Provider value={{ confirm, toast }}>
      {children}
      <Modal
        open={!!c}
        onClose={() => close(false)}
        title={c?.title ?? ''}
        width={440}
        footer={
          <>
            <Button onClick={() => close(false)}>Cancel</Button>
            <Button data-autofocus variant={c?.danger ? 'danger' : 'primary'} disabled={blocked} onClick={() => close(true)}>
              {c?.confirmLabel ?? 'Confirm'}
            </Button>
          </>
        }
      >
        <div className="flex gap-3">
          {c?.danger && (
            <div className="h-9 w-9 rounded-full bg-danger/10 text-danger flex items-center justify-center shrink-0">
              <AlertTriangle size={17} />
            </div>
          )}
          <div className="text-[13.5px] text-muted leading-relaxed flex-1">
            {c?.message}
            {c?.typeToConfirm && (
              <div className="mt-3">
                <div className="text-[12.5px] mb-1">
                  Type <b className="text-ink">{c.typeToConfirm}</b> to confirm.
                </div>
                <Input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Confirmation text" />
              </div>
            )}
          </div>
        </div>
      </Modal>
      <div className="toast-stack fixed bottom-5 right-5 z-[60] flex flex-col gap-2 items-end pointer-events-none" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="pointer-events-auto animate-in flex items-center gap-2.5 pl-3 pr-2 py-2 rounded-xl bg-ink text-bg shadow-pop text-[13px] max-w-sm">
            {t.tone === 'ok' ? <CheckCircle2 size={16} className="text-ok shrink-0" /> : t.tone === 'danger' ? <AlertTriangle size={16} className="text-danger shrink-0" /> : <Info size={16} className="shrink-0 opacity-70" />}
            <span className="pr-1">{t.text}</span>
            {t.action && (
              <button className="font-semibold text-accent-soft hover:underline px-1.5" onClick={() => (t.action!.run(), setToasts((x) => x.filter((y) => y.id !== t.id)))}>
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </DialogCtx.Provider>
  );
}

export function PageHeader({ title, subtitle, actions, icon: Icon, color }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; icon?: LucideIcon; color?: string }) {
  return (
    <div className="flex items-end justify-between gap-4 mb-6 flex-wrap">
      <div className="flex items-center gap-3 min-w-0">
        {Icon && (
          <div className="h-10 w-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: color ? color + '1f' : 'rgb(var(--accent) / 0.12)', color: color ?? undefined }}>
            <Icon size={19} className={color ? '' : 'text-accent'} />
          </div>
        )}
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold tracking-tight truncate">{title}</h1>
          {subtitle && <p className="text-[13px] text-muted mt-0.5">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'danger' | 'warn' | 'ok' }) {
  return (
    <div className="card px-4 py-3.5">
      <div className="text-[12px] text-muted font-medium">{label}</div>
      <div className={cx('text-[24px] font-semibold tracking-tight tabular mt-1', tone === 'danger' && 'text-danger', tone === 'warn' && 'text-warn', tone === 'ok' && 'text-ok')}>{value}</div>
      {hint && <div className="text-[12px] text-subtle mt-0.5">{hint}</div>}
    </div>
  );
}

export function useHotkey(combo: string, fn: (e: KeyboardEvent) => void, deps: unknown[] = []) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const parts = combo.toLowerCase().split('+');
      const key = parts[parts.length - 1];
      const mod = parts.includes('mod');
      if (mod !== (e.metaKey || e.ctrlKey)) return;
      if (parts.includes('shift') !== e.shiftKey) return;
      if (e.key.toLowerCase() !== key) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (!mod && (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement)?.isContentEditable)) return;
      e.preventDefault();
      fn(e);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, deps);
}
