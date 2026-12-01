import { useEffect, useMemo, useRef, useState } from 'react';
import { Marker, useMapEvents } from 'react-leaflet';
import type { Map as LMap, Marker as LMarker } from 'leaflet';
import { Crosshair, Loader2, MapPin, Search } from 'lucide-react';
import { nearestLocality, searchLocalities } from '@/data/localities';
import { cn } from '@/lib/cn';
import { BaseMap, InvalidateOnResize } from './BaseMap';
import { markerIcon } from './markers';

export interface PickedLocation {
  lat: number;
  lng: number;
  locality: string;
  approximate: boolean;
  landmark?: string;
}

/**
 * Pick a point by tapping the map, dragging the pin, searching a locality, or
 * (only when the user taps the button) using the device location.
 */
export default function LocationPicker({ value, onChange }: { value: PickedLocation | null; onChange: (v: PickedLocation) => void }) {
  const [map, setMap] = useState<LMap | null>(null);
  const [q, setQ] = useState('');
  const [locating, setLocating] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const results = useMemo(() => searchLocalities(q, 5), [q]);

  const setPoint = (lat: number, lng: number, extra: Partial<PickedLocation> = {}) =>
    onChange({ lat, lng, locality: extra.locality ?? nearestLocality(lat, lng).name, approximate: extra.approximate ?? value?.approximate ?? false, landmark: value?.landmark });

  const useDevice = () => {
    if (!('geolocation' in navigator)) return setMsg('Location is not available in this browser. Tap the map instead.');
    setLocating(true);
    setMsg(null);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false);
        setPoint(p.coords.latitude, p.coords.longitude, { approximate: p.coords.accuracy > 150 });
        map?.flyTo([p.coords.latitude, p.coords.longitude], 17, { duration: 0.5 });
        setMsg(p.coords.accuracy > 150 ? `Location found within about ${Math.round(p.coords.accuracy)} m. Drag the pin if you can be more precise.` : 'Location found. Drag the pin to adjust.');
      },
      (e) => {
        setLocating(false);
        setMsg(e.code === e.PERMISSION_DENIED ? 'Location permission was denied. Search for a locality or tap the map instead.' : 'We could not get your location. Search or tap the map instead.');
      },
      { enableHighAccuracy: true, timeout: 12000 },
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <label htmlFor="loc-search" className="sr-only">
            Search a locality
          </label>
          <div className="flex h-12 items-center gap-2 rounded-[var(--radius-input)] border-2 border-ink/70 bg-surface px-3 focus-within:border-ink">
            <Search className="size-4 shrink-0" aria-hidden />
            <input id="loc-search" className="h-full flex-1 bg-transparent outline-none" placeholder="Search a locality, e.g. Koramangala" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
          </div>
          {results.length > 0 && (
            <ul className="absolute inset-x-0 top-13 z-[700] overflow-hidden rounded-xl border-2 border-ink bg-surface shadow-[var(--shadow-lift)]">
              {results.map((r) => (
                <li key={r.name}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm font-semibold hover:bg-peach"
                    onClick={() => {
                      setQ('');
                      setPoint(r.lat, r.lng, { locality: r.name, approximate: true });
                      map?.flyTo([r.lat, r.lng], 15, { duration: 0.5 });
                      setMsg(`Pin placed in ${r.name}. Drag it to the exact spot if you know it.`);
                    }}
                  >
                    <MapPin className="size-4" aria-hidden /> {r.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <button type="button" onClick={useDevice} className="inline-flex h-12 items-center justify-center gap-2 rounded-[var(--radius-btn)] border-2 border-ink bg-butter px-4 font-bold hover:-translate-y-0.5 transition-transform">
          {locating ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Crosshair className="size-4" aria-hidden />}
          Use my current location
        </button>
      </div>
      {msg && (
        <p role="status" className="rounded-xl bg-powder/60 px-3 py-2 text-sm font-semibold text-info-ink">
          {msg}
        </p>
      )}
      <BaseMap className={cn('h-[340px] overflow-hidden rounded-2xl border-2 border-ink md:h-[400px]')} zoom={value ? 15 : 12} center={value ? [value.lat, value.lng] : undefined} onReady={setMap} scrollWheelZoom={false} label="Location picker map. Tap to place the pin.">
        <InvalidateOnResize />
        <ClickToPlace onPick={(lat, lng) => setPoint(lat, lng)} />
        {value && <DraggablePin lat={value.lat} lng={value.lng} onMove={(lat, lng) => setPoint(lat, lng)} />}
      </BaseMap>
      <p className="text-sm text-ink-muted">
        {value ? (
          <>
            Pin near <strong className="text-ink">{value.locality}</strong> ({value.lat.toFixed(5)}, {value.lng.toFixed(5)})
          </>
        ) : (
          'Tap the map where the animal is, or search for the area.'
        )}
      </p>
    </div>
  );
}

function ClickToPlace({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onPick(e.latlng.lat, e.latlng.lng) });
  return null;
}

function DraggablePin({ lat, lng, onMove }: { lat: number; lng: number; onMove: (lat: number, lng: number) => void }) {
  const ref = useRef<LMarker>(null);
  useEffect(() => {
    ref.current?.setLatLng([lat, lng]);
  }, [lat, lng]);
  return (
    <Marker
      ref={ref}
      position={[lat, lng]}
      draggable
      icon={markerIcon('incidents', { selected: true })}
      title="Incident location (drag to adjust)"
      alt="Incident location pin"
      eventHandlers={{
        dragend: () => {
          const p = ref.current?.getLatLng();
          if (p) onMove(p.lat, p.lng);
        },
      }}
    />
  );
}
