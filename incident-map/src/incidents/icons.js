import L from 'leaflet';
import { CATEGORY_STYLE } from './constants.js';

const GLYPHS = {
  cross: '<path d="M13 7h6v6h6v6h-6v6h-6v-6H7v-6h6z" fill="#fff"/>',
  alert: '<path d="M14.2 7h3.6l-.6 12h-2.4z" fill="#fff"/><circle cx="16" cy="23.5" r="2" fill="#fff"/>',
  search: '<circle cx="14.5" cy="14.5" r="5" fill="none" stroke="#fff" stroke-width="2.6"/><path d="M18.2 18.2l5 5" stroke="#fff" stroke-width="3" stroke-linecap="round"/>',
};

function shapeSvg(shape, color, dashed) {
  const stroke = dashed ? 'stroke="#fff" stroke-width="2.5" stroke-dasharray="3 2.5"' : 'stroke="#fff" stroke-width="2.5"';
  if (shape === 'diamond') return `<rect x="6" y="6" width="20" height="20" rx="3" transform="rotate(45 16 16)" fill="${color}" ${stroke}/>`;
  if (shape === 'square') return `<rect x="4" y="4" width="24" height="24" rx="5" fill="${color}" ${stroke}/>`;
  return `<circle cx="16" cy="16" r="13" fill="${color}" ${stroke}/>`;
}

const cache = new Map();

/**
 * Category marker. Shape + glyph + colour differ per category; approximate
 * positions get a dashed outline; demo records get a "DEMO" tag.
 */
export function incidentIcon({ category, approximate, demo, selected, finished }) {
  const key = [category, approximate, demo, selected, finished].join('|');
  if (cache.has(key)) return cache.get(key);
  const s = CATEGORY_STYLE[category] ?? { color: '#455a64', shape: 'circle', glyph: 'alert' };
  const size = selected ? 40 : 32;
  const html = `
    <div class="rq-marker${selected ? ' is-selected' : ''}${finished ? ' is-finished' : ''}" style="width:${size}px;height:${size}px">
      <svg viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true">
        ${shapeSvg(s.shape, s.color, approximate)}${GLYPHS[s.glyph]}
      </svg>
      ${demo ? '<span class="rq-marker-demo">DEMO</span>' : ''}
    </div>`;
  const icon = L.divIcon({ html, className: 'rq-marker-wrap', iconSize: [size, size], iconAnchor: [size / 2, size / 2], popupAnchor: [0, -size / 2] });
  cache.set(key, icon);
  return icon;
}

/** Same symbol as inline SVG for the legend and list (keeps map and list consistent). */
export function categorySymbolSvg(category, size = 18, approximate = false) {
  const s = CATEGORY_STYLE[category] ?? { color: '#455a64', shape: 'circle', glyph: 'alert' };
  return `<svg viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true">${shapeSvg(s.shape, s.color, approximate)}${GLYPHS[s.glyph]}</svg>`;
}
