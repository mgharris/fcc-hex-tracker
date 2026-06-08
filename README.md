# FCC H3 Field Tracker

A static mobile web app for walking around FCC mobile-challenge areas and tracking which H3 resolution-9 cells you have tested inside each H3 resolution-8 cell.

## What it does

- Uses the phone browser's Geolocation API to watch your current latitude/longitude.
- Computes your current H3 resolution-8 and resolution-9 cells with `h3-js`.
- Displays your current position, GPS accuracy circle, current res-8 boundary, current res-9 boundary, and all res-9 children of the selected res-8 cell.
- Lets you log an FCC challenge speed-test location locally after you run the official FCC app test.
- Tracks estimated FCC planning status by resolution-8 cell:
  - number of resolution-9 child cells with at least two logs and at least one failed download result;
  - number of resolution-9 child cells with at least two logs and at least one failed upload result;
  - rough time-of-day diversity estimate.
- Stores data only in `localStorage` unless you export it.
- Exports JSON or CSV.

## Deployment

The Geolocation API generally requires HTTPS on phones. Deploy this folder as a static site using one of:

- GitHub Pages
- Netlify Drop
- Cloudflare Pages
- Vercel static hosting

No build step is required. Open `index.html` over HTTPS.

## Local testing

Desktop browsers usually allow geolocation on `localhost`, so you can test locally with:

```bash
python3 -m http.server 8000
```

Then open:

```text
http://localhost:8000
```

For phone testing, deploy to HTTPS rather than trying to use a raw local-network HTTP URL.

## Caveats

This is a planning aid, not the FCC challenge app. It cannot know whether the FCC accepted a test, whether the official app validation succeeded, whether the provider's claimed coverage layer matched, or whether the FCC will aggregate the test into a cognizable challenge.
