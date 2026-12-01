import { useMemo } from 'react';
import type { LayerId } from '@/config/mapLayers';
import { INCIDENT_STATUS } from '@/config/status';
import type { AdoptionListing, CommunityPost, Facility, Incident, LostFoundListing, Rescuer, Severity } from '@/types/domain';
import { useAdoptions, useCommunityPosts, useFacilities, useIncidents, useLostFound, useRescuers } from '@/services/queries';
import type { Source } from '@/services/source';

export type MapItem =
  | (Base & { layer: 'incidents'; data: Incident })
  | (Base & { layer: 'community'; data: CommunityPost })
  | (Base & { layer: 'adoption'; data: AdoptionListing })
  | (Base & { layer: 'facilities'; data: Facility })
  | (Base & { layer: 'rescuers'; data: Rescuer })
  | (Base & { layer: 'lostFound'; data: LostFoundListing });

interface Base {
  key: string;
  lat: number;
  lng: number;
  approximate: boolean;
  title: string;
  subtitle: string;
  locality: string;
  severity?: Severity;
  searchText: string;
}

export interface MapFilters {
  incidentStatus: 'active' | 'history' | 'all';
  severities: Severity[];
  animals: string[];
  q: string;
}

/** Public viewers see incident locations blurred to ~100 m; rescuers/admins/the reporter see exact points. */
function blur(n: number) {
  return Math.round(n * 1000) / 1000;
}

export function useMapItems(filters: MapFilters, viewer: { canSeeExact: boolean; userId?: string }) {
  const inc = useIncidents({ status: filters.incidentStatus });
  const com = useCommunityPosts();
  const ado = useAdoptions();
  const fac = useFacilities();
  const res = useRescuers();
  const lf = useLostFound();

  const items = useMemo(() => {
    const out: MapItem[] = [];
    for (const i of inc.data?.data ?? []) {
      if (filters.severities.length && (!i.severity || !filters.severities.includes(i.severity))) continue;
      if (filters.animals.length && !filters.animals.includes(i.animalType)) continue;
      const exact = viewer.canSeeExact || i.reporterId === viewer.userId;
      out.push({
        key: `inc:${i.caseId}`,
        layer: 'incidents',
        data: i,
        lat: exact ? i.location.lat : blur(i.location.lat),
        lng: exact ? i.location.lng : blur(i.location.lng),
        approximate: i.location.approximate,
        title: `${INCIDENT_STATUS[i.status].label} · ${i.animalType}`,
        subtitle: i.caseId,
        locality: i.location.locality,
        severity: i.severity,
        searchText: `${i.caseId} ${i.location.locality} ${i.animalType} ${i.category} ${i.description}`,
      });
    }
    for (const p of com.data?.data ?? []) {
      if (!p.location || p.status === 'closed') continue;
      out.push({ key: `com:${p.id}`, layer: 'community', data: p, lat: p.location.lat, lng: p.location.lng, approximate: p.location.approximate, title: p.title, subtitle: p.status, locality: p.location.locality, searchText: `${p.title} ${p.location.locality}` });
    }
    for (const a of ado.data?.data ?? []) {
      if (!a.location || a.status === 'adopted') continue;
      if (filters.animals.length && !filters.animals.includes(a.animalType)) continue;
      out.push({ key: `ado:${a.id}`, layer: 'adoption', data: a, lat: a.location.lat, lng: a.location.lng, approximate: true, title: a.name ?? 'Unnamed', subtitle: `${a.listingType} · ${a.ageLabel}`, locality: a.locality, searchText: `${a.name} ${a.locality} ${a.animalType}` });
    }
    for (const f of fac.data?.data ?? []) {
      out.push({ key: `fac:${f.id}`, layer: 'facilities', data: f, lat: f.location.lat, lng: f.location.lng, approximate: false, title: f.name, subtitle: f.type, locality: f.locality, searchText: `${f.name} ${f.locality} ${f.services.join(' ')}` });
    }
    for (const r of res.data?.data ?? []) {
      out.push({ key: `res:${r.id}`, layer: 'rescuers', data: r, lat: r.area.lat, lng: r.area.lng, approximate: true, title: r.displayName, subtitle: r.availability, locality: r.locality, searchText: `${r.displayName} ${r.locality} ${r.skills.join(' ')}` });
    }
    for (const l of lf.data?.data ?? []) {
      if (l.status !== 'active') continue;
      if (filters.animals.length && !filters.animals.includes(l.animalType)) continue;
      out.push({ key: `lf:${l.id}`, layer: 'lostFound', data: l, lat: l.location.lat, lng: l.location.lng, approximate: true, title: `${l.kind === 'lost' ? 'Lost' : 'Found'}: ${l.name ?? l.colour}`, subtitle: l.animalType, locality: l.location.locality, searchText: `${l.name ?? ''} ${l.colour} ${l.location.locality} ${l.animalType}` });
    }
    const q = filters.q.trim().toLowerCase();
    return q ? out.filter((o) => o.searchText.toLowerCase().includes(q)) : out;
  }, [inc.data, com.data, ado.data, fac.data, res.data, lf.data, filters, viewer.canSeeExact, viewer.userId]);

  const queries = { incidents: inc, community: com, adoption: ado, facilities: fac, rescuers: res, lostFound: lf } as const;
  const loading = Object.values(queries).some((q) => q.isLoading);
  const errors = (Object.entries(queries) as [LayerId, (typeof queries)[LayerId]][]).filter(([, q]) => q.isError).map(([k]) => k);
  const sources = Object.values(queries).map((q) => q.data?.source).filter(Boolean) as Source[];
  const source: Source | undefined = sources.includes('mock') ? 'mock' : sources.length ? 'live' : undefined;
  const refetchAll = () => Object.values(queries).forEach((q) => q.refetch());
  return { items, loading, errors, source, refetchAll };
}
