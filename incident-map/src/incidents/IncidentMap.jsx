import { Fragment, useEffect, useMemo } from 'react';
import { Circle, MapContainer, Marker, TileLayer, Tooltip, useMap } from 'react-leaflet';
import { BENGALURU, CATEGORY_STYLE, FINISHED_STATUSES } from './constants.js';
import { incidentIcon } from './icons.js';

function FlyToSelected({ incident }) {
  const map = useMap();
  useEffect(() => {
    const p = incident?.map_position;
    if (!p) return;
    const zoom = p.kind === 'approximate' && p.radius_m > 2000 ? 13 : 15;
    map.flyTo([p.latitude, p.longitude], Math.max(map.getZoom(), zoom), { duration: 0.6 });
  }, [incident, map]);
  return null;
}

/** Leaflet needs a size recalculation after the map becomes visible (mobile tab switch, panel open). */
function ResizeWatcher({ visible, panelOpen }) {
  const map = useMap();
  useEffect(() => {
    const t = setTimeout(() => map.invalidateSize(), 220);
    return () => clearTimeout(t);
  }, [visible, panelOpen, map]);
  return null;
}

/** Fit the view to the visible markers when the set changes (not on every selection). */
function FitToMarkers({ positioned, fitKey }) {
  const map = useMap();
  useEffect(() => {
    if (!positioned.length) return;
    const pts = positioned.map((i) => [i.map_position.latitude, i.map_position.longitude]);
    if (pts.length === 1) map.setView(pts[0], 14);
    else map.fitBounds(pts, { padding: [40, 40], maxZoom: 14 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);
  return null;
}

export default function IncidentMap({ incidents, selectedId, onSelect, visible, panelOpen }) {
  const positioned = useMemo(() => incidents.filter((i) => i.map_position), [incidents]);
  const selected = positioned.find((i) => i.id === selectedId) ?? null;
  const fitKey = positioned.map((i) => i.id).join(',');

  return (
    <MapContainer center={BENGALURU} zoom={11} className="rq-map" zoomControl scrollWheelZoom aria-label="Map of animal incidents">
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        maxZoom={19}
      />
      {positioned.map((i) => {
        const p = i.map_position;
        const color = CATEGORY_STYLE[i.category]?.color ?? '#455a64';
        const approximate = p.kind === 'approximate';
        const finished = FINISHED_STATUSES.includes(i.rescue_status);
        return (
          <Fragment key={i.id}>
            {approximate && p.radius_m ? (
              <Circle
                center={[p.latitude, p.longitude]}
                radius={p.radius_m}
                pathOptions={{ color, weight: 1.5, dashArray: '6 6', fillColor: color, fillOpacity: i.id === selectedId ? 0.16 : 0.08 }}
                eventHandlers={{ click: () => onSelect(i.id) }}
              />
            ) : null}
            <Marker
              position={[p.latitude, p.longitude]}
              icon={incidentIcon({ category: i.category, approximate, demo: !!i.is_demo, selected: i.id === selectedId, finished })}
              eventHandlers={{ click: () => onSelect(i.id), keypress: (e) => { if (e.originalEvent.key === 'Enter') onSelect(i.id); } }}
              keyboard
              title={i.title}
              alt={`${i.category_label ?? i.category}: ${i.title}`}
              zIndexOffset={i.id === selectedId ? 1000 : 0}
            >
              <Tooltip direction="top" offset={[0, -14]}>
                {i.is_demo ? 'DEMO · ' : ''}{i.category_label ?? CATEGORY_STYLE[i.category]?.label}
                {approximate ? ' · approximate area' : ''} · {i.rescue_status}
              </Tooltip>
            </Marker>
          </Fragment>
        );
      })}
      <FlyToSelected incident={selected} />
      <FitToMarkers positioned={positioned} fitKey={fitKey} />
      <ResizeWatcher visible={visible} panelOpen={panelOpen} />
    </MapContainer>
  );
}
