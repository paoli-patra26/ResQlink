import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function Card({ className, interactive, ...rest }: HTMLAttributes<HTMLDivElement> & { interactive?: boolean }) {
  return (
    <div
      className={cn(
        'rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-soft)]',
        interactive && 'transition-[transform,box-shadow] duration-200 ease-[var(--ease-out-soft)] hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]',
        className,
      )}
      {...rest}
    />
  );
}

export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn('label-caps flex items-center gap-2 text-ink-muted', className)}>
      <span className="inline-block size-2 rotate-45 bg-apricot ring-1 ring-ink" aria-hidden />
      {children}
    </p>
  );
}

export function PageHeader({
  label,
  title,
  lead,
  actions,
  className,
}: {
  label?: ReactNode;
  title: ReactNode;
  lead?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn('flex flex-col gap-4 pt-8 pb-6 md:flex-row md:items-end md:justify-between md:pt-12', className)}>
      <div className="max-w-2xl">
        {label && <SectionLabel className="mb-3">{label}</SectionLabel>}
        <h1 className="text-4xl font-semibold md:text-5xl">{title}</h1>
        {lead && <p className="mt-3 text-lg text-ink-muted">{lead}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
