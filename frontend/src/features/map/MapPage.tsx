import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Circle, CircleMarker, Marker, Tooltip } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import type { Map as LMap } from 'leaflet';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, Crosshair, Layers, List, Loader2, Map as MapIcon, Search, SlidersHorizontal, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { MAP_LAYERS, LAYER_BY_ID, type LayerId } from '@/config/mapLayers';
import { ANIMAL_TYPE, SEVERITY } from '@/config/status';
import type { AnimalType, Severity } from '@/types/domain';
import { useAuth } from '@/services/auth';
import { searchLocalities } from '@/data/localities';
import { BaseMap, InvalidateOnResize } from '@/components/map/BaseMap';
import { clusterIcon, markerIcon, markerSvg } from '@/components/map/markers';
import { Chip, ClearChip, Segmented, Toggle } from '@/components/ui/Controls';
import { DemoBadge } from '@/components/ui/Badge';
import { Sheet } from '@/components/ui/Sheet';
import { ErrorState } from '@/components/ui/States';
import { useMapItems, type MapFilters, type MapItem } from './useMapItems';
import { MapDetail } from './MapDetail';
import { MapList } from './MapList';

const DEFAULT_LAYERS = Object.fromEntries(MAP_LAYERS.map((l) => [l.id, l.defaultOn])) as Record<LayerId, boolean>;
const DEFAULT_FILTERS: MapFilters = { incidentStatus: 'active', severities: [], animals: [], q: '' };

export default function MapPage() {
  const { user, can } = useAuth();
  const isRescuer = can('rescuer');
  const [params, setParams] = useSearchParams();
  const [layers, setLayers] = useState<Record<LayerId, boolean>>(() => {
    const only = params.get('layer') as LayerId | null;
    return only && only in DEFAULT_LAYERS ? ({ ...Object.fromEntries(MAP_LAYERS.map((l) => [l.id, false])), [only]: true } as Record<LayerId, boolean>) : DEFAULT_LAYERS;
  });
  const [filters, setFilters] = useState<MapFilters>(DEFAULT_FILTERS);
  const [view, setView] = useState<'map' | 'list'>('map');
  const [selectedKey, setSelectedKey] = useState<string | null>(() => (params.get('case') ? `inc:${params.get('case')}` : null));
  const [panelOpen, setPanelOpen] = useState(true);
  const [mobileFilters, setMobileFilters] = useState(false);
  const [map, setMap] = useState<LMap | null>(null);
  const [me, setMe] = useState<{ lat: number; lng: number; acc: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);

  const { items, loading, errors, source, refetchAll } = useMapItems(filters, { canSeeExact: isRescuer, userId: user?.id });
  const visible = useMemo(() => items.filter((i) => layers[i.layer]), [items, layers]);
  const counts = useMemo(() => {
    const c = Object.fromEntries(MAP_LAYERS.map((l) => [l.id, 0])) as Record<LayerId, number>;
    items.forEach((i) => c[i.layer]++);
    return c;
  }, [items]);
  const selected = useMemo(() => items.find((i) => i.key === selectedKey) ?? null, [items, selectedKey]);

  // Fly to a case passed in the URL once data is in.
  const flewTo = useRef(false);
  useEffect(() => {
    if (!map || !selected || flewTo.current) return;
    flewTo.current = true;
    map.flyTo([selected.lat, selected.lng], 15, { duration: 0.6 });
  }, [map, selected]);

  const select = useCallback(
    (item: MapItem | null, fly = false) => {
      setSelectedKey(item?.key ?? null);
      if (item && fly && map) map.flyTo([item.lat, item.lng], Math.max(map.getZoom(), 15), { duration: 0.6 });
      const next = new URLSearchParams(params);
      if (item?.layer === 'incidents') next.set('case', item.data.caseId);
      else next.delete('case');
      setParams(next, { replace: true });
    },
    [map, params, setParams],
  );

  const locate = () => {
    if (!('geolocation' in navigator)) return setLocError('Location is not available in this browser.');
    setLocating(true);
    setLocError(null);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false);
        const pos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy };
        setMe(pos);
        map?.flyTo([pos.lat, pos.lng], 14, { duration: 0.6 });
      },
      (e) => {
        setLocating(false);
        setLocError(e.code === e.PERMISSION_DENIED ? 'Location permission was denied. You can still search for a locality.' : 'We could not get your location.');
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const activeFilterCount = filters.severities.length + filters.animals.length + (filters.incidentStatus !== 'active' ? 1 : 0);
  const height = useFillHeight();

  const panel = (
    <FilterPanel
      layers={layers}
      setLayers={setLayers}
      counts={counts}
      filters={filters}
      setFilters={setFilters}
      activeFilterCount={activeFilterCount}
    />
  );

  return (
    <div ref={height.ref} style={{ height: height.value }} className="relative flex min-h-[480px] flex-col overflow-hidden">
      <h1 className="sr-only">Rescue map of Bangalore</h1>
      {/* Top bar */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-[500] flex flex-wrap items-start gap-2 p-3 md:p-4">
        <div className="pointer-events-auto w-full md:w-[360px]">
          <MapSearch
            items={items}
            q={filters.q}
            onQuery={(q) => setFilters((f) => ({ ...f, q }))}
            onPickItem={(i) => {
              setLayers((l) => ({ ...l, [i.layer]: true }));
              setView('map');
              select(i, true);
            }}
            onPickPlace={(lat, lng) => {
              setView('map');
              map?.flyTo([lat, lng], 14, { duration: 0.6 });
            }}
          />
        </div>
        <div className="pointer-events-auto ml-auto flex items-center gap-2">
          <DemoBadge source={source} className="hidden bg-surface/95 sm:inline-flex" />
          <button
            type="button"
            onClick={() => setMobileFilters(true)}
            className="inline-flex h-11 items-center gap-2 rounded-full border-2 border-ink bg-surface px-4 text-sm font-bold shadow-[var(--shadow-soft)] md:hidden"
          >
            <SlidersHorizontal className="size-4" aria-hidden /> Layers
            {activeFilterCount > 0 && <span className="rounded-full bg-ink px-1.5 text-xs text-bg">{activeFilterCount}</span>}
          </button>
          <Segmented
            label="View"
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { value: 'map', label: <span className="hidden sm:inline">Map</span>, icon: <MapIcon className="size-4" aria-hidden /> },
              { value: 'list', label: <span className="hidden sm:inline">List</span>, icon: <List className="size-4" aria-hidden /> },
            ]}
            className="shadow-[var(--shadow-soft)]"
          />
        </div>
      </div>

      {/* Desktop filter panel */}
      <div className="pointer-events-none absolute top-[76px] left-4 z-[500] hidden max-h-[calc(100%-96px)] w-[360px] md:block">
        <div className="pointer-events-auto flex max-h-full flex-col overflow-hidden rounded-[22px] border-2 border-ink bg-surface/97 shadow-[var(--shadow-lift)] backdrop-blur">
          <button type="button" onClick={() => setPanelOpen((o) => !o)} aria-expanded={panelOpen} className="flex h-12 items-center justify-between px-4 text-sm font-extrabold">
            <span className="inline-flex items-center gap-2">
              <Layers className="size-4" aria-hidden /> Layers & filters
              {activeFilterCount > 0 && <span className="rounded-full bg-ink px-1.5 text-xs text-bg">{activeFilterCount}</span>}
            </span>
            <ChevronDown className={cn('size-4 transition-transform', panelOpen && 'rotate-180')} aria-hidden />
          </button>
          {panelOpen && <div className="overflow-y-auto border-t border-line px-4 pt-3 pb-4">{panel}</div>}
        </div>
      </div>

      {/* Main */}
      {view === 'map' ? (
        <BaseMap className="h-full w-full" onReady={setMap} label="Rescue map of Bangalore">
          <InvalidateOnResize />
          {MAP_LAYERS.filter((l) => layers[l.id]).map((l) => (
            <LayerMarkers key={l.id} layer={l.id} items={visible.filter((v) => v.layer === l.id)} selectedKey={selectedKey} onSelect={(i) => select(i)} />
          ))}
          {me && (
            <>
              <Circle center={[me.lat, me.lng]} radius={Math.min(me.acc, 400)} pathOptions={{ color: '#24496A', weight: 1, fillOpacity: 0.12 }} />
              <CircleMarker center={[me.lat, me.lng]} radius={8} pathOptions={{ color: '#fff', weight: 3, fillColor: '#24496A', fillOpacity: 1 }}>
                <Tooltip>You are here</Tooltip>
              </CircleMarker>
            </>
          )}
        </BaseMap>
      ) : (
        <div className="h-full overflow-y-auto bg-bg pt-[76px] md:pl-[392px]">
          <MapList items={visible} loading={loading} onSelect={(i) => select(i)} selectedKey={selectedKey} source={source} />
        </div>
      )}

      {/* Bottom-left: legend + locate */}
      {view === 'map' && (
        <div className="pointer-events-none absolute bottom-4 left-3 z-[500] flex flex-col items-start gap-2 md:left-[392px]">
          {locError && (
            <p role="status" className="pointer-events-auto max-w-xs rounded-xl border-2 border-ink bg-butter px-3 py-2 text-xs font-semibold">
              {locError}
            </p>
          )}
          <button
            type="button"
            onClick={locate}
            className="pointer-events-auto inline-flex h-11 items-center gap-2 rounded-full border-2 border-ink bg-surface px-4 text-sm font-bold shadow-[var(--shadow-soft)] hover:bg-peach"
          >
            {locating ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Crosshair className="size-4" aria-hidden />}
            Use my location
          </button>
          <Legend layers={layers} />
        </div>
      )}

      {/* Loading / error overlays */}
      {loading && (
        <div className="pointer-events-none absolute top-[76px] left-1/2 z-[510] -translate-x-1/2 md:left-[calc(50%+180px)]" role="status">
          <span className="inline-flex items-center gap-2 rounded-full border-2 border-ink bg-surface px-3 py-1.5 text-xs font-bold shadow-[var(--shadow-soft)]">
            <Loader2 className="size-3.5 animate-spin" aria-hidden /> Loading map data…
          </span>
        </div>
      )}
      {errors.length > 0 && !loading && (
        <div className="absolute inset-x-3 bottom-20 z-[520] md:right-4 md:left-auto md:w-96">
          <ErrorState error={new Error(`Some layers failed to load: ${errors.map((e) => LAYER_BY_ID[e].short).join(', ')}.`)} onRetry={refetchAll} className="py-5" />
        </div>
      )}
      {!loading && visible.length === 0 && view === 'map' && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 z-[505] flex justify-center px-4">
          <p className="pointer-events-auto rounded-2xl border-2 border-ink bg-surface px-4 py-3 text-center text-sm font-semibold shadow-[var(--shadow-lift)]">
            Nothing matches these layers and filters.{' '}
            <button type="button" className="underline" onClick={() => { setFilters(DEFAULT_FILTERS); setLayers(DEFAULT_LAYERS); }}>
              Reset
            </button>
          </p>
        </div>
      )}

      {/* Detail: side panel on desktop, bottom sheet on mobile */}
      <AnimatePresence>
        {selected && (
          <motion.aside
            key={selected.key}
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }}
            className="absolute right-4 bottom-4 z-[600] hidden max-h-[calc(100%-96px)] w-[380px] overflow-hidden rounded-[22px] border-2 border-ink bg-surface shadow-[var(--shadow-lift)] md:top-[76px] md:block"
          >
            <MapDetail item={selected} onClose={() => select(null)} canSeeExact={isRescuer} isRescuer={isRescuer} />
          </motion.aside>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {selected && (
          <motion.aside
            key={`m-${selected.key}`}
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={(_, info) => info.offset.y > 120 && select(null)}
            className="absolute inset-x-0 bottom-0 z-[600] max-h-[72%] overflow-hidden rounded-t-[26px] border-t-2 border-ink bg-surface shadow-[var(--shadow-sheet)] md:hidden"
          >
            <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-ink/25" aria-hidden />
            <div className="max-h-[calc(72dvh-12px)] overflow-hidden">
              <MapDetail item={selected} onClose={() => select(null)} canSeeExact={isRescuer} isRescuer={isRescuer} />
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      <Sheet open={mobileFilters} onOpenChange={setMobileFilters} title="Layers & filters">
        {panel}
      </Sheet>
    </div>
  );
}

/** Fill the viewport below the sticky header (and above the mobile tab bar). */
function useFillHeight() {
  const ref = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState<string>('calc(100dvh - 64px)');
  useLayoutEffect(() => {
    const calc = () => {
      const top = ref.current?.getBoundingClientRect().top ?? 64;
      const tabBar = window.matchMedia('(min-width: 1024px)').matches ? 0 : 76;
      setValue(`calc(100dvh - ${Math.max(0, top + window.scrollY)}px - ${tabBar}px)`);
    };
    calc();
    window.addEventListener('resize', calc);
    return () => window.removeEventListener('resize', calc);
  }, []);
  return { ref, value };
}

function LayerMarkers({ layer, items, selectedKey, onSelect }: { layer: LayerId; items: MapItem[]; selectedKey: string | null; onSelect: (i: MapItem) => void }) {
  const pins = items.filter((i) => !(i.approximate && (layer === 'rescuers' || layer === 'incidents' || layer === 'lostFound' || layer === 'adoption')));
  const areas = items.filter((i) => !pins.includes(i));
  const fill = LAYER_BY_ID[layer].fill;
  return (
    <>
      <MarkerClusterGroup chunkedLoading showCoverageOnHover={false} maxClusterRadius={48} iconCreateFunction={clusterIcon(layer)}>
        {pins.map((i) => (
          <Marker
            key={i.key}
            position={[i.lat, i.lng]}
            icon={markerIcon(layer, { severity: i.severity, selected: i.key === selectedKey })}
            eventHandlers={{ click: () => onSelect(i) }}
            keyboard
            title={`${LAYER_BY_ID[layer].short}: ${i.title}, ${i.locality}`}
            alt={`${LAYER_BY_ID[layer].short}: ${i.title}`}
          />
        ))}
      </MarkerClusterGroup>
      {areas.map((i) => (
        <Circle
          key={i.key}
          center={[i.lat, i.lng]}
          radius={i.key === selectedKey ? 520 : 420}
          pathOptions={{ color: '#35333C', weight: i.key === selectedKey ? 3 : 2, dashArray: '6 6', fillColor: fill, fillOpacity: 0.55 }}
          eventHandlers={{ click: () => onSelect(i) }}
        >
          <Tooltip direction="top">
            {i.title} · {i.locality} (approximate area)
          </Tooltip>
        </Circle>
      ))}
    </>
  );
}

function FilterPanel({
  layers,
  setLayers,
  counts,
  filters,
  setFilters,
  activeFilterCount,
}: {
  layers: Record<LayerId, boolean>;
  setLayers: React.Dispatch<React.SetStateAction<Record<LayerId, boolean>>>;
  counts: Record<LayerId, number>;
  filters: MapFilters;
  setFilters: React.Dispatch<React.SetStateAction<MapFilters>>;
  activeFilterCount: number;
}) {
  const toggleIn = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  return (
    <div className="space-y-5">
      <fieldset>
        <legend className="label-caps mb-2 text-ink-muted">Layers</legend>
        <div className="space-y-3">
          {MAP_LAYERS.map((l) => (
            <Toggle
              key={l.id}
              id={`layer-${l.id}`}
              checked={layers[l.id]}
              onCheckedChange={(v) => setLayers((s) => ({ ...s, [l.id]: v }))}
              label={
                <>
                  {l.label} <span className="font-medium text-ink-muted">({counts[l.id]})</span>
                </>
              }
              description={l.optional ? 'Optional layer' : undefined}
              swatch={<span className="shrink-0" dangerouslySetInnerHTML={{ __html: markerSvg(l.id, 20) }} />}
            />
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label-caps mb-2 text-ink-muted">Incident status</legend>
        <Segmented
          label="Incident status"
          size="sm"
          value={filters.incidentStatus}
          onChange={(v) => setFilters((f) => ({ ...f, incidentStatus: v }))}
          options={[
            { value: 'active', label: 'Active' },
            { value: 'history', label: 'Resolved' },
            { value: 'all', label: 'All' },
          ]}
        />
      </fieldset>
      <fieldset>
        <legend className="label-caps mb-2 text-ink-muted">Severity</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(SEVERITY) as Severity[]).map((s) => (
            <Chip key={s} selected={filters.severities.includes(s)} onClick={() => setFilters((f) => ({ ...f, severities: toggleIn(f.severities, s) }))}>
              {SEVERITY[s].label}
            </Chip>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label-caps mb-2 text-ink-muted">Animal</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(ANIMAL_TYPE) as AnimalType[]).map((a) => (
            <Chip key={a} selected={filters.animals.includes(a)} onClick={() => setFilters((f) => ({ ...f, animals: toggleIn(f.animals, a) }))}>
              {ANIMAL_TYPE[a]}
            </Chip>
          ))}
        </div>
      </fieldset>
      {activeFilterCount > 0 && <ClearChip onClick={() => setFilters(DEFAULT_FILTERS)} />}
    </div>
  );
}

function Legend({ layers }: { layers: Record<LayerId, boolean> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="pointer-events-auto rounded-2xl border-2 border-ink bg-surface/97 shadow-[var(--shadow-soft)]">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex h-10 items-center gap-2 px-3 text-xs font-extrabold tracking-wider uppercase">
        Legend <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <ul className="space-y-1.5 border-t border-line px-3 pt-2 pb-3 text-xs font-semibold">
          {MAP_LAYERS.map((l) => (
            <li key={l.id} className={cn('flex items-center gap-2', !layers[l.id] && 'opacity-40')}>
              <span dangerouslySetInnerHTML={{ __html: markerSvg(l.id, 16) }} />
              {l.label}
            </li>
          ))}
          <li className="flex items-center gap-2 pt-1">
            <span className="inline-block size-4 rounded-full border-2 border-dashed border-ink bg-peach" /> Approximate area
          </li>
          <li className="flex items-center gap-2">
            <span className="inline-block size-3 rounded-full border-2 border-white bg-danger-ink ring-1 ring-ink" /> Severity dot (red = critical)
          </li>
        </ul>
      )}
    </div>
  );
}

function MapSearch({
  items,
  q,
  onQuery,
  onPickItem,
  onPickPlace,
}: {
  items: MapItem[];
  q: string;
  onQuery: (q: string) => void;
  onPickItem: (i: MapItem) => void;
  onPickPlace: (lat: number, lng: number) => void;
}) {
  const [text, setText] = useState(q);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const places = useMemo(() => searchLocalities(text, 4), [text]);
  const matches = useMemo(() => {
    const s = text.trim().toLowerCase();
    if (s.length < 2) return [];
    return items.filter((i) => i.searchText.toLowerCase().includes(s)).slice(0, 5);
  }, [items, text]);
  const options = [...places.map((p) => ({ kind: 'place' as const, id: p.name, label: p.name, sub: 'Locality', p })), ...matches.map((m) => ({ kind: 'item' as const, id: m.key, label: m.title, sub: `${LAYER_BY_ID[m.layer].short} · ${m.locality}${m.layer === 'incidents' ? ` · ${m.data.caseId}` : ''}`, m }))];

  const choose = (o: (typeof options)[number]) => {
    setOpen(false);
    if (o.kind === 'place') {
      setText(o.label);
      onQuery('');
      onPickPlace(o.p.lat, o.p.lng);
    } else {
      onPickItem(o.m);
    }
  };

  return (
    <div className="relative">
      <label htmlFor="map-search" className="sr-only">
        Search localities, case IDs, facilities
      </label>
      <div className="flex h-12 items-center gap-2 rounded-full border-2 border-ink bg-surface px-4 shadow-[var(--shadow-soft)] focus-within:shadow-[var(--shadow-pop)]">
        <Search className="size-4 shrink-0" aria-hidden />
        <input
          id="map-search"
          role="combobox"
          aria-expanded={open && options.length > 0}
          aria-controls="map-search-list"
          aria-autocomplete="list"
          autoComplete="off"
          className="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-ink-muted"
          placeholder="Search a locality, case ID or clinic"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, options.length - 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            if (e.key === 'Enter') {
              e.preventDefault();
              if (options[active]) choose(options[active]);
              else { onQuery(text); setOpen(false); }
            }
            if (e.key === 'Escape') setOpen(false);
          }}
        />
        {(text || q) && (
          <button type="button" aria-label="Clear search" className="grid size-8 place-items-center rounded-full hover:bg-ink/6" onClick={() => { setText(''); onQuery(''); }}>
            <X className="size-4" />
          </button>
        )}
      </div>
      {open && options.length > 0 && (
        <ul id="map-search-list" role="listbox" className="absolute inset-x-0 top-14 z-10 overflow-hidden rounded-2xl border-2 border-ink bg-surface py-1 shadow-[var(--shadow-lift)]">
          {options.map((o, idx) => (
            <li
              key={o.id}
              role="option"
              aria-selected={idx === active}
              onMouseDown={(e) => { e.preventDefault(); choose(o); }}
              onMouseEnter={() => setActive(idx)}
              className={cn('flex cursor-pointer flex-col px-4 py-2', idx === active && 'bg-peach')}
            >
              <span className="text-sm font-bold">{o.label}</span>
              <span className="text-xs text-ink-muted">{o.sub}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
