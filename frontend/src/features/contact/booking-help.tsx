'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { LifeBuoy } from 'lucide-react';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { useAuthStore } from '@/features/auth/store';
import { accountApi } from '@/features/account/api';
import { api } from '@/lib/api/client';
import { CONTACT } from './content';

export interface BookingHelpContext { vehicleId?: string; start?: string; end?: string; problem?: string }

/** "Having trouble booking?" in checkout: one tap sends the guest's phone and email from their account to our team. */
export function BookingHelp({ vehicleId, start, end, problem }: BookingHelpContext) {
  const status = useAuthStore((s) => s.status);
  // Same query and key the session uses, so the account is read once.
  const me = useQuery({ queryKey: ['me'], queryFn: () => accountApi.me(), enabled: status === 'authenticated', staleTime: 60_000 });
  const confirm = useConfirm();
  const toast = useToast();
  const send = useMutation({
    meta: { silentError: true },
    mutationFn: (message: string) =>
      api.post<{ id: string; repeat: boolean }>('/contact/booking-help', {
        vehicleId, start: start || undefined, end: end || undefined, problem: problem?.slice(0, 300) || undefined, message: message || undefined,
        page: typeof window !== 'undefined' ? window.location.pathname : undefined,
      }),
    onSuccess: (r) => toast({ tone: 'success', title: r.repeat ? 'We already have your request' : 'Thanks, we’re on it', description: 'Our team will call, text or email you shortly.' }),
    onError: () => toast({ tone: 'error', title: 'That didn’t send', description: `Please email us at ${CONTACT.email} and we’ll help right away.` }),
  });

  if (status !== 'authenticated') {
    return (
      <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
        <LifeBuoy className="h-3.5 w-3.5 shrink-0" aria-hidden />
        Having trouble booking? Email <a href={`mailto:${CONTACT.email}`} className="font-medium text-primary hover:underline">{CONTACT.email}</a>
      </p>
    );
  }

  const reach = [me.data?.phone, me.data?.email].filter(Boolean).join(' or ');
  const ask = async () => {
    const { ok, reason } = await confirm({
      title: 'Want us to contact you?',
      description: reach ? `Our team will reach you at ${reach} to help finish your booking.` : 'Our team will reach you on the details in your account to help finish your booking.',
      confirmLabel: 'Contact me',
      reason: { label: 'What’s going wrong? (optional)', placeholder: 'e.g. My card keeps getting declined' },
    });
    if (ok) send.mutate(reason);
  };

  return (
    <button
      type="button"
      onClick={() => void ask()}
      disabled={send.isPending}
      className="mx-auto flex items-center gap-1.5 rounded-sm text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
    >
      <LifeBuoy className="h-4 w-4 shrink-0" aria-hidden />
      {send.isSuccess ? 'Request sent. We’ll be in touch' : 'Having trouble booking? We’ll contact you'}
    </button>
  );
}
