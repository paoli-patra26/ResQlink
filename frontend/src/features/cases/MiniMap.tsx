import { Circle, Marker } from 'react-leaflet';
import { BaseMap } from '@/components/map/BaseMap';
import { markerIcon } from '@/components/map/markers';
import type { Severity } from '@/types/domain';

export interface MiniPoint {
  lat: number;
  lng: number;
  label: string;
  tone?: 'a' | 'b';
}

/** Small static-ish map for a single case, or two points for comparisons. */
export default function MiniMap({ lat, lng, approximate, severity, compare }: { lat: number; lng: number; approximate?: boolean; severity?: Severity; compare?: MiniPoint }) {
  return (
    <BaseMap className="h-56 overflow-hidden rounded-[var(--radius-card)] border-2 border-ink" center={[lat, lng]} zoom={compare ? 15 : 15} scrollWheelZoom={false} label="Case location map">
      {approximate ? (
        <Circle center={[lat, lng]} radius={350} pathOptions={{ color: '#35333C', weight: 2, dashArray: '6 6', fillColor: '#FFB99F', fillOpacity: 0.5 }} />
      ) : (
        <Marker position={[lat, lng]} icon={markerIcon('incidents', { severity, selected: true })} alt="Case location" />
      )}
      {compare && <Marker position={[compare.lat, compare.lng]} icon={markerIcon('lostFound', { selected: true })} alt={compare.label} title={compare.label} />}
    </BaseMap>
  );
}
