import { useState } from 'react';
import { IncidentsView } from './incidents/index.js';
import { SuspiciousActivityView } from './admin/SuspiciousActivityView.jsx';

/**
 * Stand-alone harness for the incident layer + optional Admin Suspicious Activity view.
 * Anonymous users see the public IncidentsView by default.
 */
export default function App({ getAccessToken } = {}) {
  const [tab, setTab] = useState('incidents');

  return (
    <div className="app">
      <header className="app-header">
        <span className="app-logo" aria-hidden="true">🐾</span>
        <h1>ResQLink</h1>
        <span className="app-sub">Animal incidents</span>
        <nav style={{ marginLeft: 'auto', display: 'flex', gap: '0.5rem' }}>
          <button type="button" onClick={() => setTab('incidents')} aria-pressed={tab === 'incidents'}>
            Incidents Map
          </button>
          <button type="button" onClick={() => setTab('suspicious')} aria-pressed={tab === 'suspicious'}>
            Admin: Suspicious Activity
          </button>
        </nav>
      </header>
      <main className="app-main">
        {tab === 'incidents' ? <IncidentsView getAccessToken={getAccessToken} /> : <SuspiciousActivityView getAccessToken={getAccessToken} />}
      </main>
    </div>
  );
}
