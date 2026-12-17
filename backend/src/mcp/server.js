import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { checkLimit } from '../lib/toolLimiter.js';
import { LEGACY_CATEGORY_LABELS, SUBTYPES } from '../lib/categories.js';
import { CATEGORIES, RESCUE_STATUSES, createIncident, getIncident, getIncidentRow, updateIncidentStatus, verifyIncident } from '../services/incidents.js';
import { SKILLS, findEligibleRescuers } from '../services/rescuers.js';
import { findNearbyFacilities } from '../services/facilities.js';
import { HELP_TYPES, acceptAssignment, notifyEligibleRescuers } from '../services/assignments.js';
import { listListings } from '../services/adoptions.js';
import { POST_TYPES, findCommunitySupport } from '../services/community.js';
import { badRequest } from '../lib/errors.js';
import { afterIncidentCreated } from '../services/afterCreate.js';

/**
 * Builds an MCP server bound to ONE authenticated actor (a user via MCP API key,
 * or the internal coordination agent). Every tool delegates to the same service
 * layer as the REST API, so authorisation, validation, rate limits and audit
 * logging cannot be bypassed through MCP.
 */
export function createMcpServer(actor) {
  const server = new McpServer({ name: 'resqlink', version: '0.1.0' });
  const who = actor.userId ?? `${actor.role}:${actor.channel}`;

  const tool = (name, { description, input, readOnly = false, destructive = false, limit }, fn) => {
    server.registerTool(
      name,
      {
        description,
        inputSchema: input,
        annotations: { readOnlyHint: readOnly, destructiveHint: destructive, openWorldHint: false },
      },
      async (args) => {
        try {
          if (limit) checkLimit(`${who}:${name}`, limit[0], limit[1]);
          const result = await fn(args ?? {});
          return {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            structuredContent: result,
          };
        } catch (e) {
          const error = { code: e.code ?? 'INTERNAL_ERROR', message: e.status ? e.message : 'Tool failed', details: e.details };
          if (!e.status) console.error(`[mcp] ${name} failed`, e);
          if (e.status === 403) await audit(actor, 'mcp.denied', 'tool', name, { message: e.message });
          return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error }) }], structuredContent: { error } };
        }
      },
    );
  };

  // Account ids are internal; tool callers (including the LLM) don't need them.
  const stripIds = (r) => ({ ...r, results: r.results.map(({ user_id, ...x }) => x) });

  async function coordsFrom(args) {
    if (args.incident_id) {
      const inc = await getIncidentRow(args.incident_id);
      if (inc.latitude == null) {
        return { missing: true, message: 'Incident has no coordinates; proximity search is not possible. Location is ' + (inc.location_precision === 'Approximate' ? `approximate ("${inc.area_locality ?? inc.location_text}")` : 'unknown') + '.' };
      }
      return { latitude: inc.latitude, longitude: inc.longitude };
    }
    if (args.latitude == null || args.longitude == null) throw badRequest('Provide incident_id or latitude+longitude');
    return { latitude: args.latitude, longitude: args.longitude };
  }

  const point = {
    incident_id: z.string().uuid().optional().describe('Use the incident\'s stored coordinates'),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    radius_km: z.number().min(0.5).max(100).optional().describe('Fixed radius. Omit to auto-expand (e.g. 5 → 10 → 25 km)'),
  };

  tool('create_incident', {
    description: 'Report an animal incident. Saved to the ResQLink database as Reported/Unverified. Never invent coordinates: omit latitude/longitude if unknown.',
    input: {
      // Codes are preferred; the old labels are still accepted so existing clients keep working.
      category: z.enum([...CATEGORIES, ...LEGACY_CATEGORY_LABELS]),
      incident_subtype: z.enum(SUBTYPES).optional().describe('Only for abandonment_lost_found: abandonment | lost | found'),
      description: z.string().min(5).max(5000),
      animal_type: z.string().max(60).optional(),
      animal_count: z.number().int().min(1).max(500).optional(),
      medical_attention_required: z.enum(['Yes', 'No', 'Unsure']).optional(),
      location_text: z.string().max(500).optional(),
      area_locality: z.string().max(120).optional(),
      latitude: z.number().min(-90).max(90).optional(),
      longitude: z.number().min(-180).max(180).optional(),
      additional_information: z.string().max(3000).optional(),
    },
    limit: [10, 3600_000],
  }, async (a) => {
    const inc = await createIncident(actor, a);
    await afterIncidentCreated(inc, actor);
    return { incident_id: inc.id, category: inc.category, incident_subtype: inc.incident_subtype, rescue_status: inc.rescue_status, verification_status: inc.verification_status, location_precision: inc.location_precision, missing_information: inc.missing_information };
  });

  tool('get_incident', {
    description: 'Get an incident\'s details visible to the caller (operators see assignments and history).',
    input: { incident_id: z.string().uuid() }, readOnly: true,
  }, async (a) => getIncident(actor, a.incident_id));

  tool('find_nearby_rescuers', {
    description: 'Find VERIFIED, AVAILABLE rescuers with free capacity near an incident or point, filtered by skill, distance and each rescuer\'s own service radius. Operators only.',
    input: { ...point, skills: z.array(z.enum(SKILLS)).optional(), limit: z.number().int().min(1).max(50).optional() },
    readOnly: true,
  }, async (a) => {
    const c = await coordsFrom(a);
    if (c.missing) return { results: [], reason: 'NO_COORDINATES', message: c.message };
    return stripIds(await findEligibleRescuers(actor, { ...c, skills: a.skills ?? [], radius_km: a.radius_km, limit: a.limit ?? 10 }));
  });

  tool('find_available_volunteers', {
    description: 'Find available verified volunteers for support tasks (transport, feeding, fostering) near an incident or point.',
    input: { ...point, task: z.enum(['transport', 'feeding', 'fostering', 'general']).default('general') },
    readOnly: true,
  }, async (a) => {
    const c = await coordsFrom(a);
    if (c.missing) return { results: [], reason: 'NO_COORDINATES', message: c.message };
    const skills = { transport: ['transport'], feeding: ['feeding'], fostering: ['fostering'], general: [] }[a.task];
    return stripIds(await findEligibleRescuers(actor, { ...c, skills, radius_km: a.radius_km, limit: 10 }));
  });

  tool('find_nearby_vets', {
    description: 'Find veterinary clinics (and optionally other facilities) near an incident or point. Facilities without stored coordinates cannot be ranked by distance and are not returned.',
    input: {
      ...point,
      facility_types: z.array(z.enum(['Veterinary Clinic', 'Animal Shelter', 'Boarding Facility', 'Rescue Organisation', 'NGO', 'Rescue Center', 'ABC / Sterilization Center', 'Other'])).optional(),
      emergency_only: z.boolean().optional(),
    },
    readOnly: true,
  }, async (a) => {
    const c = await coordsFrom(a);
    if (c.missing) return { results: [], reason: 'NO_COORDINATES', message: c.message };
    const r = await findNearbyFacilities(actor, { ...c, facility_types: a.facility_types ?? ['Veterinary Clinic'], radius_km: a.radius_km, limit: 10 });
    if (a.emergency_only) r.results = r.results.filter((f) => f.emergency_24x7);
    return r;
  });

  tool('notify_eligible_rescuers', {
    description: 'Create assignment offers and in-app notifications (delivered by Supabase Realtime) for eligible rescuers near an incident. Capped per incident. Returns exactly what was stored — report "notified: 0" honestly.',
    input: {
      incident_id: z.string().uuid(),
      help_types: z.array(z.enum(HELP_TYPES)).optional(),
      skills: z.array(z.enum(SKILLS)).optional(),
      radius_km: z.number().min(0.5).max(100).optional(),
      message: z.string().max(500).optional(),
    },
    limit: [10, 600_000],
  }, async (a) => notifyEligibleRescuers(actor, { ...a, help_types: a.help_types ?? [] }));

  tool('accept_rescue_assignment', {
    description: 'Accept an assignment offered to YOU (verified rescuers only). Atomic: if another rescuer already accepted, returns ALREADY_ASSIGNED.',
    input: { assignment_id: z.string().uuid() }, destructive: false,
    limit: [20, 600_000],
  }, async (a) => acceptAssignment(actor, a.assignment_id));

  tool('update_incident_status', {
    description: 'Update rescue status. Assigned rescuer: Attending / In progress / Rescued. Admin: any. Every change is recorded in history and the audit log.',
    input: { incident_id: z.string().uuid(), rescue_status: z.enum(RESCUE_STATUSES), note: z.string().max(1000).optional() },
    limit: [30, 600_000],
  }, async (a) => {
    const r = await updateIncidentStatus(actor, a.incident_id, a);
    return { incident_id: r.id, rescue_status: r.rescue_status };
  });

  tool('verify_incident', {
    description: 'Human verification of a report (verified rescuers / admins; not your own report). Separate from rescue status and from AI urgency.',
    input: { incident_id: z.string().uuid(), verification_status: z.enum(['Reviewed', 'Verified', 'Flagged', 'Rejected']), note: z.string().max(1000).optional() },
    limit: [30, 600_000],
  }, async (a) => {
    const r = await verifyIncident(actor, a.incident_id, a);
    return { incident_id: r.id, verification_status: r.verification_status };
  });

  tool('find_adoption_listings', {
    description: 'Browse public adoption / fostering / rehoming listings. Applications go through the team\'s Google Form (application.url); nothing is applied for inside ResQLink.',
    input: {
      listing_type: z.enum(['Adoption', 'Fostering', 'Rehoming']).optional(),
      species: z.string().max(40).optional(),
      locality: z.string().max(80).optional(),
      limit: z.number().int().min(1).max(50).optional(),
    },
    readOnly: true,
  }, async (a) => {
    const r = await listListings(actor, { listing_type: a.listing_type, species: a.species, locality: a.locality, page_size: a.limit ?? 10 });
    return { total: r.total, results: r.data.map(({ photos, ...l }) => ({ ...l, photo_count: photos.length })) };
  });

  tool('find_community_support', {
    description: 'Find open Community Help Board posts (blood donors, transport, feeding, supplies...).',
    input: {
      post_types: z.array(z.enum(Object.keys(POST_TYPES))).optional(),
      locality: z.string().max(80).optional(),
      limit: z.number().int().min(1).max(50).optional(),
    },
    readOnly: true,
  }, async (a) => findCommunitySupport(actor, { post_types: a.post_types ?? [], locality: a.locality, limit: a.limit ?? 10 }));

  return server;
}

/** Tool names the internal AI agent is allowed to see. Privileged human actions are excluded. */
export const AGENT_TOOLS = ['get_incident', 'find_nearby_rescuers', 'find_available_volunteers', 'find_nearby_vets', 'find_community_support', 'notify_eligible_rescuers'];
