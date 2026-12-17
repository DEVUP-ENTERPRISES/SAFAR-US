// Generated from frontend/src/features/bookings/insurance-choice.ts by mobile/tools/sync-web.js. Edit the web file, then run `npm run sync:api`.
import type { ProtectionPlanOption } from './api';

export type InsuranceKind = 'catodrive' | 'own';

/** The guest's insurance choice on CatoDrive checkout. */
export interface InsuranceChoice {
  kind: InsuranceKind;
  /** Their uploaded card, for own insurance. */
  documentId?: string;
  fileName?: string;
  /** YYYY-MM-DD the policy ends. */
  expiresOn: string;
  /** They agreed CatoDrive Insurance is charged if the card is not accepted. */
  agreed: boolean;
}

export const NEW_INSURANCE_CHOICE: InsuranceChoice = { kind: 'catodrive', expiresOn: '', agreed: false };

const usd = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

export const perDayText = (plan: ProtectionPlanOption) => `${usd(plan.pricePerDay)}/day`;
export const tripInsuranceText = (plan: ProtectionPlanOption, days: number) => usd(plan.pricePerDay * Math.max(1, days));

/** The consent line the guest ticks for own insurance, with the exact amount. */
export function fallbackConsent(plan: ProtectionPlanOption, days: number, reviewHours = 24): string {
  return `If my insurance card isn’t valid or isn’t accepted within ${reviewHours} hours, CatoDrive Insurance is added and charged to my card: ${perDayText(plan)}, ${tripInsuranceText(plan, days)} for this trip.`;
}

/** Why the guest can't book yet, or null when the choice is complete. */
export function insuranceIssue(c: InsuranceChoice, tripEndDay: string): string | null {
  if (c.kind === 'catodrive') return null;
  if (!c.documentId) return 'Upload a photo of your insurance card.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.expiresOn)) return 'Add the date your insurance policy ends.';
  if (tripEndDay && c.expiresOn < tripEndDay) return 'Your insurance ends before this trip does. Choose CatoDrive Insurance or upload a current card.';
  if (!c.agreed) return 'Tick the box to agree to the CatoDrive Insurance charge if your card isn’t accepted.';
  return null;
}

/** What the quote and booking requests carry for this choice. */
export function insuranceRequest(c: InsuranceChoice): { protectionPlan: string; ownInsuranceConfirmed?: true; ownInsurance?: { documentId: string; expiresOn: string } } {
  if (c.kind === 'catodrive') return { protectionPlan: 'catodrive' };
  return { protectionPlan: 'none', ownInsuranceConfirmed: true, ...(c.documentId && c.expiresOn ? { ownInsurance: { documentId: c.documentId, expiresOn: c.expiresOn } } : {}) };
}

/** A US MM/DD/YYYY date typed on a phone, as YYYY-MM-DD; empty when it isn't a real date. */
export function usDateToDay(s: string): string {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s.trim());
  if (!m) return '';
  const day = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  const d = new Date(`${day}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day ? day : '';
}

export interface OwnInsuranceView {
  status: 'pending' | 'approved' | 'rejected';
  totalCents: number;
  perDayCents: number;
  reason?: string;
  charge?: 'due' | 'charged' | 'failed' | 'waived' | 'refunded';
}

/** The guest's own-insurance card status on their trip page, in plain words. */
export function ownInsuranceStatus(o: OwnInsuranceView): { title: string; detail: string; tone: 'muted' | 'success' | 'warning' } {
  const total = usd(o.totalCents);
  if (o.status === 'approved') return { title: 'Your insurance is accepted', detail: o.charge === 'refunded' ? `You’re covered by your own insurance on this trip. The ${total} CatoDrive Insurance charge was refunded to your card.` : 'You’re covered by your own insurance on this trip. No CatoDrive Insurance charge.', tone: 'success' };
  if (o.status === 'pending') return { title: 'We’re checking your insurance card', detail: `If it isn’t accepted, CatoDrive Insurance (${usd(o.perDayCents)}/day, ${total} in total) is added to your trip, as you agreed.`, tone: 'muted' };
  const charged = o.charge === 'charged' ? `${total} was charged to your card.` : o.charge === 'waived' ? 'No charge, as the trip was canceled.' : `${total} is charged to your card once the trip is confirmed.`;
  return { title: 'Your insurance card wasn’t accepted', detail: `${o.reason ? `${o.reason} ` : ''}CatoDrive Insurance is added to your trip. ${charged}`, tone: 'warning' };
}
