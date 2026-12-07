'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ShieldCheck } from 'lucide-react';
import { accountApi } from '@/features/account/api';
import { EMPTY_SETUP, onboardingInput, serverErrors, setupChecklist, setupErrors, type SetupErrors, type SetupForm } from '@/features/account/setup-form';
import { usePlatformConfig } from '@/features/platform/config';
import { useAuthStore } from '@/features/auth/store';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { PhoneInput } from '@/components/ui/phone-input';
import { Button } from '@/components/ui/button';
import { AvatarUpload } from '@/components/ui/avatar-upload';
import { useToast } from '@/components/ui/toast';
import { ApiError } from '@/lib/api/types';
import { US_STATE_NAMES, usStateCode } from '@/lib/data/us-states';
import { COUNTRIES } from '@/lib/data/countries';

const FIELD_ID: Record<string, keyof SetupForm> = {
  firstName: 'firstName', lastName: 'lastName', dob: 'dateOfBirth', phone: 'phone', line1: 'line1', city: 'city',
  state: 'state', zip: 'zip', country: 'country', ecName: 'ecName', ecPhone: 'ecPhone',
};

export default function AccountSetupPage() {
  const router = useRouter();
  const notify = useToast();
  const qc = useQueryClient();
  const status = useAuthStore((s) => s.status);
  const cfg = usePlatformConfig();
  const minAge = cfg.data?.legal?.minAgeYears ?? 21;

  const [form, setForm] = useState<SetupForm>(EMPTY_SETUP);
  const [avatar, setAvatar] = useState<{ url: string; key: string } | null>(null);
  const [touched, setTouched] = useState<Partial<Record<keyof SetupForm, boolean>>>({});
  const [attempted, setAttempted] = useState(false);
  const [fromServer, setFromServer] = useState<SetupErrors>({});

  const update = (k: keyof SetupForm, v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    setFromServer((s) => (s[k] ? { ...s, [k]: undefined } : s));
  };
  const text = (k: keyof SetupForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => update(k, e.target.value);
  const touch = (k: keyof SetupForm) => setTouched((t) => (t[k] ? t : { ...t, [k]: true }));

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login?next=/account/setup');
  }, [status, router]);

  // Prefill what sign-up already gave us, so returning guests don't retype it.
  const me = useQuery({ queryKey: ['me-prefill'], queryFn: () => accountApi.me(), enabled: status === 'authenticated' });
  useEffect(() => {
    if (!me.data) return;
    setForm((f) => ({
      ...f,
      firstName: f.firstName || me.data.firstName || '',
      lastName: f.lastName || me.data.lastName || '',
      phone: f.phone || me.data.phone || '',
      dateOfBirth: f.dateOfBirth || me.data.dateOfBirth || '',
    }));
    if (me.data.avatarUrl && !avatar) setAvatar({ url: me.data.avatarUrl, key: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.data]);

  const errors = useMemo(() => setupErrors(form, minAge), [form, minAge]);
  const checklist = setupChecklist(errors);
  const done = checklist.filter((c) => c.ok).length;
  const shown = (k: keyof SetupForm) => fromServer[k] ?? (touched[k] || attempted ? errors[k] : undefined);
  const us = /^us$/i.test(form.country);
  const latestDob = useMemo(() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() - minAge);
    return d.toISOString().slice(0, 10);
  }, [minAge]);

  const submit = useMutation({
    meta: { silentError: true },
    mutationFn: () => accountApi.completeOnboarding(onboardingInput(form, avatar?.url)),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['profile-status'] });
      notify({ tone: 'success', title: 'You’re all set', description: 'Your account is ready to book.' });
      const next = new URLSearchParams(window.location.search).get('next');
      router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : '/');
    },
    onError: (err) => {
      const onFields = serverErrors(err);
      setFromServer(onFields);
      const first = checklist.find((c) => onFields[c.key]);
      if (first) document.getElementById(first.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      else notify({ tone: 'error', title: 'We couldn’t save your details', description: err instanceof ApiError && err.status < 500 ? err.message : 'Please try again in a moment.' });
    },
  });

  const trySubmit = () => {
    setAttempted(true);
    const first = checklist.find((c) => !c.ok);
    if (!first) return submit.mutate();
    const el = document.getElementById(first.id);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el?.focus({ preventScroll: true });
  };

  return (
    <div className="mx-auto max-w-4xl px-4 pb-16 pt-8 sm:px-6 sm:pt-12">
      <header className="flex flex-col gap-4 border-b border-border pb-8">
        <span className="inline-flex w-fit items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Account setup
        </span>
        <div className="flex flex-col gap-2">
          <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">Finish setting up your account</h1>
          <p className="max-w-2xl text-base text-muted-foreground">
            Rental companies and their insurers need these details before your first trip. It takes about two minutes,
            and you only do it once. You need to be at least {minAge} to rent.
          </p>
        </div>
        <div className="flex max-w-md flex-col gap-2" aria-live="polite">
          <div className="flex items-center justify-between text-label font-semibold">
            <span>{done === checklist.length ? 'Everything’s filled in' : `${done} of ${checklist.length} done`}</span>
            <span className="tabular-nums text-muted-foreground">{Math.round((done / checklist.length) * 100)}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${(done / checklist.length) * 100}%` }} />
          </div>
        </div>
      </header>

      <form
        noValidate
        onSubmit={(e) => { e.preventDefault(); trySubmit(); }}
        onBlurCapture={(e) => { const k = FIELD_ID[(e.target as HTMLElement).id]; if (k) touch(k); }}
        className="divide-y divide-border"
      >
        <Section title="About you" description="Use your name exactly as it appears on your driver’s license, so the check at pickup goes smoothly.">
          <AvatarUpload
            url={avatar?.url}
            name={form.firstName}
            onChange={setAvatar}
            optional
            hint="Optional. A clear photo of your face helps the host recognize you at pickup."
          />
          <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
            <Field label="First name" htmlFor="firstName" required error={shown('firstName')}>
              <Input id="firstName" value={form.firstName} onChange={text('firstName')} autoComplete="given-name" aria-invalid={!!shown('firstName')} />
            </Field>
            <Field label="Last name" htmlFor="lastName" required error={shown('lastName')}>
              <Input id="lastName" value={form.lastName} onChange={text('lastName')} autoComplete="family-name" aria-invalid={!!shown('lastName')} />
            </Field>
            <Field label="Date of birth" htmlFor="dob" required error={shown('dateOfBirth')}>
              <Input id="dob" type="date" value={form.dateOfBirth} max={latestDob} min="1900-01-01" onChange={text('dateOfBirth')} autoComplete="bday" aria-invalid={!!shown('dateOfBirth')} />
            </Field>
            <Field label="Mobile number" htmlFor="phone" required error={shown('phone')} hint="We text you about pickup and trip changes.">
              <PhoneInput id="phone" value={form.phone} onChange={(v) => update('phone', v)} onBlur={() => touch('phone')} invalid={!!shown('phone')} />
            </Field>
          </div>
        </Section>

        <Section title="Home address" description="The address on your driver’s license or where you live now.">
          <Field label="Street address" htmlFor="line1" required error={shown('line1')}>
            <Input id="line1" value={form.line1} onChange={text('line1')} autoComplete="address-line1" placeholder="1200 Main St" aria-invalid={!!shown('line1')} />
          </Field>
          <Field label="Apartment, suite or unit" htmlFor="line2" hint="Optional">
            <Input id="line2" value={form.line2} onChange={text('line2')} autoComplete="address-line2" placeholder="Apt 4B" />
          </Field>
          <div className="grid gap-x-4 gap-y-5 sm:grid-cols-6">
            <Field label="City" htmlFor="city" required error={shown('city')} className="sm:col-span-3 lg:col-span-2">
              <Input id="city" value={form.city} onChange={text('city')} autoComplete="address-level2" aria-invalid={!!shown('city')} />
            </Field>
            <Field label={us ? 'State' : 'State or province'} htmlFor="state" required error={shown('state')} className="sm:col-span-3 lg:col-span-2">
              {us ? (
                <Select id="state" value={usStateCode(form.state) ?? ''} onChange={text('state')} autoComplete="address-level1" aria-invalid={!!shown('state')}>
                  <option value="" disabled>Select</option>
                  {Object.entries(US_STATE_NAMES).map(([c, name]) => <option key={c} value={c}>{name}</option>)}
                </Select>
              ) : (
                <Input id="state" value={form.state} onChange={text('state')} autoComplete="address-level1" aria-invalid={!!shown('state')} />
              )}
            </Field>
            <Field label={us ? 'ZIP code' : 'Postal code'} htmlFor="zip" required error={shown('zip')} className="sm:col-span-3 lg:col-span-2">
              <Input id="zip" value={form.zip} onChange={text('zip')} autoComplete="postal-code" inputMode={us ? 'numeric' : 'text'} maxLength={us ? 10 : 20} placeholder={us ? '75201' : undefined} aria-invalid={!!shown('zip')} />
            </Field>
            <Field label="Country" htmlFor="country" required error={shown('country')} className="sm:col-span-3 lg:col-span-6">
              <Select id="country" value={form.country} onChange={(e) => { update('country', e.target.value); update('state', ''); }} autoComplete="country" aria-invalid={!!shown('country')}>
                {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </Select>
            </Field>
          </div>
        </Section>

        <Section title="Emergency contact" description="Someone we can reach if something happens during your trip. We only call them in an emergency.">
          <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
            <Field label="Full name" htmlFor="ecName" required error={shown('ecName')}>
              <Input id="ecName" value={form.ecName} onChange={text('ecName')} autoComplete="off" aria-invalid={!!shown('ecName')} />
            </Field>
            <Field label="Relationship" htmlFor="ecRelation" hint="Optional">
              <Input id="ecRelation" value={form.ecRelation} onChange={text('ecRelation')} placeholder="Parent, spouse, friend" />
            </Field>
            <Field label="Phone number" htmlFor="ecPhone" required error={shown('ecPhone')} className="sm:col-span-2 lg:col-span-1">
              <PhoneInput id="ecPhone" value={form.ecPhone} onChange={(v) => update('ecPhone', v)} onBlur={() => touch('ecPhone')} invalid={!!shown('ecPhone')} />
            </Field>
          </div>
        </Section>

        <div className="py-8">
          <div className="flex items-center justify-between gap-4">
            <p className="hidden text-label text-muted-foreground sm:block">
              {done === checklist.length ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-success"><Check className="h-4 w-4" aria-hidden /> Ready to save</span>
              ) : (
                `${checklist.length - done} left to fill in`
              )}
            </p>
            <Button type="submit" size="lg" className="w-full sm:w-auto sm:min-w-48" loading={submit.isPending}>
              Save and continue
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <section className="grid gap-6 py-8 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] lg:gap-12">
      <div className="flex flex-col gap-1.5">
        <h2 className="text-base font-bold">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
    </section>
  );
}
