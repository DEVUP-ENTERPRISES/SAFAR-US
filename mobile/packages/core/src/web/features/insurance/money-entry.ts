// Generated from frontend/src/features/insurance/money-entry.ts by mobile/tools/sync-web.js. Edit the web file, then run `npm run sync:api`.
export interface MoneyEntryView {
  id: number;
  kind: 'charge' | 'refund' | 'deposit_hold' | 'deposit_release' | 'payout' | 'other';
  type: string;
  label: string;
  status: string;
  scheduled: boolean;
  amountCents: number;
  refundedCents?: number;
  dueAt?: string;
  at?: string;
  expectedAt?: string;
  card?: string;
}
