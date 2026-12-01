import { forwardRef, useEffect, useRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { AlertCircle } from 'lucide-react';
import { cn } from '@/lib/cn';

const control =
  'w-full rounded-[var(--radius-input)] border-2 border-ink/70 bg-surface px-3.5 text-[16px] text-ink placeholder:text-ink-muted/70 transition-colors hover:border-ink focus:border-ink focus:outline-none focus-visible:outline-3 focus-visible:outline-offset-2 aria-[invalid=true]:border-danger-ink';

export function Field({
  label,
  hint,
  error,
  htmlFor,
  optional,
  required,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  htmlFor: string;
  optional?: boolean;
  /** Shows a required marker (the input should also get aria-required). */
  required?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={htmlFor} className="text-sm font-bold">
        {label}
        {optional && <span className="ml-1.5 font-medium text-ink-muted">(optional)</span>}
        {required && (
          <span className="ml-1 text-danger-ink" aria-hidden>
            *
          </span>
        )}
        {required && <span className="sr-only"> (required)</span>}
      </label>
      {hint && (
        <p id={`${htmlFor}-hint`} className="text-sm text-ink-muted">
          {hint}
        </p>
      )}
      {children}
      {error && (
        <p id={`${htmlFor}-error`} className="flex items-center gap-1.5 text-sm font-semibold text-danger-ink">
          <AlertCircle className="size-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cn(control, 'h-12', className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cn(control, 'min-h-28 py-3 leading-relaxed', className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...rest }, ref) {
  return (
    <select ref={ref} className={cn(control, 'h-12 appearance-none bg-[url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2712%27 height=%278%27%3E%3Cpath d=%27M1 1l5 5 5-5%27 fill=%27none%27 stroke=%27%2335333C%27 stroke-width=%272%27/%3E%3C/svg%3E")] bg-[right_14px_center] bg-no-repeat pr-10', className)} {...rest}>
      {children}
    </select>
  );
});

/** Accessible error summary — receives focus after a failed submit and links to each field. */
export function ErrorSummary({ errors, focusKey }: { errors: { id: string; message: string }[]; focusKey: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (errors.length && focusKey) ref.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);
  if (!errors.length) return null;
  return (
    <div ref={ref} tabIndex={-1} role="alert" aria-labelledby="err-title" className="rounded-[var(--radius-input)] border-2 border-danger-ink bg-rose/40 p-4">
      <h2 id="err-title" className="font-sans text-base font-bold text-danger-ink">
        Please fix {errors.length === 1 ? 'this' : 'these'} to continue
      </h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
        {errors.map((e) => (
          <li key={e.id}>
            <a className="font-semibold underline underline-offset-2" href={`#${e.id}`}>
              {e.message}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
