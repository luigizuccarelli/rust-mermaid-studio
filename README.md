# Mermaid Studio

A self-hosted markdown + [Mermaid.js](https://mermaid.js.org/) diagram editor built with **Rust**, **htmx**, and **vanilla JavaScript**. Type markdown on the left, get a live interactive diagram preview on the right, save/import `.md` files on the server, and export presentation-ready SVG (or PNG / Mermaid source / Markdown).

No Node.js, npm, database, or build pipeline is required beyond `cargo`.

## Features

- **Live Mermaid preview** powered by the full [Mermaid](https://github.com/mermaid-js/mermaid) 13.0.0 bundle (vendored locally, works offline). Every ```` ```mermaid ```` fenced block in the markdown document is rendered; use the **Diagram** picker in the preview bar to switch between multiple diagrams.
- **All Mermaid diagram types** are included: flowcharts, sequence diagrams, class diagrams, state diagrams, ER diagrams, Gantt charts, pie charts, mindmaps, timelines, git graphs, quadrant charts, sankey, XY charts, block, packet, architecture, radar, treemap, kanban, requirement, C4, and more.
- **Raw Mermaid documents** are supported too: a document that starts with a Mermaid diagram keyword (for example `flowchart LR` or `sequenceDiagram`) is rendered as a single diagram even without a code fence.
- **Save / open / delete** markdown documents in a server-side library (`data/documents/*.md`).
- **Import**:
  - `.md`, `.markdown`, `.txt` – loaded into the editor as an unsaved draft.
  - `.mmd` / `.mermaid` – wrapped into a fenced `mermaid` markdown block automatically.
  - `.svg` – validated and saved directly into the exports library (`data/exports/`).
  - One click or `Ctrl/Cmd + O`.
- **Export**:
  - **SVG (current diagram)** – standalone vector output with the current theme background, stored in `data/exports/` and downloaded.
  - **SVG (all diagrams)** – every rendered diagram stacked onto one canvas with padding and background.
  - **PNG (2×)** – rasterized from the standalone SVG for documents and chat.
  - **Mermaid (.mmd)** – downloads the active diagram source.
  - **Markdown (.md)** – downloads the full document source.
- **Interactive preview**: zoom −/+, **Fit** to view, `Ctrl/Cmd + scroll` zoom, diagram picker for multiple diagrams, and a live syntax-error overlay when a diagram has a problem (other diagrams stay available).
- **Syntax error handling**: invalid Mermaid blocks show the Mermaid parse error without breaking the rest of the document.
- **Light / dark theme** (persisted, respects system preference on first visit); Mermaid re-renders with its matching `default` / `dark` theme.
- **Resizable editor/preview split**, collapsible library sidebar on mobile, keyboard shortcuts.
- **Single binary served locally**; files stay on your machine.

## Quick start

Requires Rust 1.85+ (edition 2024).

```bash
cargo run --release
```

Open <http://127.0.0.1:3001>. Run it from the repository root so the `static/` directory is found.

```bash
cargo test          # unit tests for slugs, titles, filename safety, import helpers
cargo build --release
./target/release/rust-mermaid-studio
```

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `MERMAID_HOST` | `127.0.0.1` | Interface to bind. Use `0.0.0.0` to expose on a LAN. |
| `MERMAID_PORT` (or `PORT`) | `3001` | Port to listen on. |
| `MERMAID_DATA_DIR` | `data` | Where `documents/` and `exports/` are stored. Created on startup. |
| `MERMAID_STATIC_DIR` | `static` | Directory containing the frontend assets. |

Example:

```bash
MERMAID_PORT=8080 MERMAID_DATA_DIR=~/mermaid-docs cargo run --release
```

## Writing diagrams in markdown

Put Mermaid source inside fenced code blocks with the `mermaid` language tag:

````markdown
# Architecture

Some notes about the system.

```mermaid
flowchart LR
    A[Client] --> B[API]
    B --> C[(Database)]
```

```mermaid
sequenceDiagram
    Client->>API: GET /items
    API-->>Client: 200 OK
```
````

Fences can be three or more backticks or tildes, and info strings such as ```` ```mermaid title="Flow" ```` are accepted. Multiple diagrams in one document are all rendered and can be selected from the preview toolbar.

## Using the editor

| Action | How |
| --- | --- |
| Save | **Save** button or `Ctrl/Cmd + S`. First save creates `<slug>.md` from the title; later saves update the same file. |
| Import | **Import** button or `Ctrl/Cmd + O`. Markdown loads as an unsaved draft; `.mmd` is wrapped in a Mermaid fence; `.svg` is added to the exports library. |
| New document | **New** in the top bar or **+ New** in the sidebar. |
| Rename | Edit the title field above the editor. On save, the first `# H1` in the markdown is updated to match (except for raw Mermaid documents). Editing the `# H1` in the editor updates the title field automatically. |
| Open / delete | Click an item in the **Documents** sidebar section; use the ↧ / trash icons to download or delete. |
| Exports | Click an item in the **Exports** sidebar section to download it; use the trash icon to delete. Imported and exported SVGs both appear there. |
| Export | **Export** menu → current SVG, all-diagrams SVG, PNG (2×), Mermaid `.mmd`, or Markdown `.md`. |
| Switch diagrams | Use the **Diagram** picker in the preview toolbar (shown when the document contains more than one diagram). |
| Navigate preview | Drag scrollbars / scroll; `Ctrl/Cmd + scroll` or **−/+** to zoom; **Fit** to fit the current diagram to the view. |
| Theme | Sun/moon button in the top bar. |
| Fix errors | If a diagram has invalid syntax the preview shows the Mermaid error; fix the block and it re-renders live. |

Saved documents live in `data/documents/<slug>.md` and exported/imported SVGs in `data/exports/<slug>.svg`. New files never overwrite existing ones: if `diagram.md` already exists, the next save or export is stored as `diagram-1.md` (or `diagram-1.svg`), then `-2`, `-3`, and so on. The browser download is triggered on each SVG export.

### Title behavior

- The title field follows the first `# H1` while you edit markdown.
- If you explicitly edit the title field, saving rewrites (or inserts) the first `# H1` to match, so the filename, title and markdown heading stay consistent.
- If markdown has no `# H1` at all, saving inserts `# <title>` at the top (after any YAML frontmatter).
- Raw Mermaid documents (no fenced markdown, no H1) are left untouched so the diagram syntax is not broken.

### Export notes

- **Current diagram SVG** keeps Mermaid's rich node styling, links and formatting, adds the current theme background and padding, and embeds the SVG's own `<style>` rules so it renders standalone in browsers, Inkscape, and modern SVG viewers. Flowchart labels that Mermaid renders with `foreignObject` still require an SVG viewer with HTML embedding support (browsers/Inkscape).
- **All diagrams SVG** stacks each rendered diagram vertically on a single background, with each nested SVG kept at its natural size; broken diagrams are skipped with a toast note.
- **PNG** imports the standalone SVG into an image and rasterizes it at 2× on a canvas (capped at 12000 px per side).
- **Mermaid (.mmd)** downloads just the active diagram's Mermaid source.

## Architecture

```
src/
  main.rs      axum router, handlers, htmx response headers, import/export logic
  store.rs     slug/filename safety, title extraction, listings, relative times, helpers
  views.rs     server-rendered HTML fragments (editor, library lists)
static/
  index.html   app shell
  css/style.css
  js/app.js    Mermaid block extraction, rendering, zoom/fit, title sync, export builders, UI wiring
  vendor/      offline copies of htmx and the full mermaid.min.js bundle
assets/welcome.md  default sample document with three diagrams
```

### Backend (Rust / axum)

All persistence and HTML fragment rendering happen in Rust:

| Route | Purpose |
| --- | --- |
| `GET /` | App shell |
| `GET /api/editor?new=1` | Default sample or blank editor fragment |
| `POST /api/import` | Multipart upload: markdown/`.mmd` returns an editor fragment + toast; `.svg` validates and saves to `data/exports/` and returns `HX-Trigger` `toast` + `exports-changed` with no swap |
| `GET /api/documents` | Sidebar document list fragment |
| `POST /api/documents` | Save/update markdown from form fields `title`, `filename`, `markdown`; returns `HX-Trigger` with `saved` + `toast` events |
| `GET /api/documents/{name}/editor` | Load a document into the editor pane |
| `GET /api/documents/{name}/download` | Download `.md` |
| `DELETE /api/documents/{name}` | Delete document and return refreshed list fragment |
| `GET /api/exports` | Sidebar exports list fragment |
| `POST /api/exports/svg?title=...` | Validate and save an SVG export (body is SVG); returns JSON `{filename, url}` |
| `GET /api/exports/{name}` | Download exported/imported SVG |
| `DELETE /api/exports/{name}` | Delete export and return refreshed list fragment |
| `GET /static/...` | Frontend assets served by `tower-http` `ServeDir` |

Safety details: filenames are restricted to single-component ASCII stems with the expected extension, writes are bounded (2 MB markdown, 20 MB SVG), uploads must be UTF-8, SVG uploads and exports must start with `<svg`/`<?xml` and contain `<svg`, and all user content is HTML-escaped in fragments.

### Frontend (htmx + vanilla JS)

- **htmx** handles library loading, document open/delete, multipart import, save (via `hx-include` and `hx-swap="none"`), and list refreshes. The server responds with `HX-Trigger` events (`saved`, `toast`, `exports-changed`) that `app.js` listens for; `app.js` triggers `documents-changed` / `exports-changed` to reload sidebar lists.
- **Vanilla JavaScript** owns the Mermaid instance, markdown block extraction (fenced `mermaid` blocks plus raw Mermaid detection), debounced live rendering, per-diagram error handling, zoom/fit, title↔H1 syncing, keyboard shortcuts, splitter, theme, and SVG/PNG/Markdown export builders. No framework or bundler is used.
- **mermaid.min.js** (full Mermaid 13.0.0 CDN bundle) exposes the global `mermaid` object. `app.js` calls `mermaid.initialize({...})` with the current theme and `mermaid.render(id, source)` for each Mermaid block; the returned SVG, dimensions, diagram type and optional `bindFunctions` are stored per diagram.

## Third-party assets

Vendored under `static/vendor/` with versions/licenses listed in [`static/vendor/README.md`](static/vendor/README.md): htmx 2.0.6 (BSD-2-Clause), mermaid 13.0.0 (MIT).
