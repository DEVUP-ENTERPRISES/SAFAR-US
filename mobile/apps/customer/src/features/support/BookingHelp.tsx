import { Pressable } from 'react-native';
import { useMutation, useQuery } from '@tanstack/react-query';
import { LifeBuoy } from 'lucide-react-native';
import { Text, space, useConfirm, useTheme, useToast } from '@catodrive/ui';
import { api } from '@catodrive/core/web/lib/api/client';
import { accountApi } from '@catodrive/core/web/features/account/api';
import { CONTACT } from '@catodrive/core/web/features/contact/content';

/** "Having trouble booking?" in checkout: one tap sends the guest's phone and email from their account to our team. */
export function BookingHelp({ vehicleId, start, end, problem }: { vehicleId?: string; start?: string; end?: string; problem?: string }) {
  const { c } = useTheme();
  const confirm = useConfirm();
  const toast = useToast();
  const me = useQuery({ queryKey: ['me'], queryFn: () => accountApi.me(), staleTime: 60_000 });
  const send = useMutation({
    mutationFn: (message: string) =>
      api.post<{ id: string; repeat: boolean }>('/contact/booking-help', {
        vehicleId, start: start || undefined, end: end || undefined, problem: problem?.slice(0, 300) || undefined, message: message || undefined, page: 'app/checkout',
      }),
    onSuccess: (r) => toast({ tone: 'success', title: r.repeat ? 'We already have your request. We’ll be in touch shortly.' : 'Thanks, our team will call, text or email you shortly.' }),
    onError: () => toast({ tone: 'error', title: `That didn’t send. Please email ${CONTACT.email}.` }),
  });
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
    <Pressable
      accessibilityRole="button"
      disabled={send.isPending}
      onPress={() => void ask()}
      hitSlop={8}
      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs, paddingVertical: space.xs }}
    >
      <LifeBuoy size={16} color={c.primary} />
      <Text variant="label" style={{ color: c.primary }}>{send.isSuccess ? 'Request sent. We’ll be in touch' : 'Having trouble booking? We’ll contact you'}</Text>
    </Pressable>
  );
}
