import { z } from 'zod';

/** The three shared incident categories (one incidents table). */
export const CATEGORIES = ['medical_attention', 'suspected_cruelty', 'abandonment_lost_found'];
export const CATEGORY_LABELS = {
  medical_attention: 'Medical attention',
  suspected_cruelty: 'Suspected cruelty',
  abandonment_lost_found: 'Abandonment / Lost & found',
};

/** Optional distinction inside abandonment_lost_found only. */
export const SUBTYPES = ['abandonment', 'lost', 'found'];
export const SUBTYPE_LABELS = { abandonment: 'Abandonment', lost: 'Lost', found: 'Found' };

/**
 * Older labels (API v1, importer, MCP clients) still accepted as input.
 * Value: [category, subtype implied by the label or null].
 */
const ALIASES = {
  medical_attention: ['medical_attention', null],
  'medical attention': ['medical_attention', null],
  medical: ['medical_attention', null],
  suspected_cruelty: ['suspected_cruelty', null],
  'suspected cruelty': ['suspected_cruelty', null],
  cruelty: ['suspected_cruelty', null],
  abandonment_lost_found: ['abandonment_lost_found', null],
  'abandonment / lost & found': ['abandonment_lost_found', null],
  'abandonment/lost & found': ['abandonment_lost_found', null],
  'abandonment / lost and found': ['abandonment_lost_found', null],
  'lost and found': ['abandonment_lost_found', null],
  'lost & found': ['abandonment_lost_found', null],
  abandonment: ['abandonment_lost_found', 'abandonment'],
  abandoned: ['abandonment_lost_found', 'abandonment'],
  lost: ['abandonment_lost_found', 'lost'],
  found: ['abandonment_lost_found', 'found'],
};

/** Legacy display labels, kept so existing MCP clients don't break. */
export const LEGACY_CATEGORY_LABELS = ['Medical attention', 'Suspected cruelty', 'Abandonment', 'Lost and found'];

/** Returns { category, subtype } or null if unrecognised. */
export function normalizeCategory(v) {
  if (v == null) return null;
  const hit = ALIASES[String(v).trim().toLowerCase().replace(/\s+/g, ' ')];
  return hit ? { category: hit[0], subtype: hit[1] } : null;
}

export const categoryLabel = (c) => CATEGORY_LABELS[c] ?? c;
export const subtypeLabel = (s) => (s ? SUBTYPE_LABELS[s] ?? s : null);

/** zod: accepts a code or a legacy label → { category, subtype }. */
export const categoryInput = z.string().max(60).transform((v, ctx) => {
  const n = normalizeCategory(v);
  if (!n) {
    ctx.addIssue({ code: 'custom', message: `category must be one of: ${CATEGORIES.join(', ')}` });
    return z.NEVER;
  }
  return n;
});

/** Resolve category + explicit subtype; a subtype is only valid for abandonment_lost_found. */
export function resolveCategory(cat, explicitSubtype) {
  const subtype = explicitSubtype ?? cat.subtype ?? null;
  if (subtype && cat.category !== 'abandonment_lost_found') {
    return { error: 'incident_subtype is only allowed for category abandonment_lost_found' };
  }
  return { category: cat.category, incident_subtype: subtype };
}
