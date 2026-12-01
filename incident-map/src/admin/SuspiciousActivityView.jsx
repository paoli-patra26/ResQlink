import { useCallback, useEffect, useState } from 'react';
import './suspicious.css';

const BASE = (import.meta.env?.VITE_API_URL || '/api').replace(/\/$/, '');

async function adminFetch(path, { method = 'GET', body, token } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(json?.error?.message || `Request failed (${res.status})`);
  }
  return json;
}

export function SuspiciousActivityView({ getAccessToken }) {
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [riskFilter, setRiskFilter] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const token = getAccessToken ? await getAccessToken() : null;
      if (!token) {
        setError('Sign in as an Administrator (with MFA) to view suspicious activity.');
        setItems([]);
        return;
      }
      const params = new URLSearchParams();
      if (statusFilter) params.set('review_status', statusFilter);
      if (riskFilter) params.set('risk_level', riskFilter);
      const q = params.toString();
      const res = await adminFetch(`/admin/suspicious-activity${q ? `?${q}` : ''}`, { token });
      setItems(res.data ?? []);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [getAccessToken, statusFilter, riskFilter]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  async function openDetail(incidentId) {
    setError('');
    try {
      const token = getAccessToken ? await getAccessToken() : null;
      const detail = await adminFetch(`/admin/suspicious-activity/${encodeURIComponent(incidentId)}`, { token });
      setSelected(detail);
      setNotes(detail.admin_notes || '');
    } catch (e) {
      setError(e.message);
    }
  }

  async function handleReview(action) {
    if (!selected) return;
    setBusy(true);
    setError('');
    try {
      const token = getAccessToken ? await getAccessToken() : null;
      await adminFetch(`/admin/suspicious-activity/${encodeURIComponent(selected.incident_id)}`, {
        method: 'PATCH',
        token,
        body: { action, admin_notes: notes || undefined },
      });
      await loadList();
      await openDetail(selected.incident_id);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const pendingCount = items.filter((i) => i.review_status === 'Pending Review').length;
  const investigatingCount = items.filter((i) => i.review_status === 'Under Investigation').length;
  const highRiskCount = items.filter((i) => i.risk_level === 'high').length;

  return (
    <section className="suspicious-wrap">
      <div className="suspicious-header">
        <div>
          <h2>Suspicious Activity &amp; Fraud Review</h2>
          <p className="suspicious-sub">
            Human-in-the-loop review queue. Flagged reports are never auto-deleted.
          </p>
        </div>
        <button type="button" className="btn-refresh" onClick={loadList} disabled={loading}>
          {loading ? 'Loading...' : 'Refresh'}
        </button>
      </div>

      <div className="suspicious-stats">
        <div className="stat-card">
          <span className="stat-label">Pending Review</span>
          <strong>{pendingCount}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-label">Under Investigation</span>
          <strong>{investigatingCount}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-label">High Risk</span>
          <strong>{highRiskCount}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-label">Total Flagged</span>
          <strong>{items.length}</strong>
        </div>
      </div>

      <div className="suspicious-filters">
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by review status">
          <option value="">All review statuses</option>
          <option value="Pending Review">Pending Review</option>
          <option value="Under Investigation">Under Investigation</option>
          <option value="Verified">Verified (Legitimate)</option>
          <option value="Rejected">Rejected (Fraudulent)</option>
        </select>
        <select value={riskFilter} onChange={(e) => setRiskFilter(e.target.value)} aria-label="Filter by risk level">
          <option value="">All risk levels</option>
          <option value="high">High Risk</option>
          <option value="medium">Medium Risk</option>
          <option value="low">Low Risk</option>
        </select>
      </div>

      {error && <div className="suspicious-error" role="alert">{error}</div>}

      <div className="suspicious-grid">
        <div className="suspicious-table-wrap">
          <table className="suspicious-table">
            <thead>
              <tr>
                <th>Incident</th>
                <th>Risk</th>
                <th>Source</th>
                <th>Status</th>
                <th>Detected</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="empty-cell">
                    {loading ? 'Loading flagged reports...' : 'No flagged incidents match the current filters.'}
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => openDetail(item.incident_id)}
                    className={selected?.incident_id === item.incident_id ? 'selected-row' : ''}
                  >
                    <td>
                      <div className="inc-title">{item.incidents?.title || item.incident_id}</div>
                      <div className="inc-meta">{item.incidents?.area_locality || 'Area unknown'}</div>
                    </td>
                    <td>
                      <span className={`risk-badge risk-${item.risk_level}`}>
                        {item.risk_level.toUpperCase()} ({item.combined_risk_score})
                      </span>
                    </td>
                    <td>{item.detection_source}</td>
                    <td>{item.review_status}</td>
                    <td>{new Date(item.detected_at).toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {selected && (
          <aside className="suspicious-detail">
            <h3>{selected.incidents?.title || 'Flagged Incident'}</h3>
            <p className="detail-desc">{selected.incidents?.description}</p>

            <div className="detail-block">
              <h4>Risk Assessment</h4>
              <p>
                <strong>Combined Score:</strong> {selected.combined_risk_score}/100 ({selected.risk_level}) &middot;{' '}
                <strong>Source:</strong> {selected.detection_source}
              </p>
              <p>
                <strong>IP Window Count:</strong> {selected.ip_report_count_window} &middot;{' '}
                <strong>Short Interval:</strong> {selected.short_interval_flag ? 'Yes' : 'No'}
              </p>
              {selected.ai_status === 'succeeded' && (
                <p>
                  <strong>AI Risk Score:</strong> {selected.ai_risk_score}/100 ({selected.ai_risk_category})
                </p>
              )}
              {selected.detection_reasons?.length > 0 && (
                <ul>
                  {selected.detection_reasons.map((r, idx) => (
                    <li key={idx}>{r}</li>
                  ))}
                </ul>
              )}
            </div>

            {selected.related_same_ip?.length > 0 && (
              <div className="detail-block">
                <h4>Related Reports (Same Hashed IP)</h4>
                <ul>
                  {selected.related_same_ip.map((rel) => (
                    <li key={rel.incident_id}>
                      {rel.incidents?.title || rel.incident_id} — {rel.risk_level} ({rel.review_status})
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="detail-block">
              <label htmlFor="admin-notes"><strong>Admin Review Notes</strong></label>
              <textarea
                id="admin-notes"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Record verification findings or rationale..."
              />
              <div className="action-row">
                <button type="button" disabled={busy} className="btn-legit" onClick={() => handleReview('mark_legitimate')}>
                  Mark Legitimate
                </button>
                <button type="button" disabled={busy} className="btn-investigate" onClick={() => handleReview('investigate')}>
                  Under Investigation
                </button>
                <button type="button" disabled={busy} className="btn-verify" onClick={() => handleReview('request_verification')}>
                  Request Verification
                </button>
                <button type="button" disabled={busy} className="btn-fraud" onClick={() => handleReview('mark_fraudulent')}>
                  Mark Fraudulent
                </button>
              </div>
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}
