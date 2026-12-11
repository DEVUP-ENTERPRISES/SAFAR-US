'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Camera, Check, Clock, Lock, ShieldCheck, Upload, X } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils/cn';
import { formatDateTime } from '@/lib/utils/format';
import { uploadFiles } from '@/features/media/upload';
import { toJpeg } from '@/features/media/to-jpeg';
import { tripApi, type InspectionAngle, type TripPhoto, type PhotoPhase } from '@/features/trips/api';
import { useInspection } from '@/features/trips/hooks';
import { LiveCamera, type CapturedShot } from './live-camera';
import { ShotDiagram, ShotLegend } from './shot-diagram';
import { AngleGuide, hasOutline } from './angle-guide';
import { siteUrl } from '@/lib/sites';

const GROUPS = [
  { id: 'walkaround', title: 'Walk-around' },
  { id: 'outside', title: 'Outside details' },
  { id: 'inside', title: 'Inside' },
  { id: 'id', title: 'ID & existing damage' },
] as const;

/**
 * Condition photos for one phase, for guest and host alike. Live camera photos
 * are stamped with time and place at capture; a photo picked from the gallery is
 * accepted but labelled Uploaded. Every photo is read-only once saved. The server decides when the window is open and how
 * many photos are needed; this only shows it. Keyed by booking, so pickup
 * photos work before the trip has started.
 */
export function InspectionPhotos({
  bookingId,
  phase,
  openSignal = 0,
}: {
  bookingId: string;
  phase: PhotoPhase;
  /** Bumping this opens the camera (used by the return-photo banner and ?capture=post). */
  openSignal?: number;
}) {
  const qc = useQueryClient();
  const { data: state, isLoading } = useInspection(bookingId);
  const [angleId, setAngleId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const uploadFor = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const handled = useRef(0);

  const angles = state?.angles ?? [];
  const win = state?.[phase];
  const allTaken = useMemo(() => (state?.photos ?? []).filter((p) => p.phase === phase), [state?.photos, phase]);
  // Each side shoots its own set: the guest's photos never tick off the host's cards, or the other way round.
  const taken = useMemo(() => allTaken.filter((p) => !p.role || p.role === state?.role), [allTaken, state?.role]);
  const theirs = useMemo(() => allTaken.filter((p) => p.role && p.role !== state?.role), [allTaken, state?.role]);
  const shotsOf = (id: string) => taken.filter((p) => p.angle === id);
  const needOf = (a: InspectionAngle) => a.shots ?? 1;
  const required = new Set(state?.requiredAngles ?? []);
  const open = (a: InspectionAngle) => needOf(a) > 0 && shotsOf(a.id).length < needOf(a);
  // Required shots first, then the rest in walking order.
  const nextAngle = (angles.find((a) => required.has(a.id) && open(a)) ?? angles.find(open))?.id ?? null;
  const canShoot = !!win?.open && taken.length < win.max;

  useEffect(() => {
    if (openSignal > handled.current && canShoot && nextAngle) {
      handled.current = openSignal;
      setAngleId(nextAngle);
    }
  }, [openSignal, canShoot, nextAngle]);

  if (isLoading || !state || !win) return <Skeleton className="h-40 w-full rounded-lg" />;

  const angle = angles.find((a) => a.id === angleId);
  // Photos under an angle this guide no longer lists (from an older app version) stay visible.
  const others = taken.filter((p) => !angles.some((a) => a.id === p.angle));
  const title = phase === 'pre' ? 'Pickup photos' : 'Return photos';
  const enough = taken.length >= win.required;

  const onUse = async (shot: CapturedShot) => {
    if (!angle) return;
    const [uploaded] = await uploadFiles('trip_photo', [new File([shot.blob], 'condition.jpg', { type: 'image/jpeg' })]);
    await tripApi.addPhotos(bookingId, phase, [
      {
        url: uploaded.url,
        key: uploaded.key,
        angle: angle.id,
        lat: shot.lat,
        lng: shot.lng,
        accuracyM: shot.accuracyM,
        capturedAtClient: shot.capturedAt.toISOString(),
        sha256: shot.sha256,
        ...(shot.noLocation ? { noLocation: true as const } : {}),
      },
    ]);
    setAngleId(null);
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['inspection', bookingId] }),
      qc.invalidateQueries({ queryKey: ['trip'] }),
      qc.invalidateQueries({ queryKey: ['host-trip'] }),
    ]);
  };

  const pickUpload = (id: string) => {
    uploadFor.current = id;
    fileRef.current?.click();
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    const id = uploadFor.current;
    if (!picked || !id) return;
    if (!picked.type.startsWith('image/')) return toast({ tone: 'error', title: 'Choose a photo', description: 'Only image files can be used as condition photos.' });
    setUploadingId(id);
    try {
      const file = await toJpeg(picked);
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
      const [uploaded] = await uploadFiles('trip_photo', [file]);
      await tripApi.addPhotos(bookingId, phase, [
        { url: uploaded.url, key: uploaded.key, angle: id, sha256, capturedAtClient: new Date(picked.lastModified || Date.now()).toISOString(), fromGallery: true },
      ]);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['inspection', bookingId] }),
        qc.invalidateQueries({ queryKey: ['trip'] }),
        qc.invalidateQueries({ queryKey: ['host-trip'] }),
      ]);
    } catch {
      toast({ tone: 'error', title: 'That photo didn’t upload', description: 'Check your connection and try again, or take it with the camera.' });
    } finally {
      setUploadingId(null);
    }
  };

  const lockedLabel = win.open ? 'Limit reached' : win.reason === 'not_yet' ? `Opens ${formatDateTime(win.opensAt)}` : win.reason === 'no_trip' ? 'Opens once the trip starts' : 'Window closed';
  const preview = angles.find((a) => a.id === previewId);

  const status = win.open
    ? win.closesAt && phase === 'pre' && state.tripId
      ? `Open until ${formatDateTime(win.closesAt)}.`
      : null
    : win.reason === 'not_yet'
      ? `Photos open ${formatDateTime(win.opensAt)}.`
      : win.reason === 'no_trip'
        ? 'Return photos open once the trip has started.'
        : 'This photo window is closed.';

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-5 w-5 text-primary" /> {title}
          </CardTitle>
          <span
            className={cn(
              'rounded-full px-2.5 py-0.5 text-xs font-bold',
              enough ? 'bg-success/15 text-success' : 'bg-primary/10 text-primary',
            )}
          >
            {taken.length}
            {win.required > 0 ? ` / ${win.required} needed` : ''}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          {angles.length} shots, about five minutes. Start at the front and walk counterclockwise so nothing gets skipped.
        </p>
        <p className="text-xs text-muted-foreground">
          {phase === 'pre' ? 'Take them before you drive off.' : 'Take them as you return the car.'} Photos are taken live, stamped with the time and place, and can’t be changed afterwards.
        </p>
      </CardHeader>
      <CardContent className="space-y-5">
        {status && (
          <p className="flex items-center gap-2 rounded-lg bg-muted/60 p-2.5 text-xs font-medium text-muted-foreground">
            <Clock className="h-4 w-4 shrink-0" /> {status}
          </p>
        )}

        <ShotLegend />

        {GROUPS.map((g) => {
          const cards = angles.filter((a) => (a.group ?? 'walkaround') === g.id);
          if (!cards.length) return null;
          return (
            <section key={g.id} className="space-y-3">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-base font-bold">{g.title}</h3>
                <span className="text-xs text-muted-foreground">
                  {cards.length} shots{g.id === 'walkaround' ? ', counterclockwise' : ''}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {cards.map((a) => {
                  const number = angles.indexOf(a) + 1;
                  const shots = shotsOf(a.id);
                  const need = needOf(a);
                  const done = need > 0 && shots.length >= need;
                  const canAdd = canShoot && (need === 0 || shots.length < need);
                  const cover = done ? shots[0] : undefined;
                  return (
                    <div
                      key={a.id}
                      className={cn(
                        'flex flex-col rounded-lg border bg-card p-3 transition-colors hover:border-primary/50',
                        done ? 'border-success/50' : canAdd ? 'border-primary/40' : 'border-border',
                      )}
                    >
                    <button
                      type="button"
                      onClick={() => (canAdd ? setAngleId(a.id) : setPreviewId(a.id))}
                      aria-label={canAdd ? `Take photo ${number}: ${a.label}` : `How to take photo ${number}: ${a.label}`}
                      className="flex flex-1 flex-col rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="flex items-center justify-between">
                        <Camera className="h-4 w-4 text-muted-foreground" />
                        <span
                          className={cn(
                            'flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold',
                            done ? 'bg-success text-white' : 'bg-muted text-muted-foreground',
                          )}
                        >
                          {done ? <Check className="h-3.5 w-3.5" /> : number}
                        </span>
                      </div>
                      <div className="relative my-2 aspect-[4/3] overflow-hidden rounded-lg">
                        {cover ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={cover.url} alt={a.label} className="h-full w-full object-cover" />
                        ) : (
                          <ShotDiagram angle={a.id} className="h-full w-full text-muted-foreground" />
                        )}
                        {(need !== 1 && shots.length > 0) && (
                          <span className="absolute bottom-1.5 end-1.5 rounded-full bg-black/70 px-2 py-0.5 text-xs font-bold text-white">
                            {need > 0 ? `${shots.length} of ${need}` : `${shots.length} taken`}
                          </span>
                        )}
                      </div>
                      <span className="flex flex-wrap items-center gap-1.5 text-[15px] font-bold leading-snug">
                        {a.label}
                        {required.has(a.id) && <span className="rounded-full bg-warning/15 px-1.5 py-0.5 text-xs font-bold text-warning">Required</span>}
                      </span>
                      {a.hint && <span className="mt-0.5 text-xs leading-snug text-muted-foreground">{a.hint}</span>}
                      {cover && <span className="mt-1 text-xs font-semibold text-success">{cover.role === 'host' ? 'Host' : 'Guest'} photo{cover.source === 'upload' ? <span className="text-warning"> · Uploaded</span> : cover.locationMissing ? <span className="text-warning"> · no location</span> : null}</span>}
                      {need === 0 && !shots.length && <span className="mt-1 text-xs font-semibold text-muted-foreground">Only if the car has marks</span>}
                      {!done && !canAdd && (
                        <span className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground"><Lock className="h-3.5 w-3.5" aria-hidden /> {lockedLabel}</span>
                      )}
                    </button>
                    {!done && canAdd && (
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                        <button type="button" onClick={() => setAngleId(a.id)} className="inline-flex items-center gap-1 rounded-sm text-xs font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          <Camera className="h-3.5 w-3.5" aria-hidden /> Take
                        </button>
                        <button type="button" disabled={!!uploadingId} onClick={() => pickUpload(a.id)} aria-label={`Upload photo ${number}: ${a.label}`} className="inline-flex items-center gap-1 rounded-sm text-xs font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
                          <Upload className="h-3.5 w-3.5" aria-hidden /> {uploadingId === a.id ? 'Uploading…' : 'Upload'}
                        </button>
                      </div>
                    )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}

        {others.length > 0 && (
          <div className="grid grid-cols-4 gap-2">
            {others.map((p) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={p.url} src={p.url} alt="Condition photo" className="aspect-square w-full rounded-lg object-cover" />
            ))}
          </div>
        )}

        <TheirPhotos who={state.role === 'host' ? 'guest' : 'host'} phase={phase} photos={theirs} angles={angles} required={win.required} />

        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => void onFile(e)} />
        <div className="space-y-1 text-xs text-muted-foreground">
          <p>Left and right are as if you were sitting in the driver’s seat. Card numbers match the shooting order.</p>
          <p>Taking photos live is best: they are stamped with the time and place. Uploaded photos are accepted and marked Uploaded.</p>
          {/* The guide lives on the public site; host and operations panels open it there in a new tab. */}
          <a href={siteUrl('guest', '/help/photo-guide')} target="_blank" rel="noopener noreferrer" className="inline-flex font-semibold text-primary hover:underline">
            Why each shot matters
          </a>
        </div>

        {canShoot && nextAngle && (
          <Button className="w-full" onClick={() => setAngleId(nextAngle)}>
            <Camera className="h-4 w-4" /> Take photo {angles.findIndex((a) => a.id === nextAngle) + 1}: {angles.find((a) => a.id === nextAngle)?.label}
          </Button>
        )}
        {!win.open && taken.length === 0 && win.reason === 'closed' && (
          <p className="text-xs text-muted-foreground">No {phase === 'pre' ? 'pickup' : 'return'} photos were taken.</p>
        )}
      </CardContent>

      {preview && (
        <ShotPreview
          label={`${angles.indexOf(preview) + 1}. ${preview.label}`}
          angle={preview.id}
          hint={preview.hint}
          photos={shotsOf(preview.id).map((p) => p.url)}
          note={canShoot ? undefined : lockedLabel}
          onClose={() => setPreviewId(null)}
        />
      )}

      {angle && (
        <LiveCamera
          stamp={{
            code: state.code,
            vehicle: state.vehicleLabel,
            plate: state.plate,
            role: state.role,
            phase,
            angleLabel: angle.label,
          }}
          guide={angle.id}
          tip={angle.hint}
          requireLocation={state.requireLocation}
          onUse={onUse}
          onClose={() => setAngleId(null)}
        />
      )}
    </Card>
  );
}

// The other side's photos for this phase, read-only, so host and guest can each check what the other recorded.
function TheirPhotos({ who, phase, photos, angles, required }: { who: 'guest' | 'host'; phase: PhotoPhase; photos: TripPhoto[]; angles: InspectionAngle[]; required: number }) {
  const label = (id: string) => {
    const i = angles.findIndex((a) => a.id === id);
    return i < 0 ? 'Condition photo' : `${i + 1}. ${angles[i].label}`;
  };
  const sorted = [...photos].sort((a, b) => angles.findIndex((x) => x.id === a.angle) - angles.findIndex((x) => x.id === b.angle));
  const enough = required > 0 && photos.length >= required;
  const Who = who === 'guest' ? 'Guest' : 'Host';
  return (
    <section className="space-y-3 border-t border-border pt-4" aria-label={`${Who}’s ${phase === 'pre' ? 'pickup' : 'return'} photos`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-bold">{Who}’s {phase === 'pre' ? 'pickup' : 'return'} photos</h3>
        <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums', enough ? 'bg-success/15 text-success' : photos.length ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground')}>
          {photos.length}{required > 0 ? ` / ${required}` : ''} uploaded
        </span>
      </div>
      {photos.length === 0 ? (
        <p className="text-sm text-muted-foreground">The {who} hasn’t added any {phase === 'pre' ? 'pickup' : 'return'} photos yet.</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {sorted.map((p) => (
            <a key={p.url} href={p.url} target="_blank" rel="noopener noreferrer" className="group flex flex-col gap-1 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={`${Who} photo: ${label(p.angle ?? '')}`} loading="lazy" className="aspect-[4/3] w-full rounded-lg border border-border object-cover group-hover:border-primary/50" />
              <span className="text-xs font-semibold leading-snug">{label(p.angle ?? '')}</span>
              <span className="text-xs text-muted-foreground">
                {formatDateTime(p.at)}
                {p.source === 'upload' ? <span className="text-warning"> · Uploaded</span> : p.locationMissing ? <span className="text-warning"> · no location</span> : null}
              </span>
            </a>
          ))}
        </div>
      )}
    </section>
  );
}

// Shown when a card can't be shot right now: how to frame it, where to stand, and any photo already taken.
function ShotPreview({ label, angle, hint, photos, note, onClose }: { label: string; angle: string; hint?: string; photos: string[]; note?: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-ink/60 sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={label} className="max-h-[92vh] w-full overflow-y-auto rounded-t-lg bg-card p-5 shadow-lg sm:max-w-lg sm:rounded-lg" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-xl font-semibold">{label}</h3>
          <button type="button" autoFocus aria-label="Close" onClick={onClose} className="rounded-sm p-1 text-muted-foreground hover:bg-muted"><X className="h-5 w-5" /></button>
        </div>
        {photos.length ? (
          <div className="mt-4 grid gap-2">
            {photos.map((u) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={u} src={u} alt={label} className="w-full rounded-lg object-contain" />
            ))}
          </div>
        ) : (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <p className="text-xs font-semibold text-muted-foreground">Where to stand</p>
              <ShotDiagram angle={angle} className="mt-2 aspect-[4/3] w-full text-muted-foreground" />
            </div>
            {hasOutline(angle) && (
              <div className="rounded-lg border border-border bg-ink p-3">
                <p className="text-xs font-semibold text-white/70">What the camera shows</p>
                <AngleGuide angle={angle} className="mt-2 w-full text-white/70" />
              </div>
            )}
          </div>
        )}
        {hint && <p className="mt-4 text-sm">{hint}</p>}
        {note && <p className="mt-3 flex items-center gap-2 rounded-lg bg-muted/60 p-2.5 text-xs font-medium text-muted-foreground"><Lock className="h-4 w-4 shrink-0" /> {note}. You can take this photo in the app once it opens.</p>}
      </div>
    </div>
  );
}
