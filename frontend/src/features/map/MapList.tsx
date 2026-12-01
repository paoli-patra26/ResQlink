import { MAP_LAYERS, LAYER_BY_ID } from '@/config/mapLayers';
import { cn } from '@/lib/cn';
import { markerSvg } from '@/components/map/markers';
import { DemoBadge, SeverityBadge, StatusBadge } from '@/components/ui/Badge';
import { EmptyState, Skeleton } from '@/components/ui/States';
import type { Source } from '@/services/source';
import type { MapItem } from './useMapItems';

/** Accessible list alternative to the map. Same filters and layers. */
export function MapList({ items, loading, onSelect, selectedKey, source }: { items: MapItem[]; loading: boolean; onSelect: (i: MapItem) => void; selectedKey: string | null; source?: Source }) {
  if (loading)
    return (
      <div className="space-y-3 p-4" role="status" aria-label="Loading">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-16 w-full" />
        ))}
      </div>
    );
  if (!items.length) return <EmptyState className="m-4" title="Nothing to show" body="Turn on more layers or clear your filters." />;
  return (
    <div className="space-y-6 p-4 pb-24 md:pr-6">
      <div className="flex items-center gap-2">
        <p className="text-sm font-bold">{items.length} places on the map</p>
        <DemoBadge source={source} />
      </div>
      {MAP_LAYERS.map((l) => {
        const group = items.filter((i) => i.layer === l.id);
        if (!group.length) return null;
        return (
          <section key={l.id} aria-labelledby={`list-${l.id}`}>
            <h2 id={`list-${l.id}`} className="mb-2 flex items-center gap-2 font-sans text-sm font-extrabold tracking-wider uppercase">
              <span dangerouslySetInnerHTML={{ __html: markerSvg(l.id, 16) }} />
              {LAYER_BY_ID[l.id].label} <span className="text-ink-muted">({group.length})</span>
            </h2>
            <ul className="overflow-hidden rounded-2xl border-2 border-ink bg-surface">
              {group.map((i) => (
                <li key={i.key} className="border-b border-line last:border-0">
                  <button
                    type="button"
                    onClick={() => onSelect(i)}
                    className={cn('flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-peach/60', i.key === selectedKey && 'bg-peach')}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">{i.layer === 'incidents' ? `${i.data.displayId ?? i.data.caseId} · ${i.data.title ?? i.data.animalType}` : i.title}</span>
                      <span className="block truncate text-sm text-ink-muted">
                        {i.locality}
                        {i.approximate ? ' · approximate area' : ''}
                      </span>
                    </span>
                    {i.layer === 'incidents' && (
                      <span className="hidden shrink-0 flex-wrap justify-end gap-1 sm:flex">
                        <StatusBadge status={i.data.status} />
                        <SeverityBadge severity={i.data.severity} />
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
