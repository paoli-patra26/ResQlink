import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn';
import { PawPrint } from '@/design/paws';
import type { Photo as PhotoT } from '@/types/domain';

const isRemote = (u: string) => /^https:\/\/images\.unsplash\.com\//.test(u);

function src(url: string, w: number) {
  return isRemote(url) ? `${url}?w=${w}&q=70&auto=format&fit=crop` : url;
}

/** Aspect-locked, lazy photo with loading skeleton and pastel paw fallback (no broken images, no layout shift). */
export function Photo({
  photo,
  className,
  imgClassName,
  sizes = '(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw',
  priority,
  fit = 'cover',
  fallbackTone = 'bg-peach',
}: {
  photo?: PhotoT;
  className?: string;
  imgClassName?: string;
  sizes?: string;
  priority?: boolean;
  fit?: 'cover' | 'contain';
  fallbackTone?: string;
}) {
  const url = photo?.url?.trim() || '';
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setFailed(false);
    setLoaded(false);
  }, [url]);

  return (
    <div className={cn('relative overflow-hidden bg-peach', className)}>
      {url && !failed ? (
        <>
          {!loaded && <div aria-hidden className="absolute inset-0 animate-pulse bg-ink/10" />}
          <img
            src={src(url, 800)}
            srcSet={isRemote(url) ? [400, 800, 1200].map((w) => `${src(url, w)} ${w}w`).join(', ') : undefined}
            sizes={sizes}
            alt={photo?.alt ?? ''}
            loading={priority ? 'eager' : 'lazy'}
            decoding="async"
            onLoad={() => setLoaded(true)}
            onError={() => {
              setFailed(true);
              setLoaded(true);
            }}
            className={cn(
              'h-full w-full transition-opacity duration-200',
              fit === 'contain' ? 'object-contain bg-surface' : 'object-cover',
              loaded ? 'opacity-100' : 'opacity-0',
              imgClassName,
            )}
          />
        </>
      ) : (
        <div className={cn('paw-pattern grid h-full w-full place-items-center', fallbackTone)} role={photo ? 'img' : undefined} aria-label={photo?.alt}>
          <PawPrint className="size-10 text-ink/25" />
        </div>
      )}
    </div>
  );
}
