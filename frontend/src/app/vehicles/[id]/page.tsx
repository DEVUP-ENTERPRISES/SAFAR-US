'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Users, Gauge, Fuel, Check, DoorOpen, ShieldCheck, Gauge as MileIcon, ClipboardList, Sparkles, LifeBuoy, Headphones, CalendarCheck, Grid2x2, Umbrella, CalendarX2 } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Rating } from '@/components/ui/rating';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { formatMoney, kmToMiles, perKmToPerMile, FUEL_LABEL } from '@/lib/utils/format';
import { HostProfileCard, useHostPublicProfile } from '@/features/host/components/host-profile-card';
import { AskHostPanel } from '@/features/vehicles/components/ask-host-panel';
import { DemandBadge } from '@/features/vehicles/components/demand-badge';
import { DailyPrice } from '@/features/subscriptions/member-ui';
import { VehicleRating, VehicleBadges } from '@/features/vehicles/components/vehicle-rating';
import { cn } from '@/lib/utils/cn';
import { useVehicle } from '@/features/vehicles/hooks';
import { vehicleApi } from '@/features/vehicles/api';
import { SimilarCars } from '@/features/vehicles/components/similar-cars';
import { usePlatformConfig, describeCancellation, leadMinutes, bookingsOpen } from '@/features/platform/config';
import { useRecentlyViewed } from '@/features/vehicles/recently-viewed';
import { WishlistButton } from '@/features/favorites/wishlist-button';
import { ShareButton } from '@/features/vehicles/components/share-button';
import { AvailabilityCalendar } from '@/features/vehicles/components/availability-calendar';
import { PhotoLightbox } from '@/features/vehicles/components/photo-lightbox';
import { useSearchBar, keepFuture } from '@/features/search/search-store';
import { isoToWall, wallDate, zoneForState } from '@/lib/utils/us-time';
import { reviewsApi } from '@/features/reviews/api';
import { WheelbaseBookPanel, type TripDates } from '@/features/wheelbase/wheelbase-book-panel';
import { OwnBookPanel } from '@/features/bookings/components/own-book-panel';
import { wheelbaseApi, takenDays } from '@/features/wheelbase/api';
import { MarketCompare } from '@/features/promo/market-compare';
import { holidaySaleOn } from '@/features/promo/holiday-sale';



export default function VehicleDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data: v, isLoading, isError } = useVehicle(id);
  const { data: hostProfile } = useHostPublicProfile(v?.hostId);
  const platformCfg = usePlatformConfig();
  const bookings = bookingsOpen(platformCfg.data);
  /** The soonest pickup this car allows right now: the platform notice, raised by the car's own. */
  const earliestPickup = () => wallDate(Date.now() + leadMinutes(platformCfg.data, v?.listing?.advanceNoticeHours ?? 0) * 60_000, zoneForState(v?.location?.state));
  const { track } = useRecentlyViewed();

  // Gallery selection - setter is used by the thumbnail grid; the value is not
  // read yet (lightbox is not wired up).
  // Which photo the full-screen viewer is showing; null means closed.
  const [lightbox, setLightbox] = useState<number | null>(null);
  // One trip for the whole page: the calendar and the booking box both read and change it.
  const [trip, setTrip] = useState<TripDates>({ start: '', end: '' });
  // Mobile only: the booking panel is a bottom sheet rather than a block the
  // guest has to scroll past the reviews to reach.
  const [sheetOpen, setSheetOpen] = useState(false);
  // While the sheet is up it owns the screen: the page behind it must not
  // scroll (otherwise flicking the sheet scrolls the reviews underneath), and
  // Escape has to close it like any other dialog.
  useEffect(() => {
    if (!sheetOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSheetOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [sheetOpen]);
  useEffect(() => {
    if (v?._id) track(v._id);
  }, [v?._id, track]);

  const reviews = useQuery({
    queryKey: ['reviews', v?.hostId],
    queryFn: () => reviewsApi.forSubject(v!.hostId),
    enabled: !!v?.hostId,
  });
  const ratingBreakdown = useQuery({
    queryKey: ['reviews-distribution', v?.hostId],
    queryFn: () => reviewsApi.distribution(v!.hostId),
    enabled: !!v?.hostId,
  });
  // Same request the booking box makes, so both show Wheelbase's taken days from one answer.
  const wbOptions = useQuery({
    queryKey: ['wb-options', id],
    queryFn: () => wheelbaseApi.options(id),
    staleTime: 10 * 60_000,
    enabled: !!v?.wheelbaseBooking?.rentalId,
  });
  const taken = useMemo(() => takenDays(wbOptions.data?.unavailable ?? []), [wbOptions.data]);
  // Real market comparison for the "great deal" badge - the local median for
  // this category, so the claim is earned rather than always shown.
  const marketPrice = useQuery({
    queryKey: ['price-suggestion', id],
    queryFn: () =>
      vehicleApi.priceSuggestion({
        lng: v!.location.coordinates[0],
        lat: v!.location.coordinates[1],
        category: v!.category,
        fuelType: v!.fuelType,
      }),
    enabled: !!v?.location?.coordinates,
  });

  // Dates arrive from a "your dates opened up" alert, from sign-in coming back, or from the search; a past pickup moves to the next valid day.
  const searched = useSearchBar();
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const asStamp = (x: string) => (/^\d{4}-\d{2}-\d{2}$/.test(x) ? `${x}T10:00` : isoToWall(x, zoneForState(v?.location?.state)));
    const s0 = q.get('start') ?? '';
    const e0 = q.get('end') ?? '';
    const fromLink = s0 && e0 && !isNaN(Date.parse(s0)) && !isNaN(Date.parse(e0));
    const pair = fromLink
      ? [asStamp(s0), asStamp(e0)]
      : searched.fromDate && searched.untilDate ? [`${searched.fromDate}T${searched.fromTime || '10:00'}`, `${searched.untilDate}T${searched.untilTime || '10:00'}`] : null;
    if (!pair) return;
    const kept = keepFuture(pair[0], pair[1], earliestPickup());
    if (kept.end.slice(0, 10) > kept.start.slice(0, 10)) setTrip({ start: kept.start.slice(0, 10), end: kept.end.slice(0, 10) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);


  if (isLoading) return <Skeleton className="h-[70vh] w-full" />;
  if (isError || !v) return <ErrorState message="Vehicle not found." />;

  const photos = v.photos?.length ? v.photos : [];

  // Trip length for the similar-cars totals and any length-of-trip messaging.
  const days = trip.start && trip.end
    ? Math.max(1, Math.round((Date.parse(trip.end) - Date.parse(trip.start)) / 86_400_000))
    : undefined;

  // Real signals - no hardcoded claims.
  const median = marketPrice.data?.median ?? 0;
  const isGreatDeal = median > 0 && v.pricing.dailyPrice < median;
  const dealPct = isGreatDeal ? Math.round(((median - v.pricing.dailyPrice) / median) * 100) : 0;
  const mileage = v.mileageLimit;
  // Cancellation copy generated from live platform config - never hardcoded.
  const cancelTerms = describeCancellation(v.listing.cancellationPolicy, platformCfg.data);

  return (
    // pb clears the fixed mobile price bar; from lg there is no bar.
    <div className="space-y-6 pb-32 sm:space-y-10 lg:pb-20">
      {lightbox !== null && (
        <PhotoLightbox
          photos={photos}
          index={lightbox}
          onIndexChange={setLightbox}
          onClose={() => setLightbox(null)}
          alt={`${v.year} ${v.make} ${v.model}`}
        />
      )}

      {/* 1. Photo header */}
      <div className="-mx-4 sm:mx-0">
        <div className="relative overflow-hidden bg-background sm:rounded-lg">
          {/*
            The desktop grid is explicitly two rows. It was cols-4 with the hero
            spanning two rows and no row definition, so the secondary photos
            flowed into implicit rows and were clipped by the fixed height -
            which is why the bottom row appeared cut in half.
          */}
          <div className="flex h-[35vh] snap-x snap-mandatory overflow-x-auto hide-scrollbar sm:grid sm:h-[55vh] sm:grid-cols-4 sm:grid-rows-2 sm:gap-2 sm:overflow-visible">
            {/* Hero */}
            <button
              type="button"
              onClick={() => photos.length && setLightbox(0)}
              className="relative h-full w-[100vw] shrink-0 snap-center sm:col-span-2 sm:row-span-2 sm:w-auto sm:snap-align-none"
              aria-label="Open photos"
            >
              {photos[0]?.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photos[0].url} alt={`${v.year} ${v.make} ${v.model}`} className="h-full w-full object-cover" />
              ) : (
                <div className="brand-gradient flex h-full w-full items-center justify-center text-8xl font-black text-white/80">
                  {v.make.slice(0, 1)}{v.model.slice(0, 1)}
                </div>
              )}
            </button>

            {/* Four secondary tiles fill the remaining 2x2 exactly. */}
            {photos.slice(1, 5).map((p, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setLightbox(i + 1)}
                className="relative hidden h-full w-full sm:block"
                aria-label={`Open photo ${i + 2}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={p.url}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full cursor-pointer object-cover transition-opacity hover:opacity-90"
                />
              </button>
            ))}

            {/* Mobile swipes through everything rather than stopping at five. */}
            {photos.slice(1).map((p, i) => (
              <button
                key={`m-${i}`}
                type="button"
                onClick={() => setLightbox(i + 1)}
                className="relative h-full w-[100vw] shrink-0 snap-center sm:hidden"
                aria-label={`Open photo ${i + 2}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>

          {/* The way to the rest of the photos. Without this, anything past the
              fifth was unreachable on desktop. */}
          {photos.length > 1 && (
            <button
              type="button"
              onClick={() => setLightbox(0)}
              className="absolute bottom-4 end-4 z-10 hidden items-center gap-2 rounded-full bg-background/95 px-4 py-2.5 text-sm font-semibold shadow-float backdrop-blur-md transition-transform hover:scale-105 sm:inline-flex"
            >
              <Grid2x2 className="h-4 w-4" />
              Show all {photos.length} photos
            </button>
          )}

          {/* Mobile gets a position counter instead - a button would sit on top
              of the photo people are swiping. */}
          {photos.length > 1 && (
            <span className="absolute bottom-3 end-3 z-10 rounded-full bg-black/55 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-md sm:hidden">
              {photos.length} photos
            </span>
          )}

          <div className="absolute end-4 top-4 z-10 flex items-center gap-2">
            <div className="bg-background/90 backdrop-blur-md rounded-full hover:scale-105 transition-transform overflow-hidden">
              <ShareButton title={`${v.year} ${v.make} ${v.model}`} />
            </div>
            <div className="bg-background/90 backdrop-blur-md rounded-full hover:scale-105 transition-transform overflow-hidden">
              <WishlistButton vehicleId={v._id} />
            </div>
          </div>
        </div>
      </div>

      {/*
        minmax(0,1fr), not 1fr.

        A grid track sized `1fr` still has `min-width: auto`, so it refuses to
        shrink below the intrinsic width of its widest child. Anything wide in
        this column - the spec grid, a long unbroken string, the calendar -
        pushed the track past the viewport, and because body carries
        overflow-x-hidden the excess was silently CLIPPED rather than
        scrollable. On a phone that meant the right-hand side of this page,
        which is where the booking panel and half the calendar live, simply
        could not be reached.

        min-w-0 on the column itself is the same fix one level down, for the
        flex and grid children inside it.
      */}
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-16">
        <div className="min-w-0 space-y-10">
          {/* Header */}
        <div>
          <h1 className="display text-3xl leading-tight text-foreground sm:text-4xl">
            {v.make} {v.model} {v.year}
          </h1>
          <div className="mt-2.5 flex items-center gap-2 text-[17px] font-medium text-foreground">
            <span className="capitalize text-muted-foreground">{v.bodyType} · {v.transmission}</span>
            <span className="text-muted-foreground">·</span>
            <VehicleRating vehicle={v} className="text-[16px]" />
          </div>
          <div className="mt-4"><VehicleBadges vehicle={v} /></div>
          <div className="mt-3">
            <DemandBadge vehicleId={v._id} />
          </div>
        </div>

        {/* Specs Pills */}
        <div className="flex flex-wrap gap-2.5">
          <Spec icon={<Users className="h-4 w-4" />} label={`${v.seats} seats`} />
          <Spec icon={<DoorOpen className="h-4 w-4" />} label={`${v.specs?.doors || 4} doors`} />
          <Spec icon={<Fuel className="h-4 w-4" />} label={FUEL_LABEL[v.fuelType]} />
          <Spec icon={<Gauge className="h-4 w-4" />} label={v.transmission} />
        </div>

        {/* The owner's checked area price leads; otherwise the local median from our own listings. */}
        {v.marketDaily ? <MarketCompare v={v} variant="page" /> : isGreatDeal && (
          <div className="rounded-lg bg-success/10 p-4 text-success">
            <p className="font-bold">Great deal!</p>
            <p className="mt-0.5 text-[15px]">
              About {dealPct}% below the typical {v.category} in {v.location.city || 'this area'}.
            </p>
          </div>
        )}

        {/* Turo-style sections */}
        <div className="space-y-8 divide-y divide-border">
          <div className="pt-8 first:pt-0">
            <h2 className="mb-4 text-2xl font-bold tracking-tight">Pickup & return location</h2>
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-[17px] font-medium leading-snug">{v.location.address || v.location.city || 'On-site at Airport'}</p>
                <p className="mt-1 text-[15px] text-muted-foreground">About airport pickups ⓘ</p>
              </div>
            </div>
          </div>

          <div className="pt-8">
            <h2 className="mb-4 text-2xl font-bold tracking-tight">Cancellation policy</h2>
            <div className="flex gap-4">
              <span className="mt-0.5 shrink-0"><Check className="h-6 w-6 stroke-[1.5]" /></span>
              <div>
                <p className="text-[17px] font-medium">{cancelTerms.title} cancellation</p>
                <p className="mt-1 text-[15px] leading-relaxed text-muted-foreground">{cancelTerms.detail}</p>
                <a
                  href={platformCfg.data?.legal?.cancellationUrl || '/legal'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-block text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
                >
                  Full cancellation policy
                </a>
              </div>
            </div>
          </div>

          <div className="pt-8">
            <h2 className="mb-4 text-2xl font-bold tracking-tight">Distance included</h2>
            <div className="flex gap-4">
              <span className="mt-0.5 shrink-0"><MileIcon className="h-6 w-6 stroke-[1.5]" /></span>
              {mileage && mileage.perDayKm > 0 ? (
                <div>
                  <p className="text-[17px] font-medium">
                    {kmToMiles(mileage.perDayKm).toLocaleString()} miles/day
                    {days ? ` · ${kmToMiles(mileage.perDayKm * days).toLocaleString()} miles this trip` : ''}
                  </p>
                  <p className="mt-1 text-[15px] leading-relaxed text-muted-foreground">
                    {formatMoney({ amount: perKmToPerMile(mileage.overageFeePerKm), currency: v.pricing.currency })}/mile for additional distance driven
                  </p>
                </div>
              ) : (
                <div>
                  <p className="text-[17px] font-medium">Unlimited distance</p>
                  <p className="mt-1 text-[15px] leading-relaxed text-muted-foreground">Drive as far as you like — no mileage cap on this car.</p>
                </div>
              )}
            </div>
          </div>

          <div className="pt-8">
            <h2 className="mb-4 text-2xl font-bold tracking-tight">Insurance &amp; protection</h2>
            <div className="flex gap-4">
              <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 stroke-[1.5]" />
              <div>
                <p className="text-[17px] font-medium">Every trip is insured</p>
                <p className="mt-1 text-[15px] leading-relaxed text-muted-foreground">
                  Choose your protection plan at checkout. The refundable security deposit is held at checkout and released after the trip.
                </p>
              </div>
            </div>
          </div>

          <div className="pt-8">
            <h2 className="mb-4 text-2xl font-bold tracking-tight">Peace of mind</h2>
            <div className="space-y-4">
              <PeaceItem icon={<Sparkles className="h-6 w-6 stroke-[1.5]" />} title="No car wash necessary" detail="Just keep the car tidy and return it as you found it." />
              {v.insurance?.approved && (
                <PeaceItem
                  icon={<Umbrella className="h-6 w-6 stroke-[1.5]" />}
                  title="Insured trip"
                  detail={`Covered under ${v.insurance.planLabel || 'the car’s insurance plan'}.${v.insurance.minRenterAge ? ` Drivers must be ${v.insurance.minRenterAge} or older.` : ''}`}
                />
              )}
              <PeaceItem icon={<CalendarCheck className="h-6 w-6 stroke-[1.5]" />} title={`${cancelTerms.title} cancellation`} detail={cancelTerms.detail || 'Cancel per the host’s policy for a refund.'} />
              <PeaceItem icon={<LifeBuoy className="h-6 w-6 stroke-[1.5]" />} title="Support when you need it" detail="Message your host in-app, and reach our team from your trip screen." />
              <PeaceItem icon={<Headphones className="h-6 w-6 stroke-[1.5]" />} title="Two-way reviews" detail="Verified guests and hosts rate each trip, so you always know who you’re booking with." />
            </div>
          </div>

          <div className="pt-8">
            <h2 className="mb-4 text-2xl font-bold tracking-tight">Hosted by</h2>
            <HostProfileCard hostId={v.hostId} />
            <div className="mt-4 max-w-sm">
              <AskHostPanel vehicleId={v._id} hostName={hostProfile?.displayName ?? 'the host'} />
            </div>
          </div>
        </div>

        {v.listing.description && (
          <p className="text-lg leading-relaxed text-muted-foreground">{v.listing.description}</p>
        )}

        {/* Features */}
        {v.features.length > 0 && (
          <div>
            <h2 className="mb-4 text-xl font-bold tracking-tight">Features</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-y-4 gap-x-8">
              {v.features.map((f) => (
                <span key={f} className="flex items-center gap-3 text-[15px] capitalize">
                  <Check className="h-5 w-5 text-foreground stroke-[1.5]" /> {f}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Cards section (Delivery, Protection, Mileage, Rules) */}
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardContent className="p-6 sm:p-8">
              <div className="flex items-center gap-2 font-medium"><ShieldCheck className="h-5 w-5 text-primary" /> Protection</div>
              <p className="mt-1 text-sm text-muted-foreground capitalize">{v.listing.cancellationPolicy} cancellation · insured trips</p>
            </CardContent>
          </Card>
          {v.mileageLimit && v.mileageLimit.perDayKm > 0 && (
            <Card>
              <CardContent className="p-6 sm:p-8">
                <div className="flex items-center gap-2 font-medium"><MileIcon className="h-5 w-5 text-primary" /> Mileage</div>
                <p className="mt-1 text-sm text-muted-foreground">
                  {kmToMiles(v.mileageLimit.perDayKm).toLocaleString()} miles/day included · {formatMoney({ amount: perKmToPerMile(v.mileageLimit.overageFeePerKm), currency: v.pricing.currency })}/mile over the daily limit
                </p>
              </CardContent>
            </Card>
          )}
          {v.tripRules && v.tripRules.length > 0 && (
            <Card>
              <CardContent className="p-6 sm:p-8">
                <div className="flex items-center gap-2 font-medium"><ClipboardList className="h-5 w-5 text-primary" /> Trip rules</div>
                <ul className="mt-1 space-y-1 text-sm text-muted-foreground">
                  {v.tripRules.map((r, i) => <li key={i}>• {r}</li>)}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Availability calendar */}
        <div>
          <h2 className="mb-3 font-semibold">Availability</h2>
          <AvailabilityCalendar
            taken={taken}
            vehicle={v}
            value={trip}
            onPick={(start, end) => setTrip({ start, end })}
          />
        </div>

        {/* Reviews */}
        <div>
          <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="text-2xl font-bold tracking-tight">Reviews</h2>
            {v.ratingCount > 0 && (
              <span className="flex items-baseline gap-1.5 text-lg font-semibold">
                <span>{v.ratingAvg.toFixed(2)}</span>
                <span className="text-[#635BFF]">★</span>
                <span className="text-sm font-normal text-muted-foreground">· {v.ratingCount} {v.ratingCount === 1 ? 'trip' : 'trips'}</span>
              </span>
            )}
          </div>
          {ratingBreakdown.data && ratingBreakdown.data.total > 0 && (
            <div className="mb-6 max-w-md space-y-1.5">
              {([5, 4, 3, 2, 1] as const).map((star) => {
                const n = ratingBreakdown.data!.counts[String(star) as '1' | '2' | '3' | '4' | '5'] ?? 0;
                const pct = Math.round((n / ratingBreakdown.data!.total) * 100);
                return (
                  <div key={star} className="flex items-center gap-3 text-sm">
                    <span className="w-10 shrink-0 text-muted-foreground">{star} ★</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-[#635BFF]" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="w-8 shrink-0 text-end tabular-nums text-muted-foreground">{n}</span>
                  </div>
                );
              })}
            </div>
          )}
          {reviews.isLoading ? (
            <Skeleton className="h-20 w-full" />
          ) : reviews.data && reviews.data.length > 0 ? (
            <div className="space-y-3">
              {reviews.data.slice(0, 5).map((r) => (
                <Card key={r._id}>
                  <CardContent className="p-6 sm:p-8">
                    <Rating value={r.rating} />
                    <p className="mt-2 text-sm">{r.comment}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No reviews yet — be the first to book.</p>
          )}
        </div>
      </div>

      {/*
        Booking widget - one panel, two presentations.

        Desktop: a sticky card in the second column, so the price and the
        book button stay on screen while the guest reads down the page.

        Mobile: a bottom sheet the guest opens from the price bar. It used to
        render inline below the reviews, which meant choosing dates and seeing
        the total were at opposite ends of a very long page - the guest had to
        scroll up and down to book.

        Deliberately NOT two copies of the markup: the dates, protection and
        promo code are component state, and a duplicated tree is how the two
        surfaces silently drift apart.
      */}
      {!bookings.open ? (
        <div role="status" className="h-fit rounded-lg border border-border bg-card p-5 lg:sticky lg:top-24 sm:p-6">
          <p className="flex items-center gap-2 font-semibold"><CalendarX2 className="h-5 w-5 text-muted-foreground" aria-hidden />Bookings are paused</p>
          <p className="mt-2 text-sm text-muted-foreground">{bookings.message}</p>
        </div>
      ) : (
      <div className="relative">
        {/* Scrim - mobile only; on desktop the panel is always visible. */}
        {sheetOpen && (
          <div
            className="fixed inset-0 z-[60] animate-fade-in bg-black/50 lg:hidden"
            onClick={() => setSheetOpen(false)}
            aria-hidden
          />
        )}
        <div
          role={sheetOpen ? 'dialog' : undefined}
          aria-modal={sheetOpen ? true : undefined}
          aria-label="Booking options"
          className={cn(
            'border border-border bg-card',
            // Mobile: a bottom sheet when open, absent when closed.
            sheetOpen
              ? 'fixed inset-x-0 bottom-0 z-[70] max-h-[88vh] animate-sheet-up overflow-y-auto rounded-t-lg px-5 pb-safe pt-2'
              : 'hidden',
            // Desktop: always a sticky card, whatever the sheet is doing.
            'lg:sticky lg:inset-x-auto lg:bottom-auto lg:top-24 lg:z-auto lg:block lg:max-h-none',
            'lg:animate-none lg:overflow-visible lg:rounded-lg lg:p-6',
          )}
        >
          {/* The grab handle. Pulling or tapping it puts the sheet away. */}
          <div className="sticky top-0 z-10 -mx-5 mb-3 bg-card px-5 pb-2 pt-1 lg:hidden">
            <button
              type="button"
              onClick={() => setSheetOpen(false)}
              aria-label="Close booking options"
              className="mx-auto block h-1.5 w-11 rounded-full bg-muted-foreground/30 transition-colors hover:bg-muted-foreground/50"
            />
          </div>
          {v.bookable !== false && v.wheelbaseBooking?.rentalId ? <MarketCompare v={v} variant="card" className="-mt-1 mb-4 text-sm" /> : null}
          {v.bookable === false ? null : v.wheelbaseBooking?.rentalId ? (
            <WheelbaseBookPanel bare vehicleId={v._id} advanceNoticeHours={v.listing?.advanceNoticeHours ?? 0} dates={trip} onDatesChange={setTrip} />
          ) : (
            <OwnBookPanel v={v} dates={trip} onDatesChange={setTrip} />
          )}
          {v.bookable === false && (
            <div role="status" className="space-y-2">
              <p className="flex items-center gap-2 font-semibold"><CalendarX2 className="h-5 w-5 text-muted-foreground" aria-hidden />Not bookable right now</p>
              <p className="text-sm text-muted-foreground">This car can’t take new trips at the moment. Pick another car, or check back soon.</p>
            </div>
          )}
        </div>
      </div>
      )}
    </div>

      {/*
        Mobile price bar - the only way into the booking sheet.

        It sits outside the two-column grid on purpose: it used to be nested
        inside the booking panel, so hiding that panel on mobile took the bar
        with it. Hidden from `lg` up, where the sticky panel does this job.
      */}
      <div className="fixed inset-x-0 bottom-0 z-50 flex items-center justify-between gap-3 border-t border-border bg-card p-4 pb-safe shadow-[0_-8px_30px_rgb(0,0,0,0.08)] lg:hidden">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1.5">
            <DailyPrice market={v.marketDaily} sale={!v.wheelbaseBooking && holidaySaleOn(v._id)} amount={v.pricing.dailyPrice} currency={v.pricing.currency} className="text-xl font-bold" />
            <span className="text-[15px] font-medium text-muted-foreground">/ day</span>
          </div>
          <MarketCompare v={v} variant="card" className="mt-0.5" />
          <p className="mt-0.5 text-[13px] font-medium text-muted-foreground">{v.wheelbaseBooking ? "Taxes and protection at checkout" : "Taxes and fees at checkout"}</p>
        </div>
        {/* Always opens the sheet - never books straight from here. The guest
            has to see what they are agreeing to and what it costs. */}
        {!bookings.open ? (
          <p className="max-w-[55%] text-end text-[13px] font-medium text-muted-foreground">Bookings are paused</p>
        ) : (
        <Button
          size="lg"
          className="shrink-0 rounded-xl px-7 py-6 text-[17px] font-bold transition-transform active:scale-95"
          onClick={() => setSheetOpen(true)}
        >
          Check dates &amp; book
        </Button>
        )}
      </div>

      {/* Similar cars - full-width strip under the two-column layout */}
      <SimilarCars vehicleId={id} start={trip.start ? `${trip.start}T10:00` : undefined} end={trip.end ? `${trip.end}T10:00` : undefined} days={days} />
  </div>
  );
}

function PeaceItem({ icon, title, detail }: { icon: React.ReactNode; title: string; detail: string }) {
  return (
    <div className="flex gap-4">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div>
        <p className="text-[17px] font-medium">{title}</p>
        <p className="mt-1 text-[15px] leading-relaxed text-muted-foreground">{detail}</p>
      </div>
    </div>
  );
}

function Spec({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-muted/50 px-4 py-2.5 text-[15px] font-medium text-foreground">
      <span className="text-foreground shrink-0">{icon}</span>
      {label}
    </div>
  );
}

