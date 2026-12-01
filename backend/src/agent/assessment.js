import { categoryLabel, normalizeCategory, subtypeLabel } from '../lib/categories.js';

// The structured assessment schema and prompt live in ./vision/ (schema.js, prompt.js).

/** Fields sent to the model: no reporter identity or contact details. */
export function reportForModel(inc) {
  return {
    category_selected_by_reporter: inc.category,
    category_label: categoryLabel(inc.category),
    subtype: subtypeLabel(inc.incident_subtype),
    description: inc.description,
    animal_type: inc.species,
    animal_count: inc.animal_count,
    medical_attention_required_reporter: inc.medical_attention_required,
    location_text: inc.location_is_sensitive ? inc.area_locality : inc.location_text,
    area_locality: inc.area_locality,
    has_coordinates: inc.latitude != null,
    location_precision: inc.location_precision,
    incident_date: inc.incident_date,
    incident_time: inc.incident_time,
    additional_information: inc.additional_information,
  };
}

/**
 * Rule-based fallback used ONLY when the AI provider is unavailable. Clearly
 * labelled as non-AI; it maps reporter-provided fields to help types so that
 * matching can still run, and always requires human review.
 */
export function ruleBasedHelpTypes(inc) {
  const h = new Set();
  // Accepts current codes and legacy labels.
  const n = normalizeCategory(inc.category) ?? { category: inc.category, subtype: null };
  const sub = inc.incident_subtype ?? n.subtype;
  if (inc.medical_attention_required === 'Yes' || n.category === 'medical_attention') {
    h.add('medical_rescuer'); h.add('veterinary_clinic'); h.add('transport');
  }
  if (n.category === 'suspected_cruelty') h.add('cruelty_response');
  if (n.category === 'abandonment_lost_found') {
    if (sub !== 'lost' && sub !== 'found') { h.add('animal_rescuer'); h.add('shelter'); }
    if (sub !== 'abandonment') { h.add('lost_and_found'); h.add('community_support'); }
  }
  if (!h.size) h.add('animal_rescuer');
  return [...h];
}
