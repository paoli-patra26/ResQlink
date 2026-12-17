import { z } from 'zod';
import { badRequest } from './errors.js';

/** Strip control chars and HTML angle brackets from free text; React escapes too, this is defence in depth. */
export function cleanText(s) {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[<>]/g, '')
    .trim();
}

export const text = (max) => z.string().max(max).transform(cleanText);
export const optText = (max) => text(max).optional().nullable();
export const uuid = z.string().uuid();
export const lat = z.number().gte(-90).lte(90);
export const lng = z.number().gte(-180).lte(180);
export const precision = z.enum(['Exact', 'Approximate', 'Unknown']);

export function parse(schema, input) {
  const r = schema.safeParse(input);
  if (!r.success) {
    throw badRequest(
      'Invalid input',
      r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    );
  }
  return r.data;
}

/** Common list query params. */
export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
});

export function range({ page, page_size }) {
  const from = (page - 1) * page_size;
  return [from, from + page_size - 1];
}

/** Coordinates must come as a pair; never fabricated. */
export function coordsRefinement(obj, ctx) {
  const hasLat = obj.latitude !== undefined && obj.latitude !== null;
  const hasLng = obj.longitude !== undefined && obj.longitude !== null;
  if (hasLat !== hasLng) {
    ctx.addIssue({ code: 'custom', path: ['latitude'], message: 'latitude and longitude must be provided together' });
  }
}

/** Query flags: "true"/"false"/"1"/"0" or a real boolean (MCP). z.coerce.boolean() would turn "false" into true. */
export const boolParam = z.union([z.boolean(), z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1')]);
