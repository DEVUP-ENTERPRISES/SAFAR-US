'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '@/features/auth/store';
import { ADMIN_ROLES } from '@/features/auth/hooks';
import { accountApi } from './api';

// Reachable before setup is done, so the redirect never traps someone signing out, verifying or reading the terms.
const OPEN_PREFIXES = ['/account/setup', '/login', '/register', '/forgot-password', '/legal', '/privacy', '/terms', '/logout', '/verify-email', '/verify', '/handoff', '/delete-account', '/help', '/contact', '/support'];

const IN_ADMIN_APP = process.env.NEXT_PUBLIC_APP_SURFACE === 'admin';

/** Sends a signed-in guest whose renter details are incomplete to account setup first, then back to where they were going. */
export function ProfileGate() {
  const status = useAuthStore((s) => s.status);
  const user = useAuthStore((s) => s.user);
  const pathname = usePathname();
  const router = useRouter();
  const onOpenPath = OPEN_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'));
  // Staff and the house fleet account never rent, so guest setup does not apply to them.
  const isStaff = !!user?.roles?.some((r) => ADMIN_ROLES.includes(r) || r === 'house_fleet');

  const { data } = useQuery({
    queryKey: ['profile-status'],
    queryFn: () => accountApi.profileStatus(),
    enabled: status === 'authenticated' && !isStaff && !IN_ADMIN_APP,
    staleTime: 60_000,
  });

  const mustSetUp = status === 'authenticated' && !isStaff && !IN_ADMIN_APP && data?.complete === false && !onOpenPath;
  useEffect(() => {
    if (!mustSetUp) return;
    const here = pathname + window.location.search;
    router.replace(here === '/' ? '/account/setup' : `/account/setup?next=${encodeURIComponent(here)}`);
  }, [mustSetUp, pathname, router]);

  return null;
}
