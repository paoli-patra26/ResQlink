import { IncidentsView } from './incidents/index.js';

/**
 * Stand-alone harness for the incident layer. Anonymous, so it shows the public view.
 * The main app passes getAccessToken for signed-in users.
 */
export default function App() {
  return (
    <div className="app">
      <header className="app-header">
        <span className="app-logo" aria-hidden="true">🐾</span>
        <h1>ResQLink</h1>
        <span className="app-sub">Animal incidents</span>
      </header>
      <main className="app-main">
        <IncidentsView />
      </main>
    </div>
  );
}
