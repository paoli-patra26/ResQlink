import type { ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

/** Modal dialog on desktop; bottom sheet on mobile. */
export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  side = 'auto',
  className,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  side?: 'auto' | 'center';
  className?: string;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[1000] bg-ink/40 backdrop-blur-[2px] data-[state=open]:animate-[fade-in_200ms]" />
        <Dialog.Content
          className={cn(
            'fixed z-[1001] flex max-h-[92dvh] flex-col overflow-hidden bg-surface shadow-[var(--shadow-sheet)] focus:outline-none',
            side === 'auto'
              ? 'inset-x-0 bottom-0 rounded-t-[var(--radius-sheet)] md:inset-auto md:top-1/2 md:left-1/2 md:w-[min(640px,92vw)] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-[var(--radius-sheet)]'
              : 'top-1/2 left-1/2 w-[min(560px,92vw)] -translate-x-1/2 -translate-y-1/2 rounded-[var(--radius-sheet)]',
            className,
          )}
        >
          <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-ink/20 md:hidden" aria-hidden />
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 pt-4 pb-3 md:px-6">
            <div>
              <Dialog.Title className="font-display text-2xl font-semibold">{title}</Dialog.Title>
              {description ? <Dialog.Description className="mt-1 text-sm text-ink-muted">{description}</Dialog.Description> : <Dialog.Description className="sr-only">Details</Dialog.Description>}
            </div>
            <Dialog.Close className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-ink/6" aria-label="Close">
              <X className="size-5" />
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 md:px-6 md:py-5">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
