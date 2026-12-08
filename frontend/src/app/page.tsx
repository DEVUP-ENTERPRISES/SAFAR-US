'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  ShieldCheck, Zap, ArrowRight, CarFront, KeyRound, Route, BadgeCheck,
  Search, UserCheck, Lock, CreditCard, Ban, ClipboardList,
  MapPin, Plane, Star, Sparkles, CalendarCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Reveal } from '@/components/ui/reveal';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { VehicleCard } from '@/features/vehicles/components/vehicle-card';
import { SearchBarFields } from '@/features/search/search-bar-fields';
import { useTrending, useFacets } from '@/features/vehicles/hooks';
import { DisclosureNote } from '@/features/legal/disclosure-note';
import type { Vehicle } from '@/features/vehicles/types';

// ─── Static data ──────────────────────────────────────────────────────────────

const STEPS = [
  {
    icon: CarFront,
    image: '/catodrive/catodrive-find-the-one.webp',
    title: 'Find the one',
    body: 'Browse our managed fleet by price, type or delivery. Every car is run by our own team.',
  },
  {
    icon: KeyRound,
    image: '/catodrive/catodrive-book-in-seconds.webp',
    title: 'Book in minutes',
    body: 'Pick your protection, check out securely and get your confirmation right away.',
  },
  {
    icon: Route,
    image: '/catodrive/catodrive-hit-the-road.webp',
    title: 'Hit the road',
    body: 'Pick it up, or have our team bring it to your door, hotel or terminal. Keys in hand, on time.',
  },
];

const MARQUEE = [
  { icon: Plane, label: 'Delivered at DFW and Love Field' },
  { icon: CarFront, label: 'The exact car you picked' },
  { icon: Zap, label: 'Instant confirmation' },
  { icon: UserCheck, label: 'License checked before pickup' },
  { icon: ShieldCheck, label: 'Protection plans at checkout' },
  { icon: Sparkles, label: 'Cleaned and checked before every trip' },
  { icon: MapPin, label: 'Pickup or delivery, your choice' },
] as const;

const RESERVATION_FLOW = [
  { icon: Search,        label: 'Choose',    body: 'The exact vehicle, with real photos and real details. Not a class or a placeholder.' },
  { icon: CreditCard,    label: 'Check out', body: 'Choose your protection and pay on our secure checkout. Every price is shown before you pay.' },
  { icon: UserCheck,     label: 'Verify',    body: 'Your driver’s license and a selfie are checked online. No office visit, no line.' },
  { icon: CalendarCheck, label: 'Confirmed', body: 'The car is held for your dates the moment you book. Nobody else can take it.' },
  { icon: KeyRound,      label: 'Drive',     body: 'Meet us at pickup or get it delivered. Everything is on one reservation.' },
] as const;

const RESERVATION_TRUST = [
  { icon: CarFront,      label: 'Exact vehicle, not a class' },
  { icon: Ban,           label: 'No double bookings' },
  { icon: UserCheck,     label: 'Verified before pickup' },
  { icon: ShieldCheck,   label: 'Protection at checkout' },
  { icon: ClipboardList, label: 'One reservation, start to finish' },
] as const;

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function HomePage() {
  const facets = useFacets();
  const cities = facets.data?.cities ?? [];
  const stats = facets.data?.stats;
  const [picked, setCity] = useState('');
  const active = cities.find((c) => c.city === picked) ?? cities[0];
  const city = active?.city ?? '';
  const trending = useTrending(active?.lng, active?.lat);
  const carsLive = stats?.vehicles ?? 0;

  return (
    <div className="-mt-24">

      {/* ── Hero ──────────────────────────────────────────────────────────── */}
      {/* Brand canvas rather than a photo: every image we have has words in it, which fought the headline. The cars on the right are the live fleet. */}
      <section className="full-bleed px-3 pt-[5.5rem] sm:px-5">
        <div className="relative isolate mx-auto max-w-7xl overflow-hidden rounded-lg hero-mesh grain ring-1 ring-white/10">
          <div aria-hidden className="hero-sweep pointer-events-none absolute inset-0 -z-10" />
          <div aria-hidden className="pointer-events-none absolute -left-24 -top-24 -z-10 h-96 w-96 rounded-full bg-primary/25 blur-3xl" />

          <div className="grid gap-10 px-5 pb-6 pt-12 sm:px-10 sm:pb-10 sm:pt-16 lg:grid-cols-[1.15fr_1fr] lg:gap-6 lg:px-14 lg:pb-12 lg:pt-20">
            <div className="min-w-0">
              <Reveal>
                <span className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3.5 py-1.5 text-xs font-semibold uppercase tracking-[0.18em] text-white backdrop-blur-md">
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75 motion-reduce:animate-none" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
                  </span>
                  <span className="sm:hidden">DFW · Airport delivery</span>
                  <span className="hidden sm:inline">Dallas–Fort Worth · Airport delivery</span>
                </span>
              </Reveal>
              <Reveal delay={80}>
                <h1 className="display mt-6 text-[2.7rem] leading-[0.95] text-white sm:text-[4.2rem] lg:text-[4.1rem] xl:text-[4.7rem]">
                  Skip the counter.
                  <br />
                  <span className="text-white/55">The car comes to you.</span>
                </h1>
              </Reveal>
              <Reveal delay={140}>
                <p className="mt-6 max-w-xl text-base leading-relaxed text-white/75 sm:text-lg">
                  Premium cars, managed by our own team, delivered to your door, hotel or terminal. Book online in minutes.
                </p>
              </Reveal>
              <Reveal delay={200}>
                <ul className="mt-7 flex flex-wrap gap-2 text-sm text-white/85">
                  {carsLive > 0 && (
                    <li className="hero-chip inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 backdrop-blur-md">
                      <CarFront className="h-4 w-4 text-primary" /> <span className="numeric font-semibold text-white">{carsLive}</span> cars ready to book
                    </li>
                  )}
                  {stats && stats.ratingCount > 0 && stats.ratingAvg != null && (
                    <li className="hero-chip inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 backdrop-blur-md">
                      <Star className="h-4 w-4 fill-current text-primary" /> <span className="numeric font-semibold text-white">{stats.ratingAvg.toFixed(2)}</span> from <span className="numeric">{stats.ratingCount.toLocaleString('en-US')}</span> reviews
                    </li>
                  )}
                  <li className="hero-chip inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 backdrop-blur-md">
                    <Zap className="h-4 w-4 text-primary" /> Instant confirmation
                  </li>
                </ul>
              </Reveal>
            </div>

            <Reveal delay={160} className="hidden min-w-0 lg:block">
              <FleetShowcase cars={trending.data ?? []} loading={trending.isLoading || facets.isLoading} />
            </Reveal>

            <Reveal delay={240} className="relative z-10 lg:col-span-2">
              <div className="relative w-full">
                <div aria-hidden className="search-halo-glow pointer-events-none absolute -inset-6 -z-10 hidden rounded-[3rem] blur-3xl sm:block" />
                <div className="search-halo">
                  <SearchBarFields calendarPlacement="overlay" />
                </div>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      {/* ── Trust ticker ─────────────────────────────────────────────────── */}
      <section aria-label="Why guests choose CatoDrive" className="full-bleed marquee marquee-fade mt-6 overflow-hidden border-y border-border bg-card/60 py-4">
        <div className="marquee-track flex w-max gap-10">
          {[0, 1].map((copy) => (
            <ul key={copy} aria-hidden={copy === 1} className="flex shrink-0 gap-10">
              {MARQUEE.map((m) => (
                <li key={m.label} className="flex items-center gap-2.5 whitespace-nowrap text-sm font-semibold text-foreground">
                  <span className="grid h-7 w-7 place-items-center rounded-full bg-primary/10 text-primary">
                    <m.icon className="h-4 w-4" />
                  </span>
                  {m.label}
                </li>
              ))}
            </ul>
          ))}
        </div>
      </section>

      {/* ── Body sections ────────────────────────────────────────────────── */}
      <div className="space-y-24 pb-12 pt-14 sm:space-y-32 sm:pb-16 sm:pt-16">

        {/* ── Available vehicles ─────────────────────────────────────────── */}
        <section className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Ready to book</p>
              <h2 className="display mt-2 text-3xl text-foreground sm:text-4xl">
                {city ? `Available in ${city}` : 'Our vehicles'}
              </h2>
            </div>
            {cities.length > 1 && (
              <div className="hide-scrollbar flex gap-1.5 overflow-x-auto">
                {cities.map((c) => (
                  <button
                    key={c.city}
                    onClick={() => setCity(c.city)}
                    aria-pressed={c.city === city}
                    className={`shrink-0 rounded-full border px-4 py-1.5 text-sm font-medium transition-colors ${
                      c.city === city
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-card hover:border-primary/40'
                    }`}
                  >
                    {c.city}
                  </button>
                ))}
              </div>
            )}
          </div>

          {trending.isLoading ? (
            <div className="-mx-4 flex gap-3 overflow-hidden px-4 sm:mx-0 sm:grid sm:grid-cols-3 sm:gap-5 sm:px-0 xl:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-80 w-[78%] shrink-0 rounded-lg sm:w-auto max-sm:[&:nth-child(n+4)]:hidden" />
              ))}
            </div>
          ) : trending.isError ? (
            <ErrorState message="We couldn’t load the cars just now." retry={() => trending.refetch()} />
          ) : trending.data && trending.data.length > 0 ? (
            <>
              {/* Phones: rows of three that each swipe sideways; tablets three per row, 1280px and up four. */}
              <div className="space-y-4 sm:grid sm:grid-cols-3 sm:gap-5 sm:space-y-0 xl:grid-cols-4">
                {Array.from({ length: Math.ceil(trending.data.length / 3) }, (_, row) => trending.data!.slice(row * 3, row * 3 + 3)).map((three) => (
                  <div key={three[0]._id} className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 hide-scrollbar sm:contents">
                    {three.map((v) => (
                      <VehicleCard key={v._id} vehicle={v} className="w-[78%] shrink-0 snap-start sm:w-auto" />
                    ))}
                  </div>
                ))}
              </div>
              <div>
                <Link
                  href={city ? `/search?city=${encodeURIComponent(city)}` : '/search'}
                  className="group inline-flex items-center gap-1.5 rounded-full border border-border px-5 py-2.5 text-sm font-semibold text-foreground transition-colors hover:border-primary hover:text-primary"
                >
                  View all vehicles <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </div>
            </>
          ) : (
            <div className="rounded-lg border border-dashed border-border py-16 text-center">
              <p className="text-muted-foreground">
                No vehicles available right now.{' '}
                <Link href="/contact" className="font-medium text-primary underline underline-offset-4">
                  Contact us
                </Link>{' '}
                to arrange a booking.
              </p>
            </div>
          )}
        </section>

        {/* ── Why CatoDrive: bento ─────────────────────────────────────────── */}
        <section className="space-y-10">
          <Reveal className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Why CatoDrive</p>
            <h2 className="display mt-2 text-3xl text-foreground sm:text-4xl lg:text-5xl">
              A rental company that works the way you travel.
            </h2>
          </Reveal>

          <div className="grid gap-4 lg:grid-cols-3 lg:grid-rows-2">
            <Reveal className="lg:col-span-2 lg:row-span-2">
              <div className="group relative isolate flex h-full min-h-[420px] flex-col justify-end overflow-hidden rounded-lg bg-ink p-7 sm:p-10 lg:min-h-[520px]">
                <div className="absolute inset-0 -z-10">
                  <Image
                    src="/newsections/business_travels.webp"
                    alt="A CatoDrive car delivered at the airport"
                    fill
                    sizes="(min-width: 1024px) 66vw, 100vw"
                    className="object-cover object-right transition-transform duration-[1400ms] ease-out group-hover:scale-105"
                  />
                  <div aria-hidden className="absolute inset-0 bg-[linear-gradient(90deg,hsl(var(--ink))_0%,hsl(var(--ink))_42%,transparent_78%)]" />
                  <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-ink/90 via-ink/20 to-transparent" />
                </div>
                <span className="grid h-12 w-12 place-items-center rounded-lg bg-white/15 text-white ring-1 ring-white/25 backdrop-blur-md">
                  <Plane className="h-6 w-6" />
                </span>
                <h3 className="display mt-5 max-w-lg text-3xl text-white sm:text-4xl">Delivered at the airport.</h3>
                <p className="mt-3 max-w-lg text-base leading-relaxed text-white/80">
                  We deliver at DFW International and Dallas Love Field where airport rules allow. No shuttle, no satellite lot, no line.
                </p>
              </div>
            </Reveal>

            <Reveal delay={80}>
              <BentoTile icon={ShieldCheck} title="Every car is managed by us">
                Not a marketplace of strangers. Every car is owned by CatoDrive or our Asset Partners, and maintained by our own team.
              </BentoTile>
            </Reveal>
            <Reveal delay={140}>
              <BentoTile icon={BadgeCheck} title="Protection at checkout">
                Choose a protection plan when you book. Coverage and deductible are shown before you pay.
              </BentoTile>
            </Reveal>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Reveal>
              <BentoTile icon={Zap} title="Confirmed in minutes" tone="primary">
                No waiting for someone to say yes. Your car is held for your dates as soon as checkout is done.
              </BentoTile>
            </Reveal>
            <Reveal delay={80}>
              <BentoTile icon={Sparkles} title="Ready before you arrive">
                Every car is cleaned and checked by our team before every trip.
              </BentoTile>
            </Reveal>
          </div>
          <DisclosureNote ids={['airport', 'insurance']} />
        </section>

        {/* ── How it works ───────────────────────────────────────────────── */}
        <section className="space-y-12">
          <Reveal className="max-w-xl">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">How it works</p>
            <h2 className="display mt-2 text-3xl text-foreground sm:text-4xl lg:text-5xl">
              No counter. No line.<br className="hidden sm:block" /> No paperwork.
            </h2>
            <p className="mt-4 text-base leading-relaxed text-muted-foreground sm:text-lg">
              Three steps from search to keys in hand.
            </p>
          </Reveal>
          <ol className="grid gap-10 md:grid-cols-3 md:gap-6 lg:gap-10">
            {STEPS.map((s, i) => (
              <Reveal as="li" key={s.title} delay={i * 100} className="group flex flex-col">
                <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg border border-border/50">
                  <Image
                    src={s.image}
                    alt={s.title}
                    fill
                    sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                    className="object-cover transition-transform duration-[1200ms] ease-out group-hover:scale-105"
                  />
                  <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
                  <span aria-hidden className="display numeric absolute bottom-3 left-5 text-[4.5rem] leading-none text-white/90">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                </div>
                <h3 className="display mt-5 flex items-center gap-2.5 text-xl text-foreground">
                  <s.icon className="h-5 w-5 text-primary" /> {s.title}
                </h3>
                <p className="mt-2.5 text-[15px] leading-relaxed text-muted-foreground">{s.body}</p>
              </Reveal>
            ))}
          </ol>
        </section>

        {/* ── Reservation scroll section ───────────────────────────────── */}
        <ReservationFlowSection />

        {/* ── Asset Partner CTA ──────────────────────────────────────────── */}
        <Reveal as="section" className="relative isolate grain overflow-hidden rounded-lg hero-mesh">
          <div className="grid items-center gap-10 px-8 py-14 sm:px-14 sm:py-16 lg:grid-cols-[1fr_1.05fr] lg:gap-16">
            <div className="max-w-lg">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs font-bold uppercase tracking-widest text-white/80 backdrop-blur-sm">
                Asset Partner Program
              </span>
              <h2 className="display mt-5 text-[2.2rem] leading-[1.05] text-white sm:text-[3rem]">
                Your car can pay
                <br />
                <span className="text-white/55">for itself.</span>
              </h2>
              <p className="mt-5 text-base leading-relaxed text-white/70 sm:text-lg">
                We list it, price it, deliver it and service it. No calendar to manage and no guests to coordinate.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link href="/asset-partners">
                  <Button size="lg" variant="secondary" className="rounded-full px-7">
                    Become an Asset Partner <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
                <Link href="/asset-partners">
                  <Button size="lg" variant="ghost" className="rounded-full px-7 text-white/80 hover:bg-white/10 hover:text-white">
                    See the numbers
                  </Button>
                </Link>
              </div>
            </div>

            <div className="relative order-first lg:order-last">
              <div className="absolute -inset-6 -z-10 rounded-[2.5rem] bg-primary/15 blur-3xl" />
              <Image
                src="/catodrive/catodrive-more-opportunities.webp"
                alt="CatoDrive managed fleet earnings"
                width={1200}
                height={800}
                sizes="(min-width: 1024px) 50vw, 100vw"
                className="h-auto w-full rounded-lg object-cover ring-1 ring-white/15"
              />
            </div>
          </div>
        </Reveal>

        {/* ── Closing CTA ────────────────────────────────────────────────── */}
        <Reveal as="section" className="relative isolate overflow-hidden rounded-lg border border-border bg-card px-6 py-14 text-center sm:px-12 sm:py-20">
          <div aria-hidden className="pointer-events-none absolute left-1/2 top-0 -z-10 h-64 w-[36rem] -translate-x-1/2 rounded-full bg-primary/15 blur-3xl" />
          <h2 className="display mx-auto max-w-2xl text-3xl text-foreground sm:text-5xl">
            Your next car is a few taps away.
          </h2>
          <p className="mx-auto mt-4 max-w-lg text-base text-muted-foreground sm:text-lg">
            Pick the exact car, choose pickup or delivery, and get your confirmation right away.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link
              href="/search"
              className="group inline-flex h-12 items-center gap-2 rounded-full bg-primary px-7 text-sm font-bold text-primary-foreground transition-all hover:brightness-110 active:scale-95"
            >
              Find a car <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
            <Link
              href="/help"
              className="inline-flex h-12 items-center gap-2 rounded-full border border-border px-7 text-sm font-semibold text-foreground transition-colors hover:border-primary hover:text-primary"
            >
              How booking works
            </Link>
          </div>
        </Reveal>

      </div>
    </div>
  );
}

function FleetShowcase({ cars, loading }: { cars: Vehicle[]; loading: boolean }) {
  const shown = cars.filter((v) => v.photos?.length).slice(0, 3);
  if (loading) return <div className="relative h-full min-h-[320px]"><Skeleton className="absolute inset-x-8 inset-y-4 rounded-lg bg-white/10" /></div>;
  if (!shown.length) return null;
  const tilt = ['-rotate-[8deg] -translate-x-20 translate-y-8 scale-90', 'rotate-[8deg] translate-x-20 translate-y-6 scale-90', 'rotate-0'];
  return (
    <div className="relative h-full min-h-[340px]" aria-label="Cars you can book now">
      {[...shown].reverse().map((v, i, all) => {
        const front = i === all.length - 1;
        const cover = v.photos!.find((p) => p.isCover)?.url ?? v.photos![0].url;
        return (
          <Link
            key={v._id}
            href={`/vehicles/${v._id}`}
            tabIndex={front ? 0 : -1}
            aria-hidden={!front}
            className={`group absolute inset-x-12 top-2 overflow-hidden rounded-lg border border-white/15 bg-card shadow-2xl transition-transform duration-700 ease-out hover:-translate-y-2 ${tilt[all.length === 1 ? 2 : i + (3 - all.length)]} ${front ? 'z-20' : 'z-10 brightness-75'}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={cover} alt={`${v.year} ${v.make} ${v.model}`} className="aspect-[16/10] w-full object-cover transition-transform duration-700 group-hover:scale-105" />
            {front && (
              <div className="flex items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-foreground">{v.make} {v.model}</p>
                  <p className="text-xs text-muted-foreground">{v.year}{v.seats ? ` · ${v.seats} seats` : ''}{v.listing.delivery?.airport ? ' · Airport delivery' : ''}</p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-primary">
                  View car <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </span>
              </div>
            )}
          </Link>
        );
      })}
    </div>
  );
}

function BentoTile({ icon: Icon, title, tone, children }: { icon: typeof Zap; title: string; tone?: 'primary'; children: React.ReactNode }) {
  const primary = tone === 'primary';
  return (
    <div className={`group flex h-full flex-col rounded-lg border p-6 transition-all duration-300 hover:-translate-y-1 sm:p-7 ${primary ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:border-primary/40'}`}>
      <span className={`grid h-11 w-11 place-items-center rounded-lg transition-transform duration-500 group-hover:scale-110 ${primary ? 'bg-primary-foreground/15 text-primary-foreground' : 'bg-primary/10 text-primary ring-1 ring-primary/20'}`}>
        <Icon className="h-5 w-5" />
      </span>
      <h3 className={`display mt-5 text-xl ${primary ? 'text-primary-foreground' : 'text-foreground'}`}>{title}</h3>
      <p className={`mt-2 text-sm leading-relaxed ${primary ? 'text-primary-foreground/85' : 'text-muted-foreground'}`}>{children}</p>
    </div>
  );
}

// ─── Reservation scroll section ───────────────────────────────────────────────

function ReservationFlowSection() {
  const sectionRef = useRef<HTMLElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const onScroll = () => {
      const section = sectionRef.current;
      const track = trackRef.current;
      if (!section || !track || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const start = section.offsetTop;
      const travel = Math.max(1, section.offsetHeight - window.innerHeight);
      const rawP = Math.min(1, Math.max(0, (window.scrollY - start) / travel));
      const eased = rawP < 0.5 ? 2 * rawP * rawP : 1 - Math.pow(-2 * rawP + 2, 2) / 2;
      setProgress(eased);
      const maxOffset = Math.max(0, track.scrollWidth - track.parentElement!.clientWidth);
      setOffset(maxOffset * eased);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  return (
    <section
      ref={sectionRef}
      className="relative isolate overflow-clip rounded-lg hero-mesh min-h-[calc(100vh+28rem)] px-6 py-8 sm:px-10 sm:py-10 lg:px-14"
    >
      <div className="sticky top-20 flex min-h-[calc(100vh-6rem)] flex-col justify-center sm:top-24 sm:min-h-[calc(100vh-8rem)]">

        <div className="max-w-2xl">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs font-semibold uppercase tracking-[0.2em] text-white/80 backdrop-blur">
            One reservation, end to end
          </span>
          <h2 className="display mt-5 text-[2.2rem] leading-[1.02] text-white sm:text-[3rem] lg:text-5xl">
            Pick the exact car.
            <br />Get it at the curb.
          </h2>
          <p className="mt-4 max-w-lg text-base leading-relaxed text-white/70 sm:text-lg">
            A real reservation on a real vehicle, held the moment you book it.
            Not a request form that somebody calls you back about.
          </p>
        </div>

        <div className="mt-8 h-1 max-w-md overflow-hidden rounded-full bg-white/10 sm:mt-10" aria-hidden>
          <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${Math.max(8, progress * 100)}%` }} />
        </div>

        <div className="mt-5 overflow-hidden">
          <div
            ref={trackRef}
            className="flex w-max gap-4 py-2 transition-transform duration-300 ease-out motion-reduce:translate-x-0 motion-reduce:transition-none"
            style={{ transform: `translate3d(-${offset}px, 0, 0)` }}
          >
            {RESERVATION_FLOW.map((step, i) => {
              const centerI = progress * (RESERVATION_FLOW.length - 1);
              const diff = Math.abs(centerI - i);
              const isActive = diff < 0.6;
              const scale = isActive ? 1 : Math.max(0.88, 1 - diff * 0.06);
              const opacity = isActive ? 1 : Math.max(0.3, 1 - diff * 0.45);

              return (
                <article
                  key={step.label}
                  className="w-[min(80vw,20rem)] shrink-0 overflow-hidden rounded-lg p-5 backdrop-blur-sm transition-all duration-300 sm:w-[21rem]"
                  style={{
                    transform: `scale(${scale})`,
                    opacity,
                    border: isActive ? '1.5px solid hsl(var(--primary) / 0.65)' : '1px solid rgba(255,255,255,0.08)',
                    background: isActive
                      ? 'linear-gradient(135deg, hsl(var(--primary) / 0.18) 0%, rgba(0,0,0,0.4) 100%)'
                      : 'rgba(0,0,0,0.3)',
                    boxShadow: isActive
                      ? '0 0 0 1px hsl(var(--primary) / 0.15), 0 24px 48px rgba(0,0,0,0.5)'
                      : '0 8px 24px rgba(0,0,0,0.35)',
                  }}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition-all duration-300"
                      style={{
                        background: isActive ? 'hsl(var(--primary) / 0.25)' : 'rgba(255,255,255,0.06)',
                        color: isActive ? 'hsl(var(--primary))' : 'rgba(255,255,255,0.45)',
                        borderColor: isActive ? 'hsl(var(--primary) / 0.4)' : 'rgba(255,255,255,0.08)',
                      }}
                    >
                      <step.icon className="h-5 w-5" />
                    </span>
                    <p
                      className="text-xs font-black uppercase tracking-[0.2em] transition-colors duration-300"
                      style={{ color: isActive ? 'hsl(var(--primary))' : 'rgba(255,255,255,0.45)' }}
                    >
                      <span className="numeric mr-2 text-white/50">{String(i + 1).padStart(2, '0')}</span>
                      {step.label}
                    </p>
                  </div>
                  <p
                    className="mt-3.5 text-sm leading-relaxed transition-colors duration-300"
                    style={{ color: isActive ? 'rgba(255,255,255,0.88)' : 'rgba(255,255,255,0.45)' }}
                  >
                    {step.body}
                  </p>
                </article>
              );
            })}
          </div>
        </div>

        <div className="mt-5 flex items-center gap-2 text-sm text-white/60">
          <Lock className="h-3.5 w-3.5 shrink-0 text-primary" />
          <span>Price, protection and deposit are all shown before you pay.</span>
        </div>

        <div className="mt-6 flex flex-col gap-5 border-t border-white/10 pt-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5 lg:gap-4">
            {RESERVATION_TRUST.map((trust) => (
              <span key={trust.label} className="flex items-center gap-2 text-xs font-medium text-white/70 sm:text-sm">
                <trust.icon className="h-3.5 w-3.5 shrink-0 text-primary" /> {trust.label}
              </span>
            ))}
          </div>
          <Link
            href="/search"
            className="group inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-7 text-sm font-bold text-primary-foreground transition-all hover:brightness-110 active:scale-95"
          >
            Book now <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>

      </div>
    </section>
  );
}
