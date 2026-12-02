import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Loader2, MapPin, Search, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { geocoder, resolvePlace, searchPlaces, type PlaceSuggestion, type ResolvedPlace, type SearchResult } from '@/services/geocoder';

/** Debounced place search with abort, loading, empty, degraded and error states. */
export function usePlaceSearch(q: string, delay = 280) {
  const [state, setState] = useState<{ loading: boolean; data: SearchResult | null; error: string | null }>({ loading: false, data: null, error: null });
  useEffect(() => {
    if (q.trim().length < 2) {
      setState({ loading: false, data: null, error: null });
      return;
    }
    const ctrl = new AbortController();
    setState((s) => ({ ...s, loading: true, error: null }));
    const t = window.setTimeout(() => {
      searchPlaces(q, ctrl.signal)
        .then((data) => setState({ loading: false, data, error: null }))
        .catch((e: Error) => {
          if (e.name !== 'AbortError') setState({ loading: false, data: null, error: 'Place search failed. Check your connection, or drop a pin on the map instead.' });
        });
    }, delay);
    return () => {
      window.clearTimeout(t);
      ctrl.abort();
    };
  }, [q, delay]);
  return state;
}

export interface ExtraOption {
  id: string;
  label: string;
  sub?: string;
  icon?: ReactNode;
  onSelect: () => void;
}

/**
 * Accessible place combobox. Searches real places (Google Places or OpenStreetMap), then
 * resolves the pick to coordinates. `extra` lets a page add its own matches (e.g. case IDs).
 */
export function PlaceSearch({
  onPick,
  placeholder = 'Search a place, road or landmark…',
  label = 'Search for a place',
  extra = [],
  extraHeading = 'On ResQLink',
  className,
  size = 'md',
  onQueryChange,
  onSubmitText,
  initial = '',
}: {
  onPick: (p: ResolvedPlace) => void;
  placeholder?: string;
  label?: string;
  extra?: ExtraOption[];
  extraHeading?: string;
  className?: string;
  size?: 'md' | 'lg';
  onQueryChange?: (q: string) => void;
  /** Enter with no option highlighted. */
  onSubmitText?: (q: string) => void;
  initial?: string;
}) {
  const uid = useId();
  const listId = `${uid}-list`;
  const [text, setText] = useState(initial);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [resolving, setResolving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const { loading, data, error } = usePlaceSearch(open ? text : '');
  const inputRef = useRef<HTMLInputElement>(null);

  const places = data?.results ?? [];
  const options: ({ kind: 'extra'; o: ExtraOption } | { kind: 'place'; p: PlaceSuggestion })[] = [...extra.map((o) => ({ kind: 'extra' as const, o })), ...places.map((p) => ({ kind: 'place' as const, p }))];
  const showList = open && text.trim().length >= 2;

  async function choose(i: number) {
    const opt = options[i];
    if (!opt) return;
    setOpen(false);
    setActive(-1);
    if (opt.kind === 'extra') return opt.o.onSelect();
    setText(opt.p.name);
    setResolving(true);
    setMsg(null);
    try {
      onPick(await resolvePlace(opt.p));
    } catch {
      setMsg('We could not get the location of that place. Try another result or drop a pin.');
    } finally {
      setResolving(false);
    }
  }

  const statusText = loading
    ? 'Searching places…'
    : error
      ? error
      : data && !options.length
        ? `No places found for “${text.trim()}”.`
        : '';

  return (
    <div className={cn('relative', className)}>
      <label htmlFor={`${uid}-input`} className="sr-only">
        {label}
      </label>
      <div
        className={cn(
          'flex items-center gap-2 rounded-full border-2 border-ink bg-surface px-4 transition-shadow focus-within:shadow-[var(--shadow-pop)]',
          size === 'lg' ? 'h-14' : 'h-12',
        )}
      >
        {loading || resolving ? <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /> : <Search className="size-4 shrink-0" aria-hidden />}
        <input
          ref={inputRef}
          id={`${uid}-input`}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${uid}-opt-${active}` : undefined}
          autoComplete="off"
          enterKeyHint="search"
          className="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-ink-muted"
          placeholder={placeholder}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            onQueryChange?.(e.target.value);
            setOpen(true);
            setActive(-1);
            setMsg(null);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(a + 1, options.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (active >= 0) choose(active);
              else if (options.length && !onSubmitText) choose(0);
              else {
                onSubmitText?.(text);
                setOpen(false);
              }
            } else if (e.key === 'Escape') setOpen(false);
          }}
        />
        {text && (
          <button
            type="button"
            aria-label="Clear search"
            className="grid size-9 shrink-0 place-items-center rounded-full hover:bg-ink/6"
            onClick={() => {
              setText('');
              onQueryChange?.('');
              setMsg(null);
              inputRef.current?.focus();
            }}
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {showList ? statusText || `${options.length} results` : ''}
      </p>
      {msg && (
        <p role="alert" className="mt-2 rounded-xl bg-rose/50 px-3 py-2 text-sm font-semibold text-danger-ink">
          {msg}
        </p>
      )}
      {showList && (
        <div className="absolute inset-x-0 top-[calc(100%+6px)] z-[800] overflow-hidden rounded-2xl border-2 border-ink bg-surface shadow-[var(--shadow-lift)]">
          <ul id={listId} role="listbox" aria-label="Search results" className="max-h-[min(60vh,360px)] overflow-y-auto overscroll-contain py-1">
            {options.map((opt, i) => {
              const first = opt.kind === 'place' && (i === 0 || options[i - 1].kind === 'extra');
              return (
                <li key={opt.kind === 'extra' ? `x-${opt.o.id}` : opt.p.id} role="presentation">
                  {i === 0 && opt.kind === 'extra' && <p className="label-caps px-4 pt-2 pb-1 text-ink-muted">{extraHeading}</p>}
                  {first && <p className="label-caps px-4 pt-2 pb-1 text-ink-muted">Places</p>}
                  <div
                    id={`${uid}-opt-${i}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={i === active}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      choose(i);
                    }}
                    onMouseEnter={() => setActive(i)}
                    className={cn('flex min-h-12 cursor-pointer items-center gap-3 px-4 py-2', i === active && 'bg-peach')}
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-full border-2 border-ink/20 bg-bg">
                      {opt.kind === 'extra' ? opt.o.icon : <MapPin className="size-4" aria-hidden />}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-bold">{opt.kind === 'extra' ? opt.o.label : opt.p.name}</span>
                      {(opt.kind === 'extra' ? opt.o.sub : opt.p.secondary) && <span className="block truncate text-xs text-ink-muted">{opt.kind === 'extra' ? opt.o.sub : opt.p.secondary}</span>}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          {statusText && (
            <p className={cn('px-4 py-3 text-sm', error ? 'font-semibold text-danger-ink' : 'text-ink-muted')}>
              {statusText}
              {!loading && !error && ' Try a nearby landmark, road or area name, or drop a pin on the map.'}
            </p>
          )}
          {data?.degraded && <p className="border-t border-line bg-butter/50 px-4 py-2 text-xs font-semibold">{data.degraded} Showing the built-in list of areas instead.</p>}
          <p className="border-t border-line px-4 py-1.5 text-right text-[11px] text-ink-muted">
            {data?.source === 'google' ? 'Powered by Google' : data?.source === 'offline' ? 'Offline area list' : geocoder.provider === 'google' ? 'Powered by Google' : 'Place data © OpenStreetMap contributors'}
          </p>
        </div>
      )}
    </div>
  );
}
