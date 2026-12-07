'use client';

import type { ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

interface FieldProps {
  label: string;
  htmlFor?: string;
  error?: string;
  hint?: string;
  /** Marks the field with a red asterisk. */
  required?: boolean;
  /** Highlights the field as one the person still has to fill in. */
  invalid?: boolean;
  children: ReactNode;
  className?: string;
}

const INVALID = '[&_:is(input,select,textarea)]:border-destructive [&_:is(input,select,textarea)]:focus-visible:ring-destructive/15';

/** Accessible form field: label, control, then a hint or the error that replaces it. */
export function Field({ label, htmlFor, error, hint, required, invalid, children, className }: FieldProps) {
  const bad = invalid || !!error;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', bad && INVALID, className)}>
      <label htmlFor={htmlFor} className="text-label font-semibold text-foreground">
        {label}
        {required && <span className="ms-0.5 text-destructive" aria-hidden>*</span>}
      </label>
      {children}
      {error ? (
        <p role="alert" className="flex items-start gap-1.5 text-label text-destructive">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      ) : hint ? (
        <p className="text-label text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}
