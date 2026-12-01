import { CATEGORY_STYLE, LOCATION_KINDS } from './constants.js';
import { categorySymbolSvg } from './icons.js';
import { formatDate } from './format.js';

export default function IncidentList({ incidents, selectedId, onSelect }) {
  if (!incidents.length) {
    return <p className="rq-empty">No incidents match these filters.</p>;
  }
  return (
    <ul className="rq-list" aria-label="Incidents">
      {incidents.map((i) => {
        const loc = LOCATION_KINDS[i.location_display] ?? LOCATION_KINDS.unlocated;
        return (
          <li key={i.id}>
            <button
              type="button"
              className={`rq-list-item${i.id === selectedId ? ' is-selected' : ''}`}
              onClick={() => onSelect(i.id)}
              aria-current={i.id === selectedId ? 'true' : undefined}
            >
              <span
                className="rq-list-symbol"
                dangerouslySetInnerHTML={{ __html: categorySymbolSvg(i.category, 22, i.location_display === 'approximate') }}
              />
              <span className="rq-list-body">
                <span className="rq-list-title">
                  {i.is_demo ? <span className="rq-badge rq-badge-demo">DEMO</span> : null}
                  {i.title}
                </span>
                <span className="rq-list-meta">
                  {i.category_label ?? CATEGORY_STYLE[i.category]?.label}
                  {i.incident_subtype_label ? ` · ${i.incident_subtype_label}` : ''}
                  {' · '}{formatDate(i.reported_at)}
                </span>
                <span className="rq-list-tags">
                  <span className={`rq-badge rq-status rq-status-${slug(i.rescue_status)}`}>{i.rescue_status}</span>
                  {i.medical_attention_required === 'Yes' ? <span className="rq-badge rq-badge-medical">Needs vet care</span> : null}
                  <span className={`rq-badge rq-loc rq-loc-${i.location_display}`}>{loc.short}</span>
                  {i.area_locality ? <span className="rq-list-place">{i.area_locality}</span> : null}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z]+/g, '-');
