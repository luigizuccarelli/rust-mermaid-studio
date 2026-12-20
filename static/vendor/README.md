# Vendored frontend libraries

These files are unmodified browser builds downloaded from jsDelivr so the app
works offline with no Node/npm build step.

| File | Package | Version | License |
| --- | --- | --- | --- |
| `htmx.min.js` | [htmx.org](https://htmx.org/) | 2.0.6 | BSD 2-Clause |
| `mermaid.min.js` | [mermaid](https://github.com/mermaid-js/mermaid) | 13.0.0 | MIT |

Source URLs:

- `https://cdn.jsdelivr.net/npm/htmx.org@2.0.6/dist/htmx.min.js`
- `https://cdn.jsdelivr.net/npm/mermaid@13.0.0/dist/mermaid.min.js`

`mermaid.min.js` is the full CDN bundle with every first-party Mermaid diagram
type included; it exposes the global `mermaid` API used by `static/js/app.js`.
