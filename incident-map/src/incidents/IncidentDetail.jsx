import { useEffect, useState } from 'react';
import { fetchIncident } from './api.js';
import { CATEGORY_STYLE, LOCATION_KINDS, POSITION_SOURCE_TEXT } from './constants.js';
import { categorySymbolSvg } from './icons.js';
import { formatDate, formatDateTime, formatRadius } from './format.js';
import { slug } from './IncidentList.jsx';

const MEDICAL_TEXT = { Yes: 'Yes', No: 'No', Unsure: 'Unsure / not stated' };

function Row({ label, children }) {
  if (children == null || children === '') return null;
  return (
    <div className="rq-detail-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Detail panel. Shows the list record at once; for real incidents also loads GET /incidents/:id (photos for permitted viewers). */
export default function IncidentDetail({ incident, onClose, getAccessToken }) {
  const [detail, setDetail] = useState({ state: 'idle', data: null, error: null });

  useEffect(() => {
    if (!incident || incident.is_demo) { setDetail({ state: 'idle', data: null, error: null }); return undefined; }
    const ctrl = new AbortController();
    setDetail({ state: 'loading', data: null, error: null });
    fetchIncident(incident.id, { getAccessToken, signal: ctrl.signal })
      .then((data) => setDetail({ state: 'ok', data, error: null }))
      .catch((e) => { if (e.name !== 'AbortError') setDetail({ state: 'error', data: null, error: e.message }); });
    return () => ctrl.abort();
  }, [incident, getAccessToken]);

  if (!incident) return null;
  const i = { ...incident, ...(detail.data ?? {}) };
  const pos = i.map_position;
  const style = CATEGORY_STYLE[i.category];
  const media = (detail.data?.media ?? []).filter((m) => m.url);
  const photoCount = i.photo_count ?? 0;

  return (
    <aside className="rq-detail" aria-labelledby="rq-detail-title">
      <header className="rq-detail-head">
        <span className="rq-detail-symbol" dangerouslySetInnerHTML={{ __html: categorySymbolSvg(i.category, 28, pos?.kind === 'approximate') }} />
        <div className="rq-detail-heading">
          <p className="rq-detail-cat" style={{ color: style?.color }}>
            {i.category_label ?? style?.label}{i.incident_subtype_label ? ` · ${i.incident_subtype_label}` : ''}
          </p>
          <h2 id="rq-detail-title">{i.title}</h2>
        </div>
        <button type="button" className="rq-icon-btn" onClick={onClose} aria-label="Close details">✕</button>
      </header>

      {i.is_demo ? (
        <p className="rq-callout rq-callout-demo" role="note">
          <strong>DEMO DATA.</strong> A synthetic record with an invented location, shown only to demonstrate the map. It is not a real incident and is never used for rescue dispatch.
        </p>
      ) : null}

      <div className="rq-detail-tags">
        <span className={`rq-badge rq-status rq-status-${slug(i.rescue_status)}`}>{i.rescue_status}</span>
        <span className="rq-badge">{i.verification_status}</span>
        {i.medical_attention_required === 'Yes' ? <span className="rq-badge rq-badge-medical">Needs vet care</span> : null}
      </div>

      <dl className="rq-detail-grid">
        <Row label="Animal">{[i.animal_type, i.animal_count ? `× ${i.animal_count}` : null].filter(Boolean).join(' ') || 'Not stated'}</Row>
        <Row label="Medical attention required">{MEDICAL_TEXT[i.medical_attention_required] ?? i.medical_attention_required}</Row>
        <Row label="Reported">{formatDateTime(i.reported_at) ?? 'Date not recorded'}</Row>
        <Row label="Happened on">{i.incident_date ? `${formatDate(i.incident_date)}${i.incident_time ? `, ${i.incident_time.slice(0, 5)}` : ''}` : null}</Row>
        <Row label="Appearance">{i.breed_or_appearance}</Row>
        <Row label="Condition">{i.injury_or_condition}</Row>
      </dl>

      <section className="rq-detail-section">
        <h3>Description</h3>
        <p className="rq-detail-desc">{i.description || 'No description provided.'}</p>
        {i.additional_information ? <p className="rq-detail-desc rq-muted">{i.additional_information}</p> : null}
      </section>

      <section className="rq-detail-section">
        <h3>Location</h3>
        <p>{i.location_text || i.area_locality || 'No location given'}{i.city && (i.location_text || i.area_locality) ? `, ${i.city}` : ''}</p>
        <p className={`rq-loc-note rq-loc-${i.location_display}`}>
          <strong>{LOCATION_KINDS[i.location_display]?.label}</strong>
          {pos?.kind === 'approximate' && pos.radius_m ? ` · within ${formatRadius(pos.radius_m)}` : ''}
          {pos ? <><br />{pos.source_detail ?? POSITION_SOURCE_TEXT[pos.source] ?? ''}</> : <><br />This report has no verified coordinates, so it is listed but not placed on the map.</>}
        </p>
      </section>

      <section className="rq-detail-section">
        <h3>Photos</h3>
        {detail.state === 'loading' ? <p className="rq-muted">Loading…</p> : null}
        {media.length ? (
          <div className="rq-photos">
            {media.map((m) => (
              <a key={m.id} href={m.url} target="_blank" rel="noreferrer noopener">
                <img src={m.url} alt="Photo attached to this report" loading="lazy" />
              </a>
            ))}
          </div>
        ) : detail.state !== 'loading' ? (
          <p className="rq-muted">
            {photoCount > 0
              ? `${photoCount} photo${photoCount === 1 ? '' : 's'} on file. Photos are shown only to the reporter and verified rescuers, to protect the people and places in them.`
              : 'No photos attached.'}
          </p>
        ) : null}
      </section>

      {i.missing_information?.length ? (
        <section className="rq-detail-section">
          <h3>Missing information</h3>
          <p className="rq-muted">{i.missing_information.map((m) => m.replace(/_/g, ' ')).join(', ')}</p>
        </section>
      ) : null}

      {detail.state === 'error' ? <p className="rq-callout rq-callout-error" role="alert">Could not load full details: {detail.error}</p> : null}
    </aside>
  );
}
