# ResQLink · Layer 1: Animal incidents map

A React + Leaflet map, list and detail panel for animal incidents, reading the ResQLink REST API (`docs/API_CONTRACT.md` §3).
No frontend existed in this repository yet, so this is a **self-contained module** that the main frontend can drop in.

```powershell
cd incident-map
npm install
npm run dev        # http://localhost:5173  (proxies /api to the backend on :4000)
```
Start the backend first (`cd backend; npm run dev`). For the demo-data switch, set `DEMO_DATA_ENABLED=true` in `backend/.env`.

## Using it in the main app
Copy `src/incidents/` into the app (needs `react@19`, `react-leaflet@5`, `leaflet@1.9`), import `leaflet/dist/leaflet.css` once, then:
```jsx
import { IncidentsView } from './incidents';
<div style={{ height: '100%' }}>
  <IncidentsView getAccessToken={async () => (await supabase.auth.getSession()).data.session?.access_token} />
</div>
```
`getAccessToken` is optional. Anonymous users get the public view; reporters and verified rescuers also get photos.
Set `VITE_API_URL` if the API isn't served from `/api` on the same origin. **Never** put a Supabase service-role key in a `VITE_` variable.

## What it shows
| Record | Map | List |
|---|---|---|
| Exact coordinates | solid category marker | ✅ "Exact" |
| Approximate coordinates, privacy-rounded, or a **verified** locality centre | dashed marker plus uncertainty circle (`radius_m`) | ✅ "Approximate" |
| No usable location | **no marker** | ✅ "Not on map" |

- **Categories:** Medical attention (red circle, cross), Suspected cruelty (purple diamond, !) and Abandonment / Lost & found (amber square, magnifier), with sub-filters for Abandonment / Lost / Found / Not specified.
- **Filters:** category, rescue status (Rescued and Closed hidden by default; "Show rescued & closed" switch), and location type.
- **Detail panel:** category and subtype, description, animal, reported date, medical attention required, rescue and verification status, location with an explanation of its precision, photos (or a photo count when the viewer isn't allowed to see them), and missing information.
- **States:** loading skeleton, empty states, an error with Try again, and an on-map note when nothing has a location.
- **Mobile (< 900 px):** Map/List tabs, collapsible filters and a bottom-sheet detail panel.

## Real data vs demo data
- **Real:** everything from `GET /api/incidents`. Positions come only from the record's own coordinates or a locality reference point an admin has **verified**. Today none of the real incidents has coordinates and no locality is verified yet, so they are all listed and none is on the map. That's correct behaviour, not a bug.
- **DEMO DATA:** the "Show synthetic demo data" switch adds 18 invented records with invented Bengaluru locations from `GET /api/demo/incidents`. Each one is marked DEMO on its marker, in the list and in the detail panel. They are not in the database, so MCP tools, the AI agent and rescuer dispatch never see them.
