import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { config } from '@/lib/config';
import { JsonLd } from '@/components/seo/json-ld';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://www.catodrive.com';
const FUEL: Record<string, string> = { petrol: 'Gasoline', diesel: 'Diesel', electric: 'Electric', hybrid: 'Hybrid' };

interface SeoVehicle {
  _id: string;
  year?: number;
  make?: string;
  model?: string;
  seats?: number;
  transmission?: string;
  fuelType?: string;
  bodyType?: string;
  photos?: { url: string }[];
  location?: { city?: string };
  ratingAvg?: number;
  ratingCount?: number;
}

async function loadVehicle(id: string): Promise<SeoVehicle | null> {
  try {
    const res = await fetch(`${config.apiUrl}/vehicles/${encodeURIComponent(id)}`, {
      headers: { origin: SITE_URL },
      next: { revalidate: 900 },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: SeoVehicle };
    return body.data ?? null;
  } catch {
    return null;
  }
}

const nameOf = (v: SeoVehicle) => [v.year, v.make, v.model].filter(Boolean).join(' ');
const placeOf = (v: SeoVehicle) => (v.location?.city ? `${v.location.city}, Dallas–Fort Worth` : 'Dallas–Fort Worth');

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const v = await loadVehicle(id);
  if (!v) return { title: 'Car rental', alternates: { canonical: `/vehicles/${id}` } };
  const name = nameOf(v);
  const title = `${name} rental in ${placeOf(v)}`;
  const description =
    `Rent this ${name}${v.seats ? ` (${v.seats} seats` : ''}${v.seats && v.transmission ? `, ${v.transmission}` : ''}${v.seats ? ')' : ''} ` +
    `in ${placeOf(v)}. Pickup or delivery to your door, hotel, DFW or Love Field. See live price and availability, book online in minutes.`;
  const image = v.photos?.[0]?.url;
  return {
    title,
    description,
    alternates: { canonical: `/vehicles/${id}` },
    openGraph: { title, description, url: `/vehicles/${id}`, type: 'website', images: image ? [{ url: image, alt: name }] : undefined },
    twitter: { card: image ? 'summary_large_image' : 'summary', title, description, images: image ? [image] : undefined },
  };
}

export default async function VehicleLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await loadVehicle(id);
  return (
    <>
      {v && (
        <JsonLd
          data={{
            '@context': 'https://schema.org',
            '@type': 'Car',
            name: nameOf(v),
            url: `${SITE_URL}/vehicles/${id}`,
            image: (v.photos ?? []).slice(0, 5).map((p) => p.url),
            brand: v.make ? { '@type': 'Brand', name: v.make } : undefined,
            model: v.model,
            vehicleModelDate: v.year ? String(v.year) : undefined,
            seatingCapacity: v.seats,
            vehicleTransmission: v.transmission,
            fuelType: v.fuelType ? FUEL[v.fuelType] ?? v.fuelType : undefined,
            bodyType: v.bodyType,
            ...(v.ratingCount && v.ratingAvg
              ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: v.ratingAvg, reviewCount: v.ratingCount, bestRating: 5 } }
              : {}),
          }}
        />
      )}
      {children}
    </>
  );
}
