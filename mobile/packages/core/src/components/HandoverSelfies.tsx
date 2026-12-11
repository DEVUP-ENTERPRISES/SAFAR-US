import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { Camera, UserRound } from 'lucide-react-native';
import { Button, Card, Skeleton, Text, radius, space, useTheme, useToast } from '@catodrive/ui';
import { tripApi } from '../web/features/trips/api';
import { formatDateTime } from '../web/lib/utils/format';
import { ApiError } from '../web/lib/api/types';
import { safeMessage } from '../web/lib/utils/safe-message';
import { pickPhotos, uploadPhotos } from '../uploads';

/** Pickup selfie exchange, as on the website: the guest and the runner each take a selfie so both know who they are meeting. */
export function HandoverSelfies({ bookingId, bare = false }: { bookingId: string; bare?: boolean }) {
  const { c } = useTheme();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['handover-selfie', bookingId], queryFn: () => tripApi.handoverSelfies(bookingId), refetchInterval: 30_000, retry: false });
  const save = useMutation({
    mutationFn: async () => {
      const shot = await pickPhotos('camera', { selfie: true });
      if (!shot?.length) return null;
      const [up] = await uploadPhotos('trip_photo', shot.slice(0, 1));
      return tripApi.addHandoverSelfie(bookingId, { url: up.url, key: up.key });
    },
    onSuccess: (data) => {
      if (!data) return;
      qc.setQueryData(['handover-selfie', bookingId], data);
      toast({ tone: 'success', title: 'Selfie shared' });
    },
    onError: (e) => toast({ tone: 'error', title: e instanceof ApiError || e instanceof Error ? safeMessage(e.message) : 'That selfie didn’t upload. Try again.' }),
  });

  if (q.isPending) return <Skeleton height={180} />;
  if (q.isError || !q.data) return null;
  const s = q.data;
  const guest = s.role === 'guest';
  const other = guest ? 'Your host' : 'Your guest';

  const photo = (label: string, url: string | undefined, empty: string) => (
    <View style={{ flex: 1, gap: 4 }}>
      <View style={{ aspectRatio: 1, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: c.muted, alignItems: 'center', justifyContent: 'center' }}>
        {url ? <Image source={{ uri: url }} style={{ width: '100%', height: '100%' }} contentFit="cover" accessibilityLabel={label} /> : <Text variant="small" tone="muted" center style={{ paddingHorizontal: space.sm }}>{empty}</Text>}
      </View>
      <Text variant="small" numberOfLines={1} style={{ fontWeight: '600' }}>{label}</Text>
    </View>
  );

  const body = (
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {photo('You', s.mine?.url, s.open ? 'Not taken yet' : `Opens ${formatDateTime(s.opensAt)}`)}
        {photo(s.theirs?.name ? `${other}: ${s.theirs.name}` : other, s.theirs?.url, 'Waiting for their selfie')}
      </View>
      <Text variant="caption" tone="muted">
        {guest ? 'Take a quick selfie so your host knows who to hand the keys to. You’ll see their photo here too.' : 'Take a quick selfie so the guest knows who is bringing the car. Check their selfie matches the person in front of you.'}
      </Text>
      {s.open ? (
        <Button title={s.mine ? 'Retake selfie' : 'Take selfie'} variant={s.mine ? 'outline' : 'primary'} size="sm" full={false} icon={<Camera size={16} color={s.mine ? c.primary : c.primaryForeground} />} loading={save.isPending} onPress={() => save.mutate()} />
      ) : null}
    </View>
  );

  if (bare) return body;
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.sm }}>
        <UserRound size={18} color={c.primary} />
        <Text variant="heading">Pickup selfies</Text>
      </View>
      {body}
    </Card>
  );
}
