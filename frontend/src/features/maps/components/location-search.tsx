'use client';

import { useDebouncedValue } from '@/lib/utils/use-debounced-value';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MapPin, Plane, Search } from 'lucide-react';
import { mapsApi } from '../api';
import type { PickupPreset } from '../pickup-presets';

/** Location autocomplete backed by /maps/autocomplete (Google when configured). */
export function LocationSearch({ onPick, placeholder = 'Search a city or place', bare = false, presets = [] }: {
  onPick: (loc: { lat: number; lng: number; label: string; city: string }) => void;
  placeholder?: string;
  presets?: PickupPreset[];
  /** Borderless, no magnifier - blends into a segmented bar (e.g. the navbar). */
  bare?: boolean;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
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

  const pick = async (description: string) => {
    setQ(description);
    setOpen(false);
    const [geo] = await mapsApi.geocode(description);
    if (geo) onPick({ lat: geo.lat, lng: geo.lng, label: geo.formatted, city: geo.city });
  };

  const pickPreset = (p: PickupPreset) => {
    setQ(p.name);
    setOpen(false);
    onPick({ lat: p.lat, lng: p.lng, label: `${p.name}, ${p.label}`, city: p.city });
  };

  const results = suggestions.data ?? [];
  const noMatch = term.length >= 2 && suggestions.isSuccess && results.length === 0;
  const showPresets = presets.length > 0 && (q.trim() === '' || noMatch);

  return (
    <div ref={ref} className="relative flex-1">
      {bare ? (
        <div className="flex items-center gap-1.5">
          <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => { setQ(e.target.value); setOpen(true); }}
            onFocus={() => setOpen(true)}
            placeholder={placeholder}
            className="w-full min-w-0 border-0 bg-transparent text-sm font-medium focus:outline-none placeholder:font-normal placeholder:text-muted-foreground"
          />
        </div>
      ) : (
        <div className="flex w-full items-center gap-2 overflow-hidden rounded-full border border-border/60 bg-card px-4 h-11 focus-within:border-foreground focus-within:ring-1 focus-within:ring-foreground transition-all hover:border-border">
          <MapPin className="h-5 w-5 shrink-0 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => { setQ(e.target.value); setOpen(true); }}
            onFocus={() => setOpen(true)}
            placeholder={placeholder}
            className="min-w-0 flex-1 border-0 bg-transparent px-2 text-sm focus:outline-none placeholder:truncate placeholder:text-muted-foreground"
          />
          <Search className="h-5 w-5 shrink-0 text-muted-foreground" />
        </div>
      )}
      {open && (results.length > 0 || showPresets || noMatch) && (
        <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-md border border-border bg-card shadow-lift">
          {noMatch && (
            <p className="px-3 py-2 text-sm text-muted-foreground">No address matches that. Check the spelling, or pick one below.</p>
          )}
          {showPresets && presets.map((p) => (
            <button key={p.name} type="button" onClick={() => pickPreset(p)} className="flex w-full items-start gap-2 px-3 py-2 text-start text-sm hover:bg-accent">
              <Plane className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0"><span className="block font-medium">{p.name}</span><span className="block text-xs text-muted-foreground">{p.label}</span></span>
            </button>
          ))}
          {!showPresets && results.map((s, i) => (
            <button key={i} type="button" onClick={() => pick(s.description)} className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-accent">
              <MapPin className="h-4 w-4 text-muted-foreground" /> {s.description}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
