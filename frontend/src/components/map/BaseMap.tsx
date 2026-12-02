import { useEffect, type ReactNode } from 'react';
import { MapContainer, TileLayer, ZoomControl, useMap } from 'react-leaflet';
import type { LatLngExpression, Map as LMap } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'react-leaflet-cluster/dist/assets/MarkerCluster.css';
import { env } from '@/config/env';
import { cn } from '@/lib/cn';

export const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export function BaseMap({
  center = env.mapCenter,
  zoom = 12,
  className,
  children,
  zoomControl = true,
  onReady,
  scrollWheelZoom = true,
  label = 'Map of Bangalore',
}: {
  center?: LatLngExpression;
  zoom?: number;
  className?: string;
  children?: ReactNode;
  zoomControl?: boolean;
  onReady?: (m: LMap) => void;
  scrollWheelZoom?: boolean;
  label?: string;
}) {
  return (
    <div className={cn('relative isolate', className)} role="region" aria-label={label}>
      <MapContainer center={center} zoom={zoom} zoomControl={false} scrollWheelZoom={scrollWheelZoom} className="h-full w-full" attributionControl preferCanvas={false}>
        <TileLayer url={env.mapTileUrl} attribution={OSM_ATTRIBUTION} maxZoom={19} />
        {zoomControl && <ZoomControl position="bottomright" />}
        {onReady && <Ready onReady={onReady} />}
        {children}
      </MapContainer>
    </div>
  );
}

function Ready({ onReady }: { onReady: (m: LMap) => void }) {
  const map = useMap();
  useEffect(() => {
    onReady(map);
  }, [map, onReady]);
  return null;
}

/** Keeps Leaflet sized correctly when its container changes size (sheets, panels). */
export function InvalidateOnResize() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el);
    return () => ro.disconnect();
  }, [map]);
  return null;
}
