# E-JUST Guest House: guest site

The public booking site. The design lives in Framer (project "25/10 EJUST") and
is exported to React with [unframer](https://unframer.co), so this app looks the
same as the Framer site and runs on the university's own server.

## Layout

| Path | What it is |
|---|---|
| `src/framer/` | **Generated.** One file per Framer component, plus `styles.css`. Never edit by hand: rerun the export instead. |
| `src/pages/` | One file per page. Most list that page's Framer sections in the same order as in Framer. Sign-in, register, booking, My Bookings and "Page not found" are written here, not in Framer: a change to those pages in Framer does not reach this site. |
| `src/site.css`, `src/components/` | Style and shared parts of those written pages, with the colours and type sizes of the Framer design. |
| `src/guest.ts` | The guest's session, API calls, room types, dates and prices for those pages. |
| `src/navigation.tsx` | The soft fade between pages, and links inside the site. |
| `src/App.tsx` | Routes, the fixed header and the footer. Pages load on demand. |
| `src/layout.tsx` | Framer's breakpoints (Phone < 810 px, Tablet, Desktop from the page's design width: 1400 or 1200 px), the `Framer` wrapper that shows each section in the variant Framer would, the page frame and the `<head>` tags. |
| `src/cms.tsx` | Reads one Framer CMS item by slug for the room and guide pages, like a Framer detail page. |
| `src/content.ts` | Saved copy of the room and guide text, shown while the CMS loads or if it can't be reached. |
| `src/contactForm.ts` | Sends the Framer contact form to `/api/v1/contact` (Framer's form service refuses other hosts). Staff read messages under **Messages** in the dashboard. |
| `framer-fixes.ts` | Corrections applied to the generated code at build time: leftover template text and photos in the home page's phone/tablet variants, and the guide page heading (which shows each guide's title), the template's roofing guide and workshop photos, the home guide cards, the scroll effects, the account link in the menu and the contact form's button. The build stops if a fix no longer matches after a new export. |
| `vite.config.ts` | Exposes the exported CMS collections and each section's breakpoint variants, and writes a copy of `index.html` per room and guide page with its own title and preview image. |

The Framer site uses its own code components for booking, sign-in and My
Bookings; their source is in `../framer/`. Of those, this site still uses the
home page's booking form. Every API call goes to `window.EJUST_API_BASE`, which `src/main.tsx` sets from `VITE_API_BASE_URL`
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
4. If a page gained or lost a section, update its file in `src/pages/`. If the build stops on a `framer-fixes.ts` entry, check that entry against the new export.
5. `npm run build`, then commit.

## Production

Built and served by the `guest` service in `../docker-compose.prod.yml`
(nginx with `../deploy/nginx/guest.conf`: `/api` forwarded to the backend,
unknown addresses answer 404). See `../DEPLOYMENT.md`.

## What still comes from Framer

The exported code loads photos, fonts and the room and guide lists from
Framer's CDN (`framerusercontent.com`) in visitors' browsers. Keep the Framer
project (a free plan is enough); deleting it would remove those files.
