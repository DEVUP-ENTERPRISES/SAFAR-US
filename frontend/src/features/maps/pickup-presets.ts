export interface PickupPreset { name: string; label: string; lat: number; lng: number; city: string; aliases: string[] }

// Airports the fleet hands cars over at; shown as one-tap picks above the address search.
export const PICKUP_PRESETS: PickupPreset[] = [
  { name: 'Dallas Love Field Airport (DAL)', label: '8008 Herb Kelleher Way, Dallas, TX 75235', lat: 32.8439, lng: -96.8497, city: 'Dallas', aliases: ['love field', 'lovefield', 'dal'] },
  { name: 'Dallas/Fort Worth International Airport (DFW)', label: '2400 Aviation Dr, DFW Airport, TX 75261', lat: 32.8998, lng: -97.0403, city: 'Dallas', aliases: ['dfw', 'fort worth', 'dallas fort worth'] },
  { name: "O'Hare International Airport (ORD)", label: "10000 W O'Hare Ave, Chicago, IL 60666", lat: 41.9786, lng: -87.9048, city: 'Chicago', aliases: ['ohare', "o'hare", 'ord', 'chicago airport'] },
];

const FILLER = new Set(['airport', 'airpot', 'international', 'intl', 'the', 'tx', 'texas']);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ').trim();

/** `exact`: every typed word fits; `likely`: a clear winner despite a typo; `all`: any word fits, best first. */
export function matchPresets(presets: PickupPreset[], query: string): { exact: PickupPreset[]; likely: PickupPreset | null; all: PickupPreset[] } {
  const words = norm(query).split(' ').filter((w) => w.length >= 2 && !FILLER.has(w));
  if (!words.length) return { exact: [], likely: null, all: norm(query) ? presets : [] };
  const scored = presets
    .map((p) => {
      const hay = norm(`${p.name} ${p.label} ${p.aliases.join(' ')}`);
      const hits = words.filter((w) => hay.includes(w)).length;
      return { p, hits };
    })
    .filter((s) => s.hits > 0)
    .sort((a, b) => b.hits - a.hits);
  const [first, second] = scored;
  const likely = first && first.hits >= 2 && (!second || first.hits > second.hits) ? first.p : null;
  return { exact: scored.filter((s) => s.hits === words.length).map((s) => s.p), likely, all: scored.map((s) => s.p) };
}
