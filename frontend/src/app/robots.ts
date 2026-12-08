import type { MetadataRoute } from 'next';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://www.catodrive.com';
const PRIVATE = ['/account', '/bookings', '/trips', '/wallet', '/messages', '/handoff', '/verify', '/claims', '/wishlist', '/saved-searches', '/rewards', '/referral', '/drivers', '/support', '/delete-account'];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: PRIVATE }],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
