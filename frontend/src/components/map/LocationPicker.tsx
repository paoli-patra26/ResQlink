import { useEffect, useRef, useState } from 'react';
import { Marker, useMapEvents } from 'react-leaflet';
import type { Map as LMap, Marker as LMarker } from 'leaflet';
import { Crosshair, Loader2, MapPin } from 'lucide-react';
import { geoMessage, getDevicePosition } from '@/lib/geo';
import { nearestLocality } from '@/data/localities';
import { reverseLocality } from '@/services/geocoder';
import { PlaceSearch } from '@/components/search/PlaceSearch';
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
  const [locating, setLocating] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const seq = useRef(0);

  /** Place the pin now (nearest known area), then refine the area name from the geocoder. */
  const setPoint = (lat: number, lng: number, extra: Partial<PickedLocation> = {}) => {
    const base = { lat, lng, approximate: extra.approximate ?? value?.approximate ?? false, landmark: value?.landmark };
    onChange({ ...base, locality: extra.locality ?? nearestLocality(lat, lng).name });
    if (!extra.locality) {
      const mine = ++seq.current;
      reverseLocality(lat, lng).then((name) => mine === seq.current && onChange({ ...base, locality: name }));
    }
  };

  const locateDevice = async () => {
    setLocating(true);
    setMsg(null);
    try {
      const p = await getDevicePosition();
      const rough = p.coords.accuracy > 150;
      setPoint(p.coords.latitude, p.coords.longitude, { approximate: rough });
      map?.flyTo([p.coords.latitude, p.coords.longitude], 17, { duration: 0.5 });
      setMsg(rough ? `Location found within about ${Math.round(p.coords.accuracy)} m. Drag the pin if you can be more precise.` : 'Location found. Drag the pin to adjust.');
    } catch (e) {
      setMsg(geoMessage(e));
    } finally {
      setLocating(false);
    }
  };

  const dropAtCentre = () => {
    if (!map) return;
    const c = map.getCenter();
    setPoint(c.lat, c.lng, { approximate: true });
    setMsg('Pin dropped in the middle of the map. Drag it, or tap the map, to the exact spot.');
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 lg:flex-row">
        <PlaceSearch
          className="flex-1"
          label="Search for the place: area, road, landmark or address"
          placeholder="Area, road, landmark or address…"
          onPick={(p) => {
            setPoint(p.lat, p.lng, { locality: p.locality, approximate: true });
            map?.flyTo([p.lat, p.lng], 16, { duration: 0.5 });
            setMsg(`Pin placed at ${p.name}. Drag it to the exact spot if you know it.`);
          }}
        />
        <button type="button" onClick={() => void locateDevice()} disabled={locating} className="inline-flex h-12 items-center justify-center gap-2 rounded-[var(--radius-btn)] border-2 border-ink bg-butter px-4 font-bold hover:-translate-y-0.5 transition-transform">
          {locating ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Crosshair className="size-4" aria-hidden />}
          Use my current location
        </button>
        <button type="button" onClick={dropAtCentre} disabled={!map} className="inline-flex h-12 items-center justify-center gap-2 rounded-[var(--radius-btn)] border-2 border-ink/40 bg-surface px-4 font-bold hover:border-ink disabled:opacity-50">
          <MapPin className="size-4" aria-hidden />
          Drop pin here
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
