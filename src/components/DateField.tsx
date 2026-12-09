import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { parseNaturalDate, quickDates } from '../../shared/nlpdate';
import { addDays, startOfWeek } from '../../shared/dates';
import { useNow, useSettings } from '../lib/store';
import { cx } from './ui';

/**
 * One date control for the whole app: quick choices, typed natural language ("Friday", "mañana a las 8"), and a
 * calendar. The resolved date is always shown before saving; ambiguous input (e.g. 12/10) asks instead of guessing.
 */
export function DateField({ value, onChange, time, onTime, allowNone, label, showTime = true, extra }: {
  value: string | null;
  onChange: (d: string | null) => void;
  time?: string | null;
  onTime?: (t: string | null) => void;
  allowNone?: boolean;
  label?: string;
  showTime?: boolean;
  extra?: { label: string; date: string; time?: string | null; hint?: string }[];
}) {
  const { today } = useNow();
  const pref = useSettings().locale.date_format;
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState((value ?? today).slice(0, 7) + '-01');
  const ref = useRef<HTMLDivElement>(null);
  const parsed = useMemo(() => (text.trim() ? parseNaturalDate(text, today, pref) : null), [text, today, pref]);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const apply = (d: string | null, t?: string | null) => {
    onChange(d);
    if (t !== undefined && onTime) onTime(t);
    setText('');
    setOpen(false);
  };
  const quick: { label: string; date: string; time?: string | null; hint?: string }[] = [...(extra ?? []), ...quickDates(today)];
  const monday = useSettings().appearance.week_starts_monday;
  const gridStart = startOfWeek(month, monday);
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));

  return (
    <div ref={ref} className="space-y-2">
      {label && <span className="label">{label}</span>}
      <div className="flex flex-wrap gap-1.5">
        {quick.map((q) => (
          <button key={q.label + q.date} type="button" title={q.hint} onClick={() => apply(q.date, q.time === undefined ? undefined : q.time)} className={cx('chip border transition-colors', value === q.date ? 'bg-accent-soft text-accent border-accent/30' : 'border-line text-muted hover:bg-hover')}>
            {q.label}
          </button>
        ))}
        {allowNone && (
          <button type="button" onClick={() => apply(null)} className={cx('chip border', value === null ? 'bg-accent-soft text-accent border-accent/30' : 'border-line text-muted hover:bg-hover')}>
            No deadline
          </button>
        )}
      </div>
      <div className="flex gap-2 items-start">
        <div className="relative flex-1">
          <input
            className="input pr-9"
            value={text}
            placeholder={value ? `${format(parseISO(value), 'EEE d MMM yyyy')}${time ? ' · ' + time : ''} — type to change` : 'Type: “Friday”, “tomorrow at 8 am”, “Dec 10”…'}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (parsed?.date) apply(parsed.date, parsed.time ?? undefined);
              }
            }}
            aria-label={label ?? 'Date'}
          />
          <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-subtle hover:text-ink" onClick={() => setOpen(!open)} aria-label="Open calendar">
            <CalendarDays size={16} />
          </button>
          {open && (
            <div className="absolute z-30 mt-1 w-[280px] card p-3 shadow-pop animate-in">
              <div className="flex items-center justify-between mb-2">
                <button type="button" onClick={() => setMonth(format(new Date(parseISO(month).setMonth(parseISO(month).getMonth() - 1)), 'yyyy-MM-01'))} aria-label="Previous month"><ChevronLeft size={16} /></button>
                <span className="text-[13px] font-semibold">{format(parseISO(month), 'MMMM yyyy')}</span>
                <button type="button" onClick={() => setMonth(format(new Date(parseISO(month).setMonth(parseISO(month).getMonth() + 1)), 'yyyy-MM-01'))} aria-label="Next month"><ChevronRight size={16} /></button>
              </div>
              <div className="grid grid-cols-7 gap-0.5 text-center">
                {days.slice(0, 7).map((d) => <span key={'h' + d} className="text-[10.5px] text-subtle py-1">{format(parseISO(d), 'EEEEE')}</span>)}
                {days.map((d) => (
                  <button key={d} type="button" onClick={() => apply(d)} className={cx('h-8 rounded-md text-[12.5px] tabular', d.slice(0, 7) !== month.slice(0, 7) && 'text-subtle', d === value ? 'bg-accent text-accent-ink' : d === today ? 'ring-1 ring-accent text-accent' : 'hover:bg-hover')}>
                    {+d.slice(8)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        {showTime && onTime && (
          <div className="flex items-center gap-1">
            <input type="time" className="input !w-[118px]" value={time ?? ''} onChange={(e) => onTime(e.target.value || null)} aria-label="Time (optional)" />
            {time && <button type="button" className="text-subtle hover:text-ink" onClick={() => onTime(null)} aria-label="Clear time"><X size={14} /></button>}
          </div>
        )}
      </div>
      {parsed && (
        <div className="text-[12.5px]">
          {parsed.date ? (
            <button type="button" className="text-accent hover:underline" onClick={() => apply(parsed.date, parsed.time ?? undefined)}>
              ↵ {format(parseISO(parsed.date), 'EEEE d MMMM yyyy')}{parsed.time ? ` at ${parsed.time}` : ''}
            </button>
          ) : parsed.ambiguous ? (
            <span className="text-warn">
              {parsed.ambiguous.reason} Choose:{' '}
              {parsed.ambiguous.options.map((o) => (
                <button key={o} type="button" className="underline mx-1" onClick={() => apply(o, parsed.time ?? undefined)}>{format(parseISO(o), 'd MMMM yyyy')}</button>
              ))}
            </span>
          ) : (
            <span className="text-danger">{parsed.error}</span>
          )}
        </div>
      )}
    </div>
  );
}
