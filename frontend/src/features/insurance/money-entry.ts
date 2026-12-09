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
