# E-JUST Guest House: guest site

The public booking site. The design lives in Framer (project "25/10 EJUST") and
is exported to React with [unframer](https://unframer.co), so this app looks the
same as the Framer site and runs on the university's own server.

## Layout

| Path | What it is |
|---|---|
| `src/framer/` | **Generated.** One file per Framer component, plus `styles.css`. Never edit by hand: rerun the export instead. |
| `src/pages/` | One file per page. Each lists that page's Framer sections in the same order as in Framer. |
| `src/App.tsx` | Routes, header and footer. Pages load on demand. |
| `src/layout.tsx` | The page frame and the per-section wrapper (a section that fails or waits does not blank the page). |
| `src/content.ts` | Room and article text for the detail pages (`/rooms/:slug`, `/blog/:slug`). Keep it in step with the Framer CMS. |

The booking form, sign-in/register form and My Bookings list are Framer code
components; their source is in `../framer/`. They call the API at
`window.EJUST_API_BASE`, which `src/main.tsx` sets from `VITE_API_BASE_URL`
(empty by default, meaning the same origin).

## Develop

```bash
npm ci
npm run dev        # http://localhost:5173, /api is proxied to http://localhost:8000
```

Point the proxy elsewhere with `API_PROXY_TARGET=https://... npm run dev`.

## Update after a Framer change

1. Publish in Framer. New page sections must be components (Framer's Agent can
   do this: "Create a component for each top level layer in the current page.
   Prefix the component with "<Page> Section N" where N is the count of the
   section in the current page order.").
2. In the React Export plugin, tick the new components and press Export.
3. `npm run framer` (needs an active React Export subscription).
4. If a page gained or lost a section, update its file in `src/pages/`.
5. `npm run build`, then commit.

## Production

Built and served by the `guest` service in `../docker-compose.prod.yml`
(nginx, with `/api` forwarded to the backend). See `../DEPLOYMENT.md`.
