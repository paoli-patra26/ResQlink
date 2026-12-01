import { useState } from 'react';
import { cn } from '@/lib/cn';
import { PawPrint } from '@/design/paws';
import type { Photo as PhotoT } from '@/types/domain';

const isRemote = (u: string) => /^https:\/\/images\.unsplash\.com\//.test(u);

function src(url: string, w: number) {
  return isRemote(url) ? `${url}?w=${w}&q=70&auto=format&fit=crop` : url;
}

/** Aspect-locked, lazy photo with a pastel paw fallback (no broken images, no layout shift). */
export function Photo({
  photo,
  className,
  imgClassName,
  sizes = '(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw',
  priority,
  fallbackTone = 'bg-peach',
}: {
  photo?: PhotoT;
  className?: string;
  imgClassName?: string;
  sizes?: string;
  priority?: boolean;
  fallbackTone?: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={cn('relative overflow-hidden bg-peach', className)}>
      {photo && !failed ? (
        <img
          src={src(photo.url, 800)}
          srcSet={isRemote(photo.url) ? [400, 800, 1200].map((w) => `${src(photo.url, w)} ${w}w`).join(', ') : undefined}
          sizes={sizes}
          alt={photo.alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          onError={() => setFailed(true)}
          className={cn('h-full w-full object-cover', imgClassName)}
        />
      ) : (
        <div className={cn('paw-pattern grid h-full w-full place-items-center', fallbackTone)} role={photo ? 'img' : undefined} aria-label={photo?.alt}>
          <PawPrint className="size-10 text-ink/25" />
        </div>
      )}
    </div>
  );
}
