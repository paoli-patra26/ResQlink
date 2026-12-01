// Fallback labels; /api/meta is the source of truth when it loads.
export const CATEGORY_ORDER = ['medical_attention', 'suspected_cruelty', 'abandonment_lost_found'];

export const CATEGORY_STYLE = {
  medical_attention: { label: 'Medical attention', short: 'Medical', color: '#c62828', shape: 'circle', glyph: 'cross' },
  suspected_cruelty: { label: 'Suspected cruelty', short: 'Cruelty', color: '#6a1b9a', shape: 'diamond', glyph: 'alert' },
  abandonment_lost_found: { label: 'Abandonment / Lost & found', short: 'Abandoned / Lost / Found', color: '#b26a00', shape: 'square', glyph: 'search' },
};

export const SUBTYPE_LABELS = { abandonment: 'Abandonment', lost: 'Lost', found: 'Found' };

export const RESCUE_STATUSES = ['Reported', 'Under review', 'Verified', 'Assigned', 'Attending', 'In progress', 'Rescued', 'Closed', 'Unknown'];
/** Hidden by default ("hide rescued incidents"). */
export const FINISHED_STATUSES = ['Rescued', 'Closed'];
export const DEFAULT_STATUSES = RESCUE_STATUSES.filter((s) => !FINISHED_STATUSES.includes(s));

export const LOCATION_KINDS = {
  exact: { label: 'Exact location', short: 'Exact' },
  approximate: { label: 'Approximate area', short: 'Approximate' },
  unlocated: { label: 'Location unknown — not on map', short: 'Not on map' },
};

export const POSITION_SOURCE_TEXT = {
  reported_coordinates: 'Coordinates from the report',
  reported_coordinates_rounded_for_privacy: 'Rounded to about 1 km to protect a private location',
  verified_locality_centre: 'Centre of the reported locality (verified reference point), not the exact spot',
  synthetic_demo: 'Synthetic demo location (not real)',
};

export const BENGALURU = [12.9716, 77.5946];
