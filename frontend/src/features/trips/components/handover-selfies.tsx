'use client';

import { useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, UserRound } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { ApiError } from '@/lib/api/types';
import { formatDateTime } from '@/lib/utils/format';
import { uploadFiles } from '@/features/media/upload';
import { toJpeg } from '@/features/media/to-jpeg';
import { tripApi } from '@/features/trips/api';

/** Pickup selfie exchange: the guest and the runner each take a selfie so both know who they are meeting. */
export function HandoverSelfies({ bookingId, bare = false }: { bookingId: string; bare?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const q = useQuery({ queryKey: ['handover-selfie', bookingId], queryFn: () => tripApi.handoverSelfies(bookingId), refetchInterval: 30_000, retry: false });
  const save = useMutation({
    meta: { silentError: true },
    mutationFn: async (picked: File) => {
      const [up] = await uploadFiles('trip_photo', [await toJpeg(picked, 1600)]);
      return tripApi.addHandoverSelfie(bookingId, up);
    },
    onSuccess: (data) => { qc.setQueryData(['handover-selfie', bookingId], data); toast({ tone: 'success', title: 'Selfie shared' }); },
    onError: (e) => toast({ tone: 'error', title: e instanceof ApiError && e.status < 500 ? e.message : 'That selfie didn’t upload. Try again.' }),
  });

  if (q.isLoading) return <Skeleton className="h-40 w-full rounded-lg" />;
  if (q.isError || !q.data) return null;
  const s = q.data;
  const guest = s.role === 'guest';
  const other = guest ? 'Your host' : 'Your guest';

  const body = (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Photo label="You" url={s.mine?.url} empty={s.open ? 'Not taken yet' : `Opens ${formatDateTime(s.opensAt)}`} />
        <Photo label={s.theirs?.name ? `${other}: ${s.theirs.name}` : other} url={s.theirs?.url} empty="Waiting for their selfie" />
      </div>
      <p className="text-xs text-muted-foreground">
        {guest ? 'Take a quick selfie so your host knows who to hand the keys to. You’ll see their photo here too.' : 'Take a quick selfie so the guest knows who is bringing the car. Check their selfie matches the person in front of you.'}
      </p>
      {s.open && (
        <>
          <input ref={fileRef} type="file" accept="image/*" capture="user" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) save.mutate(f); }} />
          <Button variant={s.mine ? 'outline' : 'primary'} size="sm" loading={save.isPending} onClick={() => fileRef.current?.click()}>
            <Camera className="h-4 w-4" aria-hidden /> {s.mine ? 'Retake selfie' : 'Take selfie'}
          </Button>
        </>
      )}
    </div>
  );

  if (bare) return body;
  return (
    <Card>
      <CardContent className="space-y-3 py-5">
        <p className="flex items-center gap-2 font-semibold"><UserRound className="h-5 w-5 text-primary" aria-hidden /> Pickup selfies</p>
        {body}
      </CardContent>
    </Card>
  );
}

function Photo({ label, url, empty }: { label: string; url?: string; empty: string }) {
  return (
    <figure className="min-w-0">
      <div className="flex aspect-square items-center justify-center overflow-hidden rounded-lg bg-muted">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={label} className="h-full w-full object-cover" />
        ) : (
          <span className="px-2 text-center text-xs text-muted-foreground">{empty}</span>
        )}
      </div>
      <figcaption className="mt-1 truncate text-xs font-semibold">{label}</figcaption>
    </figure>
  );
}
