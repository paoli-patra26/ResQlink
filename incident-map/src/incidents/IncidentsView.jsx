import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchAllIncidents, fetchDemoIncidents, fetchMeta } from './api.js';
import { CATEGORY_ORDER, CATEGORY_STYLE, DEFAULT_STATUSES, FINISHED_STATUSES, LOCATION_KINDS, SUBTYPE_LABELS } from './constants.js';
import IncidentMap from './IncidentMap.jsx';
import IncidentList from './IncidentList.jsx';
import IncidentDetail from './IncidentDetail.jsx';
import IncidentFilters from './IncidentFilters.jsx';
import { categorySymbolSvg } from './icons.js';
import './incidents.css';

const initialFilters = () => ({
  categories: new Set(CATEGORY_ORDER),
  subtypes: new Set([...Object.keys(SUBTYPE_LABELS), 'none']),
  statuses: new Set(DEFAULT_STATUSES), // rescued + closed hidden by default
  locations: new Set(Object.keys(LOCATION_KINDS)),
});

function matches(i, f, skip) {
  if (skip !== 'category') {
    if (!f.categories.has(i.category)) return false;
    if (i.category === 'abandonment_lost_found' && !f.subtypes.has(i.incident_subtype ?? 'none')) return false;
  }
  if (!f.statuses.has(i.rescue_status)) return false;
  if (skip !== 'location' && !f.locations.has(i.location_display)) return false;
  return true;
}

/**
 * Layer 1: animal incidents. Map + list + detail panel.
 * Props:
 *   getAccessToken?: () => string | Promise<string>   signed-in users see more (photos, history)
 *   enableDemoToggle?: boolean                       show the demo-data switch when the backend offers it (default true)
 */
export default function IncidentsView({ getAccessToken, enableDemoToggle = true }) {
  const [labels, setLabels] = useState({ categories: {}, subtypes: {} });
  const [demoAvailable, setDemoAvailable] = useState(false);
  const [real, setReal] = useState({ state: 'loading', data: [], error: null });
  const [demo, setDemo] = useState({ state: 'idle', data: [], error: null });
  const [showDemo, setShowDemo] = useState(false);
  const [filters, setFilters] = useState(initialFilters);
  const [selectedId, setSelectedId] = useState(null);
  const [mobileTab, setMobileTab] = useState('map');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const needAll = FINISHED_STATUSES.some((s) => filters.statuses.has(s));
  const scope = needAll ? 'all' : 'active';

  useEffect(() => {
    const ctrl = new AbortController();
    fetchMeta({ signal: ctrl.signal })
      .then((m) => {
        setLabels({ categories: m.incident_category_labels ?? {}, subtypes: m.incident_subtype_labels ?? {} });
        setDemoAvailable(enableDemoToggle && !!m.demo_data_enabled);
      })
      .catch(() => {}); // labels have local fallbacks
    return () => ctrl.abort();
  }, [enableDemoToggle, reloadKey]);

  useEffect(() => {
    const ctrl = new AbortController();
    setReal((r) => ({ ...r, state: 'loading', error: null }));
    fetchAllIncidents({ scope, getAccessToken, signal: ctrl.signal })
      .then((r) => setReal({ state: 'ok', data: r.data, error: null, truncated: r.truncated }))
      .catch((e) => { if (e.name !== 'AbortError') setReal({ state: 'error', data: [], error: e.message }); });
    return () => ctrl.abort();
  }, [scope, getAccessToken, reloadKey]);

  useEffect(() => {
    if (!showDemo || demo.state === 'ok' || demo.state === 'loading') return;
    setDemo({ state: 'loading', data: [], error: null });
    fetchDemoIncidents()
      .then((r) => setDemo({ state: 'ok', data: r.data.map((d) => ({ ...d, is_demo: true })), error: null }))
      .catch((e) => setDemo({ state: 'error', data: [], error: e.message }));
  }, [showDemo, demo.state]);

  const all = useMemo(
    () => [...real.data, ...(showDemo ? demo.data : [])],
    [real.data, demo.data, showDemo],
  );
  const visible = useMemo(() => all.filter((i) => matches(i, filters)), [all, filters]);
  const counts = useMemo(() => {
    const byCategory = {};
    const byLocation = {};
    for (const i of all) {
      if (matches(i, filters, 'category')) byCategory[i.category] = (byCategory[i.category] ?? 0) + 1;
      if (matches(i, filters, 'location')) byLocation[i.location_display] = (byLocation[i.location_display] ?? 0) + 1;
    }
    return { byCategory, byLocation };
  }, [all, filters]);

  const onMap = visible.filter((i) => i.map_position).length;
  const offMap = visible.length - onMap;
  const selected = all.find((i) => i.id === selectedId) ?? null;

  // Deselect if the selected record is filtered out.
  useEffect(() => {
    if (selectedId && !visible.some((i) => i.id === selectedId)) setSelectedId(null);
  }, [visible, selectedId]);

  const select = useCallback((id) => {
    setSelectedId(id);
    const rec = all.find((i) => i.id === id);
    if (rec?.map_position) setMobileTab('map');
  }, [all]);

  const loading = real.state === 'loading' || (showDemo && demo.state === 'loading');

  return (
    <div className={`rq-incidents tab-${mobileTab}${selected ? ' has-detail' : ''}`}>
      <div className="rq-toolbar">
        <div className="rq-summary" aria-live="polite">
          {loading ? <span className="rq-spinner" aria-hidden="true" /> : null}
          {real.state === 'error' ? null : (
            <span>
              <strong>{visible.length}</strong> incident{visible.length === 1 ? '' : 's'} · {onMap} on map · {offMap} not on map
              {showDemo ? <span className="rq-badge rq-badge-demo">incl. DEMO</span> : null}
            </span>
          )}
        </div>
        <div className="rq-toolbar-actions">
          <button type="button" className={`rq-btn rq-filters-btn${filtersOpen ? ' is-active' : ''}`} aria-expanded={filtersOpen} onClick={() => { setFiltersOpen((v) => !v); setMobileTab('list'); }}>
            Filters
          </button>
          <div className="rq-tabs" role="tablist" aria-label="View">
            <button type="button" role="tab" aria-selected={mobileTab === 'map'} onClick={() => setMobileTab('map')}>Map</button>
            <button type="button" role="tab" aria-selected={mobileTab === 'list'} onClick={() => setMobileTab('list')}>List ({visible.length})</button>
          </div>
        </div>
      </div>

      <div className={`rq-sidebar${filtersOpen ? ' filters-open' : ''}`}>
        <div className="rq-filters-wrap">
          <IncidentFilters
            filters={filters} setFilters={setFilters} labels={labels} counts={counts}
            demoAvailable={demoAvailable} showDemo={showDemo} setShowDemo={setShowDemo}
          />
          <div className="rq-legend" aria-label="Map legend">
            {CATEGORY_ORDER.map((c) => (
              <span key={c}><span dangerouslySetInnerHTML={{ __html: categorySymbolSvg(c, 16) }} /> {labels.categories[c] ?? CATEGORY_STYLE[c].short}</span>
            ))}
            <span><span className="rq-legend-dashed" /> Dashed = approximate area</span>
          </div>
        </div>
        <div className="rq-list-wrap">
          {real.state === 'error' ? (
            <div className="rq-callout rq-callout-error" role="alert">
              <p><strong>Couldn’t load incidents.</strong> {real.error}</p>
              <button type="button" className="rq-btn" onClick={() => setReloadKey((k) => k + 1)}>Try again</button>
            </div>
          ) : null}
          {showDemo && demo.state === 'error' ? <p className="rq-callout rq-callout-error" role="alert">Demo data unavailable: {demo.error}</p> : null}
          {real.truncated ? <p className="rq-callout">Showing the first 2,000 incidents.</p> : null}
          {real.state === 'loading' && !real.data.length ? (
            <ul className="rq-list rq-skeleton" aria-hidden="true">{[0, 1, 2, 3].map((n) => <li key={n} />)}</ul>
          ) : real.state !== 'error' ? (
            all.length === 0 && real.state === 'ok' ? (
              <p className="rq-empty">No incidents reported yet{scope === 'active' ? ' (rescued and closed are hidden)' : ''}.</p>
            ) : (
              <IncidentList incidents={visible} selectedId={selectedId} onSelect={select} />
            )
          ) : null}
        </div>
      </div>

      <div className="rq-map-wrap">
        <IncidentMap incidents={visible} selectedId={selectedId} onSelect={select} visible={mobileTab === 'map'} panelOpen={!!selected} />
        {real.state === 'ok' && onMap === 0 && visible.length > 0 ? (
          <div className="rq-map-overlay" role="status">
            None of the {visible.length} matching incident{visible.length === 1 ? ' has' : 's have'} a verified location yet, so nothing is placed on the map.
            They are all in the list.
            {demoAvailable && !showDemo ? <> <button type="button" className="rq-link-btn" onClick={() => setShowDemo(true)}>Show demo data</button></> : null}
          </div>
        ) : null}
        {real.state === 'ok' && visible.length === 0 && all.length > 0 ? (
          <div className="rq-map-overlay" role="status">No incidents match these filters.</div>
        ) : null}
      </div>

      {selected ? (
        <div className="rq-detail-wrap">
          <IncidentDetail incident={selected} onClose={() => setSelectedId(null)} getAccessToken={getAccessToken} />
        </div>
      ) : null}
    </div>
  );
}
