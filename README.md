# AI and Science: Evolution or Extinction? — Workshop Website

Static website for the NeurIPS 2026 workshop. Plain HTML/CSS/JS — no build step, no dependencies.

## Structure

Four pages, navigated by the top menu (About uses the full title banner; the
others use a slimmer one):

```
index.html                   # About: the workshop, scope, dates, speakers, organizers
schedule/index.html          # Schedule: the day's schedule
papers/index.html            # Papers: interactive map + list of accepted papers
papers/data.js               # generated paper data for the map (do not edit by hand)
call-for-papers/index.html   # Call for Papers: call (with scope), tracks, guidelines
css/styles.css               # all styling (design tokens at the top in :root)
css/papers.css               # Papers-page styling only
js/main.js                   # mobile nav toggle and section dropdowns
js/papers-graph.js           # the paper map (D3 force layout, loaded from jsDelivr)
assets/headshots/            # speaker, panelist and organizer photos
```

The Schedule page links across to the speaker cards on the About page
(e.g. `/#speaker-1`). Links to CSS/JS carry a `?v=N` query to defeat GitHub
Pages' caching — bump `N` on every page when you change `styles.css` or
`main.js`.

## Previewing locally

Open `index.html` directly in a browser, or serve the folder:

```bash
python3 -m http.server 8000
```

then visit <http://localhost:8000>.

## Replacing placeholder content

- **Text**: each section on every page is marked with a `<!-- ======= SECTION ======= -->` comment.
- **Headshots**: drop photos (ideally square-ish, ≥400px wide) into `assets/headshots/` and update the `src` attributes.
- **Colors/fonts**: edit the CSS custom properties in the `:root` block at the top of `css/styles.css`.

## Updating the Papers map

`papers/data.js` is generated from OpenReview by `fetch_accepted_papers.py`, which
lives in the organizers' local `reviewing/` folder (kept out of the repo because it
sits beside OpenReview credentials). It needs a Program Chair login:

```bash
cd reviewing && set -a && source secrets.env && set +a && python3 fetch_accepted_papers.py
```

To rebuild from the last fetch without logging in (for example after editing the
keyword synonym list in the script), run it with `--build-only`. After
regenerating, bump the `?v=N` on `data.js` in `papers/index.html`.

Each build also checks neurips.cc for the papers' posters (public images; no
login needed) and adds a poster link for every one that has been uploaded. To
pick up newly uploaded posters, just rerun `--build-only` and redeploy.

Papers are linked by keywords only: the same keyword (strongest), keywords that
share a distinctive word, and, for a paper no keyword joins to anything, the
paper whose title and abstract are most similar. Topics and academic fields from
the submission form are never published, because the form told authors they were
used only for reviewer matching.

## Deploying

The site is published from the `main` branch of `aiscik/aiscik.github.io`
via GitHub Pages, at <https://aiscik.github.io/>.

The repository name has to stay `aiscik.github.io` — that is what makes
Pages serve it at the root of the address rather than in a subpath.

Deploying a change is just a push:

```bash
git add -A && git commit -m "Describe the change" && git push
```

Pages rebuilds automatically, usually within a minute. A `.nojekyll` file at the
repo root tells GitHub to serve the files as-is rather than running them through
Jekyll.
