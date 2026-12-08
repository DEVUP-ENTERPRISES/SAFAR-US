'use client';

import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Sparkles, Info } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils/cn';
import type { Vehicle } from '@/features/vehicles/types';
import { usePlatformConfig, leadMinutes } from '@/features/platform/config';
import { TripQuotes } from './trip-quotes';
import { localDayKey, minNightsOf } from '../calendar-pricing';

type DayState = 'past' | 'booked' | 'notice' | 'short' | 'open';

interface Day {
  key: string;
  date: Date;
  dom: number;
  state: DayState;
  /** Length of the free run this day belongs to, in nights. */
  runLength: number;
}

const MS_DAY = 86_400_000;

/** Which days are free, too soon or too short to book, and the chosen trip; the price comes from the booking box. */
export function AvailabilityCalendar({
  taken,
  vehicle,
  value,
  onPick,
}: {
  /** Booked days as YYYY-MM-DD, the same set the booking box greys out. */
  taken: Set<string>;
  vehicle: Vehicle;
  /** The page's trip as YYYY-MM-DD; empty strings when none is chosen. */
  value: { start: string; end: string };
  onPick: (start: string, end: string) => void;
}) {
  const [monthOffset, setMonthOffset] = useState(0);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  const minNights = minNightsOf(vehicle);
  const platformCfg = usePlatformConfig();
  const noticeHours = leadMinutes(platformCfg.data, vehicle.listing?.advanceNoticeHours ?? 0) / 60;

  const { days, monthLabel, longestRun, longestFrom } = useMemo(() => {
    const now = new Date();
    const cursor = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
    const daysInMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
    const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const bookableFrom = now.getTime() + noticeHours * 3_600_000;

    const list: Day[] = [];
    for (let dom = 1; dom <= daysInMonth; dom += 1) {
      const date = new Date(cursor.getFullYear(), cursor.getMonth(), dom);
      const key = localDayKey(date);
      let state: DayState = 'open';
      if (date.getTime() < todayMid) state = 'past';
      else if (taken.has(key)) state = 'booked';
      else if (date.getTime() + MS_DAY <= bookableFrom) state = 'notice';
      list.push({ key, date, dom, state, runLength: 0 });
    }

    // A free run shorter than the minimum trip is marked; one touching the month edge may continue, so it is left open.
    let i = 0;
    while (i < list.length) {
      if (list[i].state !== 'open') { i += 1; continue; }
      let j = i;
      while (j < list.length && list[j].state === 'open') j += 1;
      const len = j - i;
      const touchesEdge = i === 0 || j === list.length;
      for (let k = i; k < j; k += 1) {
        list[k].runLength = len;
        if (len < minNights && !touchesEdge) list[k].state = 'short';
      }
      i = j;
    }

    const openDays = list.filter((d) => d.state === 'open');
    const longest = openDays.reduce((m, d) => Math.max(m, d.runLength), 0);
    return {
      days: list,
      monthLabel: cursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      longestRun: longest,
      longestFrom: openDays.find((d) => d.runLength === longest),
    };
  }, [monthOffset, taken, minNights, noticeHours]);

  const leadPad = days.length ? days[0].date.getDay() : 0;
  const range = value.start && value.end && value.end > value.start ? { from: value.start, to: value.end } : null;
  const preview = anchor && hover ? [anchor, hover].sort() : null;
  const inPreview = (k: string) => !!preview && k >= preview[0] && k <= preview[1];
  const inRange = (k: string) => !anchor && !!range && k >= range.from && k <= range.to;

  const select = (d: Day) => {
    if (d.state !== 'open') return;
    if (!anchor || d.key === anchor) {
      setAnchor(d.key);
      return;
    }
    const [from, to] = [anchor, d.key].sort();
    // A range across a booked or unusable day starts again from the tapped day instead of failing at checkout.
    if (days.some((x) => x.key >= from && x.key <= to && x.state !== 'open')) {
      setAnchor(d.key);
      return;
    }
    setAnchor(null);
    setHover(null);
    onPick(from, to);
  };

  const nights = range ? Math.round((Date.parse(range.to) - Date.parse(range.from)) / MS_DAY) : 0;
  const short = (k: string) => new Date(`${k}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  return (
    <Card>
      <CardContent className="p-4 sm:p-6">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setMonthOffset((m) => Math.max(0, m - 1))}
            disabled={monthOffset === 0}
            className="grid h-9 w-9 place-items-center rounded-full transition-colors hover:bg-muted disabled:opacity-30"
            aria-label="Previous month"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <p className="display text-xl">{monthLabel}</p>
          <button
            type="button"
            onClick={() => setMonthOffset((m) => Math.min(11, m + 1))}
            disabled={monthOffset === 11}
            className="grid h-9 w-9 place-items-center rounded-full transition-colors hover:bg-muted disabled:opacity-30"
            aria-label="Next month"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <TripQuotes />

        <div className="mt-3 grid grid-cols-7 gap-1 sm:gap-2">
          {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
            <div key={i} className="pb-2 text-center text-xs font-semibold uppercase text-muted-foreground">
              {d}
            </div>
          ))}
          {Array.from({ length: leadPad }).map((_, i) => <div key={`pad${i}`} />)}

          {days.map((d) => {
            const open = d.state === 'open';
            const marked = inRange(d.key) || inPreview(d.key) || anchor === d.key;
            return (
              <button
                key={d.key}
                type="button"
                disabled={!open}
                onClick={() => select(d)}
                onMouseEnter={() => anchor && setHover(d.key)}
                aria-pressed={marked}
                aria-label={`${short(d.key)}${d.state === 'booked' ? ', booked' : d.state === 'short' ? ', too short to book' : d.state === 'notice' ? ', too soon' : ''}`}
                title={
                  d.state === 'booked' ? 'Already booked'
                    : d.state === 'notice' ? 'Too soon — this trip needs more notice'
                      : d.state === 'short' ? `Only ${d.runLength} night${d.runLength === 1 ? '' : 's'} free here; minimum is ${minNights}`
                        : d.state === 'past' ? 'In the past'
                          : undefined
                }
                className={cn(
                  'flex h-11 items-center justify-center rounded-sm border text-sm font-semibold tabular-nums transition-colors sm:h-12',
                  open && !marked && 'border-border bg-card hover:border-primary',
                  marked && 'border-primary bg-primary text-primary-foreground',
                  d.state === 'past' && 'border-transparent text-muted-foreground/40',
                  d.state === 'booked' && 'border-transparent bg-muted text-muted-foreground line-through',
                  d.state === 'short' && 'border-dashed border-warning/50 bg-warning/5 text-warning',
                  d.state === 'notice' && 'border-transparent bg-muted/50 text-muted-foreground/60',
                )}
              >
                {d.dom}
              </button>
            );
          })}
        </div>

        <div className="mt-4 space-y-2 border-t border-border pt-4 text-sm" aria-live="polite">
          {anchor ? (
            <p className="text-muted-foreground">Now tap your return day.</p>
          ) : range ? (
            <p className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{short(range.from)} – {short(range.to)} · {nights} night{nights === 1 ? '' : 's'}</span>
              <span className="text-muted-foreground">The total is in the booking box.</span>
            </p>
          ) : (
            <p className="text-muted-foreground">Tap your pickup day, then your return day.</p>
          )}

          {longestRun > 0 && longestFrom && !range && !anchor && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Sparkles className="h-4 w-4 text-primary" aria-hidden />
              Longest open stretch this month: {longestRun} night{longestRun === 1 ? '' : 's'} from {short(longestFrom.key)}
            </p>
          )}
        </div>

        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">
          <Key className="border-border bg-card">Open</Key>
          <Key className="border-transparent bg-muted">Booked</Key>
          <Key className="border-dashed border-warning/50 bg-warning/5">Too short to book</Key>
          <Key className="border-primary bg-primary">Your trip</Key>
        </div>

        {minNights > 1 && (
          <p className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
            This car takes trips of {minNights} nights or more.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function Key({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <span className={cn('h-3 w-3 rounded border', className)} />
      {children}
    </span>
  );
}
