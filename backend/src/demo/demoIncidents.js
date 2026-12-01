/**
 * DEMO DATA — SYNTHETIC. NOT REAL INCIDENTS.
 *
 * Invented records with invented coordinates spread across Bengaluru, used only to
 * demonstrate the incident map layer. They are:
 *   - never written to the database (so MCP tools, the AI agent and rescuer
 *     dispatch, which all read `incidents`, can never see them);
 *   - served only from GET /api/demo/incidents when DEMO_DATA_ENABLED=true;
 *   - flagged is_demo: true, with ids starting "demo-" and titles starting "[DEMO]".
 */
import { categoryLabel, subtypeLabel } from '../lib/categories.js';

const ACTIVE = ['Reported', 'Under review', 'Verified', 'Assigned', 'Attending', 'In progress', 'Unknown'];

// [n, category, subtype, animal, medical, status, area, lat, lng, precision, radius_m, daysAgo, description]
const RAW = [
  [1, 'medical_attention', null, 'Dog', 'Yes', 'Reported', 'Koramangala', 12.9352, 77.6245, 'Exact', null, 0, 'Synthetic demo: dog limping badly near a bus stop, appears unable to put weight on its back leg.'],
  [2, 'medical_attention', null, 'Cat', 'Yes', 'Under review', 'Indiranagar', 12.9784, 77.6408, 'Approximate', 800, 1, 'Synthetic demo: kitten with an eye infection seen around a residential lane.'],
  [3, 'medical_attention', null, 'Cow', 'Yes', 'Assigned', 'Whitefield', 12.9698, 77.75, 'Exact', null, 1, 'Synthetic demo: cow with a wound on its leg standing by the main road.'],
  [4, 'medical_attention', null, 'Dog', 'Unsure', 'Attending', 'Jayanagar', 12.925, 77.5938, 'Approximate', 1200, 2, 'Synthetic demo: dog lying in the same spot for two days, not eating.'],
  [5, 'medical_attention', null, 'Bird (kite)', 'Yes', 'Rescued', 'Malleshwaram', 13.0035, 77.571, 'Exact', null, 4, 'Synthetic demo: kite tangled in kite string on a tree branch.'],
  [6, 'medical_attention', null, 'Dog', 'Yes', 'In progress', 'Electronic City', 12.8452, 77.6602, 'Exact', null, 2, 'Synthetic demo: hit-and-run, dog moved to the roadside by passers-by.'],
  [7, 'suspected_cruelty', null, 'Dog', 'Unsure', 'Reported', 'Hebbal', 13.0358, 77.597, 'Approximate', 1500, 0, 'Synthetic demo: dogs kept chained without shade or water on a terrace.'],
  [8, 'suspected_cruelty', null, 'Cat', 'No', 'Verified', 'Rajajinagar', 12.991, 77.5525, 'Exact', null, 3, 'Synthetic demo: reports of cats being chased away with sticks near a market.'],
  [9, 'suspected_cruelty', null, 'Horse', 'Yes', 'Under review', 'Basavanagudi', 12.9406, 77.5738, 'Approximate', 700, 1, 'Synthetic demo: cart horse appears underweight and overworked.'],
  [10, 'suspected_cruelty', null, 'Dog', 'Unsure', 'Closed', 'JP Nagar', 12.9063, 77.5857, 'Exact', null, 9, 'Synthetic demo: complaint about a dog being beaten; checked and closed.'],
  [11, 'abandonment_lost_found', 'abandonment', 'Dog (puppies)', 'Unsure', 'Reported', 'Yelahanka', 13.1005, 77.5963, 'Exact', null, 0, 'Synthetic demo: box of four puppies left outside a temple gate.'],
  [12, 'abandonment_lost_found', 'abandonment', 'Rabbit', 'No', 'Verified', 'Banashankari', 12.9255, 77.5468, 'Approximate', 900, 2, 'Synthetic demo: pet rabbit left in a park in its cage.'],
  [13, 'abandonment_lost_found', 'lost', 'Dog (beagle)', 'No', 'Reported', 'HSR Layout', 12.9116, 77.6474, 'Approximate', 1000, 1, 'Synthetic demo: lost beagle with a red collar, last seen near a park.'],
  [14, 'abandonment_lost_found', 'lost', 'Cat', 'No', 'Rescued', 'Bellandur', 12.9304, 77.6784, 'Exact', null, 6, 'Synthetic demo: indoor cat escaped from an apartment; reunited with owner.'],
  [15, 'abandonment_lost_found', 'found', 'Dog', 'No', 'Reported', 'Marathahalli', 12.9569, 77.7011, 'Exact', null, 1, 'Synthetic demo: friendly collared dog found wandering, looking for its owner.'],
  [16, 'abandonment_lost_found', 'found', 'Parrot', 'Unsure', 'Under review', 'Kengeri', 12.9081, 77.4826, 'Approximate', 1200, 3, 'Synthetic demo: pet parrot landed on a balcony, cannot fly well.'],
  // Two demo records WITHOUT a location, to show the list handles unlocated incidents.
  [17, 'medical_attention', null, 'Dog', 'Yes', 'Reported', null, null, null, 'Unknown', null, 0, 'Synthetic demo: injured dog reported without any location details.'],
  [18, 'abandonment_lost_found', 'lost', 'Cat', 'No', 'Reported', null, null, null, 'Unknown', null, 2, 'Synthetic demo: lost cat, reporter did not share where.'],
];

const DAY = 86_400_000;

/** Same shape as the public incident object, plus is_demo. Computed once per call (relative dates). */
export function demoIncidents(now = Date.now()) {
  return RAW.map(([n, category, subtype, animal, medical, status, area, lat, lng, precision, radius, daysAgo, description]) => {
    const reported = new Date(now - daysAgo * DAY - n * 37 * 60_000);
    const pos = lat == null ? null : {
      kind: precision === 'Exact' ? 'exact' : 'approximate',
      latitude: lat, longitude: lng, radius_m: radius, source: 'synthetic_demo',
    };
    return {
      id: `demo-${String(n).padStart(3, '0')}`,
      is_demo: true,
      data_label: 'DEMO DATA — synthetic record, not a real incident',
      title: `[DEMO] ${categoryLabel(category)}${subtype ? ` (${subtypeLabel(subtype)})` : ''} – ${animal}${area ? `, ${area}` : ''}`,
      category,
      category_label: categoryLabel(category),
      incident_subtype: subtype,
      incident_subtype_label: subtypeLabel(subtype),
      sub_category: null,
      description,
      animal_type: animal,
      breed_or_appearance: null,
      animal_count: 1,
      injury_or_condition: null,
      medical_attention_required: medical,
      location_text: area ? `${area} (synthetic demo location)` : null,
      area_locality: area,
      city: 'Bengaluru',
      latitude: lat,
      longitude: lng,
      location_precision: precision,
      location_uncertainty_m: radius,
      location_coarsened: false,
      incident_date: reported.toISOString().slice(0, 10),
      incident_time: null,
      reported_at: reported.toISOString(),
      reporter_type: 'Community member',
      additional_information: null,
      rescue_status: status,
      verification_status: ['Verified', 'Assigned', 'Attending', 'In progress', 'Rescued', 'Closed'].includes(status) ? 'Verified' : 'Unverified',
      completeness_status: area ? 'Sufficient' : 'Insufficient',
      missing_information: area ? [] : ['location'],
      is_active: ACTIVE.includes(status),
      is_own_report: false,
      photo_count: 0,
      map_position: pos,
      location_display: pos?.kind ?? 'unlocated',
      created_at: reported.toISOString(),
      updated_at: reported.toISOString(),
    };
  });
}
