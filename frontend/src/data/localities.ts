/** Bangalore locality centres for search and approximate placement (until a backend geo endpoint exists). */
export interface Locality {
  name: string;
  lat: number;
  lng: number;
}

export const LOCALITIES: Locality[] = [
  { name: 'Koramangala', lat: 12.9352, lng: 77.6245 },
  { name: 'Indiranagar', lat: 12.9784, lng: 77.6408 },
  { name: 'Jayanagar', lat: 12.925, lng: 77.5938 },
  { name: 'HSR Layout', lat: 12.9116, lng: 77.6474 },
  { name: 'Whitefield', lat: 12.9698, lng: 77.75 },
  { name: 'Malleshwaram', lat: 13.0035, lng: 77.571 },
  { name: 'BTM Layout', lat: 12.9166, lng: 77.6101 },
  { name: 'Electronic City', lat: 12.8452, lng: 77.6602 },
  { name: 'Hebbal', lat: 13.0358, lng: 77.597 },
  { name: 'Yelahanka', lat: 13.1007, lng: 77.5963 },
  { name: 'Marathahalli', lat: 12.9591, lng: 77.6974 },
  { name: 'Banashankari', lat: 12.9255, lng: 77.5468 },
  { name: 'JP Nagar', lat: 12.9063, lng: 77.5857 },
  { name: 'Rajajinagar', lat: 12.991, lng: 77.552 },
  { name: 'Basavanagudi', lat: 12.9406, lng: 77.5738 },
  { name: 'Frazer Town', lat: 12.9967, lng: 77.6142 },
  { name: 'Ulsoor', lat: 12.9817, lng: 77.62 },
  { name: 'Bellandur', lat: 12.926, lng: 77.6762 },
  { name: 'Sarjapur Road', lat: 12.901, lng: 77.686 },
  { name: 'RT Nagar', lat: 13.0213, lng: 77.5946 },
  { name: 'Yeshwanthpur', lat: 13.0285, lng: 77.5409 },
  { name: 'Vijayanagar', lat: 12.9719, lng: 77.537 },
  { name: 'Domlur', lat: 12.9609, lng: 77.6387 },
  { name: 'Shivajinagar', lat: 12.9857, lng: 77.6057 },
  { name: 'MG Road', lat: 12.9756, lng: 77.6066 },
  { name: 'Kengeri', lat: 12.9081, lng: 77.4824 },
  { name: 'Bannerghatta Road', lat: 12.888, lng: 77.597 },
  { name: 'KR Puram', lat: 13.0076, lng: 77.695 },
  // Areas named in imported reports (approximate centres; used only for dashed approximate areas)
  { name: 'Ramamurthy Nagar', lat: 13.012, lng: 77.6778 },
  { name: 'Kasavanahalli', lat: 12.8978, lng: 77.6745 },
  { name: 'Kasturi Nagar', lat: 13.0015, lng: 77.6512 },
  { name: 'Kalyan Nagar', lat: 13.028, lng: 77.64 },
  { name: 'Dasarahalli', lat: 13.0433, lng: 77.5126 },
  { name: 'Begur', lat: 12.8763, lng: 77.6247 },
  { name: 'Hosakote', lat: 13.0707, lng: 77.7982 },
  { name: 'Banaswadi', lat: 13.0104, lng: 77.6482 },
  { name: 'Hennur', lat: 13.0358, lng: 77.6431 },
];

export function searchLocalities(q: string, limit = 6): Locality[] {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  return LOCALITIES.filter((l) => l.name.toLowerCase().includes(s))
    .sort((a, b) => a.name.toLowerCase().indexOf(s) - b.name.toLowerCase().indexOf(s))
    .slice(0, limit);
}

export function nearestLocality(lat: number, lng: number): Locality {
  let best = LOCALITIES[0];
  let bestD = Infinity;
  for (const l of LOCALITIES) {
    const d = (l.lat - lat) ** 2 + (l.lng - lng) ** 2;
    if (d < bestD) {
      bestD = d;
      best = l;
    }
  }
  return best;
}
