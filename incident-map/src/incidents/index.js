// Portable entry point for the main ResQLink frontend:
//   import { IncidentsView } from './incidents';
//   <IncidentsView getAccessToken={() => session?.access_token} />
// Requires: react, react-dom, leaflet 1.9, react-leaflet 5, and `import 'leaflet/dist/leaflet.css'` once in the app.
export { default as IncidentsView } from './IncidentsView.jsx';
export * from './api.js';
export * from './constants.js';
