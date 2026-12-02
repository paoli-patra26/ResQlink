export type LayerId = 'incidents' | 'community' | 'adoption' | 'facilities' | 'rescuers' | 'lostFound';

export interface LayerMeta {
  id: LayerId;
  label: string;
  short: string;
  /** Fill colour (palette) — the marker also has a unique SHAPE so colour is never the only cue. */
  fill: string;
  shape: 'drop' | 'square' | 'heart' | 'cross' | 'paw' | 'diamond';
  defaultOn: boolean;
  optional?: boolean;
}

export const MAP_LAYERS: LayerMeta[] = [
  { id: 'incidents', label: 'Animal incidents', short: 'Incidents', fill: '#FFB99F', shape: 'drop', defaultOn: true },
  { id: 'community', label: 'Community help board', short: 'Community', fill: '#F5DE91', shape: 'square', defaultOn: true },
  { id: 'adoption', label: 'Adoption & fostering', short: 'Adoption', fill: '#F2C5D3', shape: 'heart', defaultOn: false },
  { id: 'facilities', label: 'Vets, shelters & facilities', short: 'Facilities', fill: '#B8D2E6', shape: 'cross', defaultOn: true },
  { id: 'rescuers', label: 'Rescuers & volunteers', short: 'Rescuers', fill: '#C7DDAF', shape: 'paw', defaultOn: false },
  { id: 'lostFound', label: 'Lost / Abandoned', short: 'Lost / Abandoned', fill: '#FFE0D1', shape: 'diamond', defaultOn: false, optional: true },
];

export const LAYER_BY_ID = Object.fromEntries(MAP_LAYERS.map((l) => [l.id, l])) as Record<LayerId, LayerMeta>;
