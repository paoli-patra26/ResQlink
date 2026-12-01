# ResQLink frontend

React 19 + Vite + TypeScript + Tailwind v4 + Leaflet/OpenStreetMap + Motion + React Three Fiber.

## Run

```bash
cd frontend
npm install
npm run dev          # http://localhost:5173
npm run build        # type-check + production build into dist/
npm run preview      # serve the production build
```

Copy `.env.example` to `.env.local` to connect the backend. With no `VITE_API_BASE_URL`, every domain runs on **labelled demo data** (a "Demo data" badge appears on everything that comes from it, and a strip at the top of every page says so).

## Demo vs live data

- `src/services/*` is the only layer that talks to the API. Each call goes through `pick(domain, live, mock)`.
- `VITE_USE_MOCKS=all | none | incidents,community,...` chooses per domain. A domain is also mocked whenever `VITE_API_BASE_URL` is empty.
- Demo data lives in `src/mocks/` (seed + a localStorage store). Demo changes persist in the browser; **Reset demo** in the top strip restores the seed.
- Demo auth: with no Supabase keys, the top strip has a **View as** switcher (Guest / Reporter / Verified rescuer / Admin).

## Evaluation demo script (about 4 minutes)

1. **Home** (`/`): hero, marquees, impact numbers, live activity.
2. **Report** (`/report`), as *Reporter*: Injured animal → Dog, short description → search "Koramangala" to drop the pin → Send report. The confirmation shows the new case ID.
3. **See it on the map**: the new case is on the map; toggle the five layers, try a filter and the List view.
4. **Rescuer**: switch **View as → Verified rescuer**, open **Console** → the new case:
   - *AI assessment*: confirm or adjust the suggested priority (human review).
   - *Duplicates*: it shows the earlier Koramangala dog report as a possible match. Link or keep separate.
   - *Volunteers*: Request help, then (demo only) simulate the volunteer accepting.
   - *Vet*: request assistance from a nearby clinic.
5. **Reporter again**: switch back to Reporter → bell / My Reports → the case timeline shows every step.
6. Community, Lost & found, Adopt, Facilities, Rescuers, Support, Notifications, Admin.

Backup: if the network is down, everything except map tiles and Unsplash photos works offline (photos fall back to paw placeholders).

## Structure

```
src/app/          router, shell (nav, tab bar, footer), role guards
src/config/       env, status/severity labels (align with API here), map layers
src/design/       tokens.css (Peach Pop + Butter), base.css, paws, PawProgress
src/components/   ui kit, motion (Reveal, MagneticCard, Marquee, Counter), map, three (3D hero)
src/features/     one folder per page area
src/services/     http client, source switch, domain services, React Query hooks, auth
src/mocks/        demo seed + store + Unsplash photo library (credited in the footer)
src/types/        domain types (assumed until docs/API_CONTRACT.md exists)
```
