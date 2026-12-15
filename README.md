# Vocalizzi — export (2026-11-26)

| Path                                | What                                                                                                                                                                       |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plan/vocal-exercises-site-plan.md` | The full plan: `.vex` format, engine, UX, languages and appearance, facets, collections, favourites, AWS accounts, design and themes, repo layout, CI/CD, library, roadmap |
| `design/artboards/*.dc.html`        | Design canvas sources: Library, Player, Editor, Player on a phone (night), and the orange/red palette options                                                              |
| `design/canvas.json`                | Canvas layout                                                                                                                                                              |
| `brand/`                            | gjed mark (light and dark) and logo-usage notes, for the "made by gjed" credit                                                                                             |
| `exercises/`                        | Four sample `.vex` files with facets, in the repo layout                                                                                                                   |
| `collections/`                      | The library collections: Daily warm-up, Choir warm-up and Range builder                                                                                                    |
| `plans/`                            | The library plans: Range builder, Agility starter and Daily warm-up habit                                                                                                  |
| `infra/`                            | The OpenTofu stack of the AWS backend, run by the maintainer: see [docs/infra.md](docs/infra.md)                                                                           |

## Design direction

The site follows the redesign: Figtree for text, with headings and note names in it at weight 600, white cards on a quiet ground, corner radii of 10, 14, 20 and 24 px, pills only for actions, segmented controls and chips, and no shadows. An accent colour select with six palettes (Tangerine by default), each with a light and a dark variant, plus a Light / Dark / System control, recolours it. The palettes are in `site/data/themes.yaml`.

Personal touches: melodic contours drawn as exercise covers in each category's colours, and gjed only in the sidebar and on the settings page.

The `.dc.html` files need the Claude Design canvas runtime to render; use them as a reference for markup and colour values.

## Licence

The code is licensed under AGPL-3.0 (`LICENSE`). The gjed branding under `brand/` is proprietary and not covered by it.
Files that come from others are not covered by it either and keep their own terms: the piano samples (CC BY 3.0) and
the font in `site/static/`, and the vocal-removal model UVR-MDX-NET Inst HQ 3, whose authors state no licence for its
weights and which the maintainer decided to ship (`site/static/models/vocal-removal/ATTRIBUTION.md`). The model's
weights are not covered by the AGPL.
