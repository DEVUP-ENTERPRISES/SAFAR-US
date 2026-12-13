// Generated from frontend/src/lib/utils/us-time.ts by mobile/tools/sync-web.js. Edit the web file, then run `npm run sync:api`.
// Trip times belong to the car's time zone, never the viewer's device: a guest in New York, a runner in Dallas and staff abroad all see the same clock.

/** The operating market's zone, used when a screen has no car to read a zone from (all cars are in DFW today). */
export const US_TIME_ZONE = 'America/Chicago';

const EASTERN = ['CT', 'DC', 'DE', 'FL', 'GA', 'IN', 'KY', 'MA', 'MD', 'ME', 'MI', 'NC', 'NH', 'NJ', 'NY', 'OH', 'PA', 'RI', 'SC', 'VA', 'VT', 'WV'];
const CENTRAL = ['AL', 'AR', 'IA', 'IL', 'KS', 'LA', 'MN', 'MO', 'MS', 'ND', 'NE', 'OK', 'SD', 'TN', 'TX', 'WI'];
const MOUNTAIN = ['CO', 'ID', 'MT', 'NM', 'UT', 'WY'];
const PACIFIC = ['CA', 'NV', 'OR', 'WA'];
const ZONES: Record<string, string> = {
  ...Object.fromEntries(EASTERN.map((s) => [s, 'America/New_York'])),
  ...Object.fromEntries(CENTRAL.map((s) => [s, 'America/Chicago'])),
  ...Object.fromEntries(MOUNTAIN.map((s) => [s, 'America/Denver'])),
  ...Object.fromEntries(PACIFIC.map((s) => [s, 'America/Los_Angeles'])),
  AZ: 'America/Phoenix',
  AK: 'America/Anchorage',
  HI: 'Pacific/Honolulu',
  PR: 'America/Puerto_Rico',
};

/** The car's zone from its two-letter state; the server uses the same table (us-timezone.ts). */
export const zoneForState = (state?: string | null): string => (state && ZONES[state.toUpperCase()]) || US_TIME_ZONE;

type When = string | number | Date;
const toDate = (v: When) => (v instanceof Date ? v : new Date(v));

/** Format an instant in a US zone: usTime(iso, { hour: 'numeric', minute: '2-digit' }). */
export function usTime(value: When, opts: Intl.DateTimeFormatOptions, tz: string = US_TIME_ZONE): string {
  return toDate(value).toLocaleString('en-US', { ...opts, timeZone: tz });
}

/** "CST", "CDT", "EST"… for that instant in that zone. */
export function zoneLabel(value: When, tz: string = US_TIME_ZONE): string {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(toDate(value)).find((p) => p.type === 'timeZoneName');
  return part?.value ?? '';
}

/** "Fri, Dec 12, 10:00 AM CST": the standard way to show a trip time. */
export function tripTime(value: When, tz: string = US_TIME_ZONE): string {
  return `${usTime(value, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }, tz)} ${zoneLabel(value, tz)}`;
}

/** "10:00 AM CST". */
export function clockTime(value: When, tz: string = US_TIME_ZONE): string {
  return `${usTime(value, { hour: 'numeric', minute: '2-digit' }, tz)} ${zoneLabel(value, tz)}`;
}

// Minutes the zone is ahead of UTC at that instant (negative in the US).
function offsetMinutes(ms: number, tz: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60_000);
}

/** A wall-clock "YYYY-MM-DDTHH:mm" in the car's zone as a UTC ISO instant, whatever zone the device is in. */
export function wallToIso(local: string, tz: string = US_TIME_ZONE): string {
  const naive = Date.parse(`${local.slice(0, 16)}:00Z`);
  if (Number.isNaN(naive)) return new Date(local).toISOString();
  let ms = naive - offsetMinutes(naive, tz) * 60_000;
  // A second pass settles the hour on daylight-saving change days.
  ms = naive - offsetMinutes(ms, tz) * 60_000;
  return new Date(ms).toISOString();
}

/** An instant as the car's wall clock, "YYYY-MM-DDTHH:mm", for date and time pickers. */
export function isoToWall(value: When, tz: string = US_TIME_ZONE): string {
  const ms = toDate(value).getTime();
  return new Date(ms + offsetMinutes(ms, tz) * 60_000).toISOString().slice(0, 16);
}

/** That instant as a Date whose device-local fields read the car's wall clock, for calendar widgets that work in device time. */
export const wallDate = (value: When, tz: string = US_TIME_ZONE) => new Date(isoToWall(value, tz));

/** "today" or "tomorrow" when that instant falls on that day in the zone, else null. */
export function relativeDay(value: When, tz: string = US_TIME_ZONE): 'today' | 'tomorrow' | null {
  const day = isoToWall(value, tz).slice(0, 10);
  const today = todayIn(tz);
  if (day === today) return 'today';
  return day === new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) ? 'tomorrow' : null;
}

/** Today's date in that zone, "YYYY-MM-DD". */
export const todayIn = (tz: string = US_TIME_ZONE) => isoToWall(Date.now(), tz).slice(0, 10);
