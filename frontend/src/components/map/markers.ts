import L from 'leaflet';
import { LAYER_BY_ID, type LayerId } from '@/config/mapLayers';
import type { FacilityType, Severity } from '@/types/domain';

const INK = '#35333C';

const SHAPES: Record<string, string> = {
  // 40x48 viewbox, point at bottom centre for pin-like shapes
  drop: '<path d="M20 46C20 46 4 30 4 18a16 16 0 0 1 32 0c0 12-16 28-16 28z"/>',
  square: '<rect x="5" y="5" width="30" height="30" rx="8"/><path d="M15 35l5 9 5-9z"/>',
  heart: '<path d="M20 42S4 31 4 17.5C4 11 9 6 14.5 6c2.6 0 4.6 1.3 5.5 3 0.9-1.7 2.9-3 5.5-3C31 6 36 11 36 17.5 36 31 20 42 20 42z"/>',
  cross: '<rect x="5" y="5" width="30" height="30" rx="15"/><path d="M15 35l5 9 5-9z"/>',
  paw: '<circle cx="20" cy="20" r="15"/><path d="M15 33l5 10 5-10z"/>',
  diamond: '<path d="M20 3l17 17-17 25L3 20z"/>',
};

const GLYPHS: Record<LayerId, string> = {
  incidents: '<path d="M20 11v10" stroke="#35333C" stroke-width="3.2" stroke-linecap="round"/><circle cx="20" cy="26.5" r="2" fill="#35333C"/>',
  community: '<path d="M13 15h14v9h-7l-4 3v-3h-3z" fill="none" stroke="#35333C" stroke-width="2.2" stroke-linejoin="round"/>',
  adoption: '<circle cx="20" cy="18" r="3" fill="#35333C"/>',
  facilities: '<path d="M20 13v14M13 20h14" stroke="#35333C" stroke-width="3.4" stroke-linecap="round"/>',
  rescuers:
    '<g fill="#35333C"><ellipse cx="20" cy="23" rx="4.4" ry="3.8"/><circle cx="14.5" cy="18" r="1.9"/><circle cx="18" cy="14.5" r="1.9"/><circle cx="22" cy="14.5" r="1.9"/><circle cx="25.5" cy="18" r="1.9"/></g>',
  lostFound: '<circle cx="19" cy="19" r="4.5" fill="none" stroke="#35333C" stroke-width="2.2"/><path d="M22.5 22.5l3.5 3.5" stroke="#35333C" stroke-width="2.4" stroke-linecap="round"/>',
};

const FACILITY_VARIANT: Record<FacilityType, { fill: string; glyph: string }> = {
  vet: { fill: '#B8D2E6', glyph: GLYPHS.facilities },
  shelter: { fill: '#C7DDAF', glyph: '<path d="M12 21l8-7 8 7v7H12z" fill="none" stroke="#35333C" stroke-width="2.4" stroke-linejoin="round"/>' },
  ngo: { fill: '#F2C5D3', glyph: '<path d="M20 27s-7-4.5-7-9a3.6 3.6 0 0 1 7-1.2A3.6 3.6 0 0 1 27 18c0 4.5-7 9-7 9z" fill="#35333C"/>' },
  boarding: { fill: '#F5DE91', glyph: '<path d="M13 26v-9h14v9M13 22h14" fill="none" stroke="#35333C" stroke-width="2.4" stroke-linejoin="round"/>' },
};

const SEV_RING: Record<Severity, string> = { critical: '#9A1F18', high: '#6E4700', moderate: '#24496A', low: '#2E5420', unclear: '#6E4700' };
const cache = new Map<string, L.DivIcon>();

export function markerIcon(layer: LayerId, opts: { severity?: Severity; selected?: boolean; dim?: boolean; facilityType?: FacilityType } = {}) {
  const key = `${layer}|${opts.severity ?? ''}|${opts.selected ? 1 : 0}|${opts.dim ? 1 : 0}|${opts.facilityType ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const variant = layer === 'facilities' && opts.facilityType ? FACILITY_VARIANT[opts.facilityType] : null;
  const meta = { ...LAYER_BY_ID[layer], ...(variant ? { fill: variant.fill } : {}) };
  const scale = opts.selected ? 1.25 : 1;
  const w = Math.round(40 * scale);
  const h = Math.round(48 * scale);
  const pulse = opts.severity === 'critical' ? `<span class="rq-pulse" style="background:${SEV_RING.critical}"></span>` : '';
  const ring = opts.severity ? `<circle cx="34" cy="6" r="5.5" fill="${SEV_RING[opts.severity]}" stroke="#fff" stroke-width="2"/>` : '';
  const html = `<div class="rq-pin${opts.selected ? ' is-selected' : ''}${opts.dim ? ' is-dim' : ''}" style="width:${w}px;height:${h}px">${pulse}<svg viewBox="0 0 40 48" width="${w}" height="${h}" aria-hidden="true"><g fill="${meta.fill}" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round">${SHAPES[meta.shape]}</g>${variant ? variant.glyph : GLYPHS[layer]}${ring}</svg></div>`;
  const icon = L.divIcon({ html, className: 'rq-marker', iconSize: [w, h], iconAnchor: [w / 2, h - 2], popupAnchor: [0, -h] });
  cache.set(key, icon);
  return icon;
}

export function clusterIcon(layer: LayerId) {
  return (cluster: { getChildCount(): number }) => {
    const n = cluster.getChildCount();
    const size = n < 10 ? 38 : n < 30 ? 44 : 52;
    return L.divIcon({
      html: `<div class="rq-cluster" style="width:${size}px;height:${size}px;background:${LAYER_BY_ID[layer].fill}">${n}</div>`,
      className: 'rq-marker',
      iconSize: [size, size],
    });
  };
}

/** Inline SVG string of a layer's marker shape for legends and list rows. */
export function markerSvg(layer: LayerId, size = 22) {
  const meta = LAYER_BY_ID[layer];
  return `<svg viewBox="0 0 40 48" width="${size}" height="${(size * 48) / 40}" aria-hidden="true"><g fill="${meta.fill}" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round">${SHAPES[meta.shape]}</g>${GLYPHS[layer]}</svg>`;
}

export function facilityMarkerSvg(type: FacilityType, size = 20) {
  const v = FACILITY_VARIANT[type];
  return `<svg viewBox="0 0 40 48" width="${size}" height="${(size * 48) / 40}" aria-hidden="true"><g fill="${v.fill}" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round">${SHAPES[LAYER_BY_ID.facilities.shape]}</g>${v.glyph}</svg>`;
}
