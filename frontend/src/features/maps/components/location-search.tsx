'use client';

import { useDebouncedValue } from '@/lib/utils/use-debounced-value';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MapPin, Plane, Search } from 'lucide-react';
import { mapsApi } from '../api';
import { matchPresets, type PickupPreset } from '../pickup-presets';

type Picked = { lat: number; lng: number; label: string; city: string };

/** Location autocomplete backed by /maps/autocomplete (Google when configured). */
export function LocationSearch({ onPick, placeholder = 'Search a city or place', bare = false, presets = [], autoResolve = false }: {
  onPick: (loc: Picked) => void;
  placeholder?: string;
  presets?: PickupPreset[];
  /** Typed text that was never picked is resolved on Enter or leaving the box, so a host is never stuck. */
  autoResolve?: boolean;
  /** Borderless, no magnifier - blends into a segmented bar (e.g. the navbar). */
  bare?: boolean;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [unresolved, setUnresolved] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const term = useDebouncedValue(q.trim());
  const suggestions = useQuery({
    queryKey: ['ac', term],
    queryFn: () => mapsApi.autocomplete(term),
    enabled: term.length >= 2,
  });

  useEffect(() => {
    const onClick = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const done = (loc: Picked, shown: string) => {
    setQ(shown);
    setOpen(false);
    setDirty(false);
    setUnresolved(false);
    onPick(loc);
  };

  const pick = async (description: string) => {
    setQ(description);
    setOpen(false);
    const [geo] = await mapsApi.geocode(description).catch(() => []);
    if (geo) done({ lat: geo.lat, lng: geo.lng, label: geo.formatted, city: geo.city }, description);
    else setUnresolved(true);
  };

  const pickPreset = (p: PickupPreset) => done({ lat: p.lat, lng: p.lng, label: `${p.name}, ${p.label}`, city: p.city }, p.name);

  const results = suggestions.data ?? [];
  const matched = matchPresets(presets, q);
  const noMatch = term.length >= 2 && suggestions.isSuccess && results.length === 0 && matched.exact.length === 0;
  const shownPresets = q.trim() === '' || noMatch ? presets : matched.all;

  const resolve = () => {
    if (!autoResolve || !dirty || q.trim().length < 2) return;
    const preset = matched.exact.length === 1 ? matched.exact[0] : matched.likely;
    if (preset) return pickPreset(preset);
    void pick(q.trim());
  };

  const inputProps = {
    value: q,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => { setQ(e.target.value); setOpen(true); setDirty(true); setUnresolved(false); },
    onFocus: () => setOpen(true),
    onBlur: resolve,
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') { e.preventDefault(); resolve(); } },
    placeholder,
  };

  // mousedown default is prevented so the input keeps focus and its blur does not race the click.
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();

  return (
    <div ref={ref} className="relative flex-1">
      {bare ? (
        <div className="flex items-center gap-1.5">
          <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            {...inputProps}
            className="w-full min-w-0 border-0 bg-transparent text-sm font-medium focus:outline-none placeholder:font-normal placeholder:text-muted-foreground"
          />
        </div>
      ) : (
        <div className="flex w-full items-center gap-2 overflow-hidden rounded-full border border-border/60 bg-card px-4 h-11 focus-within:border-foreground focus-within:ring-1 focus-within:ring-foreground transition-all hover:border-border">
          <MapPin className="h-5 w-5 shrink-0 text-muted-foreground" />
          <input
            {...inputProps}
            className="min-w-0 flex-1 border-0 bg-transparent px-2 text-sm focus:outline-none placeholder:truncate placeholder:text-muted-foreground"
          />
          <Search className="h-5 w-5 shrink-0 text-muted-foreground" />
        </div>
      )}
      {unresolved && !open && (
        <p role="alert" className="mt-1 px-1 text-xs text-destructive">We could not find that address. Pick one from the list instead.</p>
      )}
      {open && (results.length > 0 || shownPresets.length > 0 || noMatch) && (
        <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-md border border-border bg-card shadow-lift">
          {noMatch && (
            <p className="px-3 py-2 text-sm text-muted-foreground">No address matches that. Check the spelling, or pick one below.</p>
          )}
          {shownPresets.map((p) => (
            <button key={p.name} type="button" onMouseDown={keepFocus} onClick={() => pickPreset(p)} className="flex w-full items-start gap-2 px-3 py-2 text-start text-sm hover:bg-accent">
              <Plane className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0"><span className="block font-medium">{p.name}</span><span className="block text-xs text-muted-foreground">{p.label}</span></span>
            </button>
          ))}
          {!noMatch && results.map((s, i) => (
            <button key={i} type="button" onMouseDown={keepFocus} onClick={() => void pick(s.description)} className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-accent">
              <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" /> {s.description}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
