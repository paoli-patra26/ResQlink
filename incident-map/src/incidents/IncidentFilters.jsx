import { CATEGORY_ORDER, CATEGORY_STYLE, DEFAULT_STATUSES, LOCATION_KINDS, RESCUE_STATUSES, SUBTYPE_LABELS } from './constants.js';
import { categorySymbolSvg } from './icons.js';

function Chip({ active, onClick, children, title }) {
  return (
    <button type="button" className={`rq-chip${active ? ' is-active' : ''}`} aria-pressed={active} onClick={onClick} title={title}>
      {children}
    </button>
  );
}

const toggle = (set, v) => {
  const n = new Set(set);
  if (n.has(v)) n.delete(v); else n.add(v);
  return n;
};

export default function IncidentFilters({ filters, setFilters, labels, counts, demoAvailable, showDemo, setShowDemo }) {
  const showRescued = filters.statuses.has('Rescued') && filters.statuses.has('Closed');
  const alfOn = filters.categories.has('abandonment_lost_found');

  return (
    <div className="rq-filters">
      <fieldset>
        <legend>Category</legend>
        <div className="rq-chips">
          {CATEGORY_ORDER.map((c) => (
            <Chip key={c} active={filters.categories.has(c)} onClick={() => setFilters((f) => ({ ...f, categories: toggle(f.categories, c) }))}>
              <span className="rq-chip-symbol" dangerouslySetInnerHTML={{ __html: categorySymbolSvg(c, 16) }} />
              {labels.categories[c] ?? CATEGORY_STYLE[c].label}
              <span className="rq-chip-count">{counts.byCategory[c] ?? 0}</span>
            </Chip>
          ))}
        </div>
        {alfOn ? (
          <div className="rq-chips rq-chips-sub" aria-label="Abandonment / lost / found type">
            {Object.keys(SUBTYPE_LABELS).map((s) => (
              <Chip key={s} active={filters.subtypes.has(s)} onClick={() => setFilters((f) => ({ ...f, subtypes: toggle(f.subtypes, s) }))}>
                {labels.subtypes[s] ?? SUBTYPE_LABELS[s]}
              </Chip>
            ))}
            <Chip active={filters.subtypes.has('none')} onClick={() => setFilters((f) => ({ ...f, subtypes: toggle(f.subtypes, 'none') }))} title="Abandonment / lost & found reports whose source did not say which">
              Not specified
            </Chip>
          </div>
        ) : null}
      </fieldset>

      <fieldset>
        <legend>Rescue status</legend>
        <label className="rq-switch">
          <input
            type="checkbox"
            checked={showRescued}
            onChange={(e) => setFilters((f) => {
              const s = new Set(f.statuses);
              ['Rescued', 'Closed'].forEach((x) => (e.target.checked ? s.add(x) : s.delete(x)));
              return { ...f, statuses: s };
            })}
          />
          Show rescued &amp; closed
        </label>
        <div className="rq-chips">
          {RESCUE_STATUSES.map((s) => (
            <Chip key={s} active={filters.statuses.has(s)} onClick={() => setFilters((f) => ({ ...f, statuses: toggle(f.statuses, s) }))}>
              {s}
            </Chip>
          ))}
          <button type="button" className="rq-link-btn" onClick={() => setFilters((f) => ({ ...f, statuses: new Set(DEFAULT_STATUSES) }))}>Reset</button>
        </div>
      </fieldset>

      <fieldset>
        <legend>Location</legend>
        <div className="rq-chips">
          {Object.entries(LOCATION_KINDS).map(([k, v]) => (
            <Chip key={k} active={filters.locations.has(k)} onClick={() => setFilters((f) => ({ ...f, locations: toggle(f.locations, k) }))}>
              {v.short}<span className="rq-chip-count">{counts.byLocation[k] ?? 0}</span>
            </Chip>
          ))}
        </div>
      </fieldset>

      {demoAvailable ? (
        <fieldset className="rq-demo-toggle">
          <legend>Demo</legend>
          <label className="rq-switch">
            <input type="checkbox" checked={showDemo} onChange={(e) => setShowDemo(e.target.checked)} />
            Show synthetic demo data
          </label>
          <p className="rq-hint">Invented records with invented locations, marked DEMO. Never mixed into real incidents.</p>
        </fieldset>
      ) : null}
    </div>
  );
}
