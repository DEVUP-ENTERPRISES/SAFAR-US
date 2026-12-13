'use client';

import { useId, useState } from 'react';
import { ShieldCheck, Upload } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils/cn';
import { uploadFiles } from '@/features/media/upload';
import { documentsApi } from '@/features/documents/api';
import type { ProtectionPlanOption } from '../api';
import { fallbackConsent, perDayText, tripInsuranceText, type InsuranceChoice } from '../insurance-choice';

/** CatoDrive checkout: CatoDrive Insurance, or the guest's own card with the agreed fallback charge. */
export function InsuranceChoiceCard({ plan, days, value, onChange, issue }: { plan: ProtectionPlanOption; days: number; value: InsuranceChoice; onChange: (c: InsuranceChoice) => void; issue: string | null }) {
  const name = useId();
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const [up] = await uploadFiles('insurance', [file]);
      const doc = await documentsApi.create({ category: 'insurance', url: up.url, key: up.key });
      onChange({ ...value, documentId: doc._id, fileName: file.name });
    } catch (e) {
      setUploadError(e instanceof Error && e.message.length < 120 ? e.message : 'Your card didn’t upload. Please try again.');
    } finally {
      setUploading(false);
    }
  };

  const option = (kind: InsuranceChoice['kind'], title: string, price: string, detail: string) => (
    <label className={cn('flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm', value.kind === kind ? 'border-primary bg-primary/5' : 'border-border')}>
      <input type="radio" name={name} className="mt-1 accent-[hsl(var(--primary))]" checked={value.kind === kind} onChange={() => onChange({ ...value, kind })} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="font-semibold">{title}</span>
          <span className="tabular-nums font-semibold">{price}</span>
        </span>
        <span className="block text-xs text-muted-foreground">{detail}</span>
      </span>
    </label>
  );

  return (
    <section aria-labelledby={`${name}-h`} className="space-y-2">
      <h3 id={`${name}-h`} className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4 text-primary" aria-hidden />Insurance</h3>
      {option('catodrive', 'CatoDrive Insurance', perDayText(plan), `${tripInsuranceText(plan, days)} for ${days} ${days === 1 ? 'day' : 'days'}, added to your total. ${plan.description || 'Powered by Wheelbase'}.`)}
      {option('own', 'My own insurance', '$0', 'Upload your insurance card. We check it before your trip.')}
      {value.kind === 'own' && (
        <div className="space-y-3 rounded-lg border border-border bg-subtle p-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
            <Upload className="h-4 w-4 text-primary" aria-hidden />
            <span className="underline underline-offset-2">{uploading ? 'Uploading…' : value.fileName ? `Card uploaded: ${value.fileName}` : 'Upload your insurance card (photo or PDF)'}</span>
            <input type="file" accept="image/*,application/pdf" className="sr-only" disabled={uploading} onChange={(e) => void upload(e.target.files?.[0])} />
          </label>
          {uploadError && <p role="alert" className="text-xs text-destructive">{uploadError}</p>}
          <label className="block text-xs font-semibold">
            Policy end date
            <Input type="date" className="mt-1" value={value.expiresOn} onChange={(e) => onChange({ ...value, expiresOn: e.target.value })} />
          </label>
          <label className="flex cursor-pointer items-start gap-2 text-xs leading-relaxed">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[hsl(var(--primary))]" checked={value.agreed} onChange={(e) => onChange({ ...value, agreed: e.target.checked })} />
            <span>{fallbackConsent(plan, days)}</span>
          </label>
        </div>
      )}
      {issue && value.kind === 'own' && <p className="text-xs text-warning">{issue}</p>}
    </section>
  );
}
