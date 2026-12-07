'use client';

import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { PICKER_ORDER, countryByCode, flagOf, parsePhone, toE164 } from '@/lib/data/countries';

// North American numbers read as (214) 555-0123 while typing; other countries keep what the guest typed.
function display(dial: string, national: string): string {
  if (dial !== '1') return national;
  const d = national.replace(/\D/g, '').slice(0, 10);
  if (d.length < 4) return d;
  if (d.length < 7) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

/** A phone field that always yields E.164 ('+12148140402'), which Twilio requires; '' until a number is typed. */
export function PhoneInput({
  id,
  value,
  onChange,
  onBlur,
  required,
  invalid,
  defaultCountry = 'US',
}: {
  id?: string;
  value: string;
  onChange: (e164: string) => void;
  onBlur?: () => void;
  required?: boolean;
  invalid?: boolean;
  defaultCountry?: string;
}) {
  const [{ code, national }, setState] = useState(() => {
    const p = parsePhone(value, defaultCountry);
    return { code: p.code, national: display(countryByCode(p.code)?.dial ?? '1', p.national) };
  });

  // Late prefill (profile loads after mount): adopt it only when the field is still empty.
  useEffect(() => {
    if (!value || national) return;
    const p = parsePhone(value, defaultCountry);
    setState({ code: p.code, national: display(countryByCode(p.code)?.dial ?? '1', p.national) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const dial = countryByCode(code)?.dial ?? '1';
  const emit = (nextCode: string, typed: string) => {
    const nextDial = countryByCode(nextCode)?.dial ?? '1';
    const shown = display(nextDial, typed);
    setState({ code: nextCode, national: shown });
    onChange(shown.replace(/\D/g, '') ? toE164(nextDial, shown) : '');
  };

  return (
    <div
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onBlur?.();
      }}
      className={cn(
        'flex h-12 w-full items-stretch overflow-hidden rounded-sm border bg-card transition-[border-color,box-shadow] duration-150',
        'focus-within:border-primary focus-within:ring-[3px] focus-within:ring-primary/15',
        invalid ? 'border-destructive focus-within:border-destructive focus-within:ring-destructive/15' : 'border-input hover:border-foreground/30',
      )}
    >
      <div className="relative flex shrink-0 items-center border-e border-input bg-muted/40">
        {/* The native list shows country names; the closed box shows only the flag and code. */}
        <span aria-hidden className="pointer-events-none ps-3 pe-8 text-base font-medium tabular-nums">
          {flagOf(code)} +{dial}
        </span>
        <select
          aria-label="Country calling code"
          className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
          value={code}
          onChange={(e) => emit(e.target.value, national)}
        >
          {PICKER_ORDER.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name} (+{c.dial})
            </option>
          ))}
        </select>
        <ChevronDown aria-hidden className="pointer-events-none absolute end-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      </div>
      <input
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        required={required}
        aria-invalid={invalid || undefined}
        value={national}
        onChange={(e) => emit(code, e.target.value)}
        placeholder={dial === '1' ? '(214) 555-0123' : 'Phone number'}
        className="min-w-0 flex-1 bg-transparent px-4 text-base tabular-nums placeholder:text-muted-foreground/60 focus:outline-none"
      />
    </div>
  );
}
