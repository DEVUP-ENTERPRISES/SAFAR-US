// Generated from frontend/src/features/account/setup-form.ts by mobile/tools/sync-web.js. Edit the web file, then run `npm run sync:api`.
import type { OnboardingInput } from './api';
import { ApiError } from '../../lib/api/types';
import { usStateCode } from '../../lib/data/us-states';

/** Account setup: what a rental (and its insurer) requires before the first booking. */
export type SetupForm = {
  firstName: string; lastName: string; dateOfBirth: string; phone: string;
  line1: string; line2: string; city: string; state: string; zip: string; country: string;
  ecName: string; ecPhone: string; ecRelation: string;
};

export type SetupErrors = Partial<Record<keyof SetupForm, string>>;

export const EMPTY_SETUP: SetupForm = {
  firstName: '', lastName: '', dateOfBirth: '', phone: '',
  line1: '', line2: '', city: '', state: '', zip: '', country: 'US',
  ecName: '', ecPhone: '', ecRelation: '',
};

const isUS = (country: string) => /^(us|usa|united states( of america)?)$/i.test(country.trim());

// Same calendar rule as the server's ageInYears, so the page and the server never disagree on a birthday.
export function ageInYears(dob: string, now = new Date()): number | null {
  const d = new Date(dob);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(d.getTime())) return null;
  let age = now.getUTCFullYear() - d.getUTCFullYear();
  const m = now.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < d.getUTCDate())) age -= 1;
  return age;
}

function phoneError(e164: string, label: string): string | undefined {
  const digits = e164.replace(/\D/g, '');
  if (!digits) return `Enter ${label}.`;
  if (e164.startsWith('+1') ? digits.length !== 11 : digits.length < 8 || digits.length > 15) return `Enter the full number, like (214) 555-0123.`;
  return undefined;
}

/** What is wrong with each field, checked the way the server checks it; a field that is fine has no entry. */
export function setupErrors(form: SetupForm, minAge: number, now = new Date()): SetupErrors {
  const e: SetupErrors = {};
  if (!form.firstName.trim()) e.firstName = 'Enter your first name as it appears on your driver’s license.';
  else if (form.firstName.trim().length > 60) e.firstName = 'Use 60 characters or fewer.';
  if (!form.lastName.trim()) e.lastName = 'Enter your last name as it appears on your driver’s license.';
  else if (form.lastName.trim().length > 60) e.lastName = 'Use 60 characters or fewer.';

  const age = form.dateOfBirth ? ageInYears(form.dateOfBirth, now) : null;
  if (!form.dateOfBirth) e.dateOfBirth = 'Enter your date of birth.';
  else if (age === null || age > 120) e.dateOfBirth = 'Enter a real date, like 05/14/1990.';
  else if (age < 0) e.dateOfBirth = 'Your date of birth can’t be in the future.';
  else if (age < minAge) e.dateOfBirth = `You need to be at least ${minAge} to rent a car on CatoDrive.`;

  const phone = phoneError(form.phone, 'your phone number');
  if (phone) e.phone = phone;

  if (form.line1.trim().length < 2) e.line1 = 'Enter your street address.';
  if (!form.city.trim()) e.city = 'Enter your city.';
  if (form.country.trim().length < 2) e.country = 'Enter your country.';
  if (isUS(form.country)) {
    if (!usStateCode(form.state)) e.state = 'Choose your state.';
    if (!/^\d{5}(-\d{4})?$/.test(form.zip.trim())) e.zip = 'Enter a 5-digit ZIP code, like 75201.';
  } else {
    if (!form.state.trim()) e.state = 'Enter your state or province.';
    if (form.zip.trim().length < 2) e.zip = 'Enter your postal code.';
  }

  if (!form.ecName.trim()) e.ecName = 'Enter the name of someone we can call in an emergency.';
  const ec = phoneError(form.ecPhone, 'their phone number');
  if (ec) e.ecPhone = ec;
  else if (form.ecPhone && form.ecPhone === form.phone) e.ecPhone = 'Use someone else’s number, not your own.';
  return e;
}

/** Every required item, in screen order; `id` is the field to bring into view when it needs fixing. */
export function setupChecklist(errors: SetupErrors): { key: keyof SetupForm; label: string; id: string; ok: boolean }[] {
  const items: [keyof SetupForm, string, string][] = [
    ['firstName', 'Legal first name', 'firstName'],
    ['lastName', 'Legal last name', 'lastName'],
    ['dateOfBirth', 'Date of birth', 'dob'],
    ['phone', 'Phone number', 'phone'],
    ['line1', 'Street address', 'line1'],
    ['city', 'City', 'city'],
    ['state', 'State', 'state'],
    ['zip', 'ZIP code', 'zip'],
    ['country', 'Country', 'country'],
    ['ecName', 'Emergency contact name', 'ecName'],
    ['ecPhone', 'Emergency contact phone', 'ecPhone'],
  ];
  return items.map(([key, label, id]) => ({ key, label, id, ok: !errors[key] }));
}

const SERVER_FIELD: Record<string, keyof SetupForm> = {
  firstName: 'firstName', lastName: 'lastName', dateOfBirth: 'dateOfBirth', phone: 'phone',
  'address.line1': 'line1', 'address.city': 'city', 'address.state': 'state', 'address.zip': 'zip', 'address.country': 'country',
  'emergencyContact.name': 'ecName', 'emergencyContact.phone': 'ecPhone',
};
const SERVER_CODE: Record<string, keyof SetupForm> = { UNDERAGE: 'dateOfBirth', INVALID_DOB: 'dateOfBirth', DOB_LOCKED: 'dateOfBirth', PHONE_TAKEN: 'phone' };

/** Puts a refusal from the server on the field it is about, so the guest sees it where they would fix it. */
export function serverErrors(err: unknown): SetupErrors {
  if (!(err instanceof ApiError)) return {};
  const out: SetupErrors = {};
  if (SERVER_CODE[err.code]) out[SERVER_CODE[err.code]] = err.message;
  for (const d of err.details ?? []) {
    const key = d.field ? SERVER_FIELD[d.field] : undefined;
    if (key && !out[key]) out[key] = 'Check this one and try again.';
  }
  return out;
}

/** The onboarding request for a completed form. */
export function onboardingInput(form: SetupForm, avatarUrl?: string): OnboardingInput {
  const state = isUS(form.country) ? usStateCode(form.state) ?? form.state.trim() : form.state.trim();
  return {
    firstName: form.firstName.trim(),
    lastName: form.lastName.trim(),
    dateOfBirth: form.dateOfBirth,
    phone: form.phone.trim(),
    avatarUrl,
    address: {
      line1: form.line1.trim(), line2: form.line2.trim() || undefined, city: form.city.trim(), state,
      zip: form.zip.trim(), country: form.country.trim(),
    },
    emergencyContact: { name: form.ecName.trim(), phone: form.ecPhone.trim(), relation: form.ecRelation.trim() || undefined },
  };
}
