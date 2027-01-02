# GTNH Base Planner

[Open the planner](https://gtnh-base-planner.pages.dev/) · [Run locally](#development) · [Catalog format](#data-model)

Plan a [GregTech: New Horizons](https://github.com/GTNewHorizons/GT-New-Horizons-Modpack) build in 3D.
Use **Machine** to pack several copies of one multiblock, or **Template** to connect groups of machines
with pipes and cables. The planner counts shared blocks once and shows what you need to gather.

The catalog targets **GT:NH 2.9.3** with **GT5-Unofficial 5.09.54.277**. It contains 244 multiblocks,
including 34 hand-authored definitions and 210 generated from a [game dump](tools/game-dump/README.md).
The picker marks generated entries **From game**. Check the finished layout in game, especially for these
entries. The planner checks the structure rules recorded in the catalog. It does not simulate recipes,
throughput or every controller check.

## How to use

### Machine

1. Click the machine name in the top bar, search the catalog and set **Units**.
2. Open **Settings → Limits**. X and Z count machines per axis and **Layers** counts vertical layers.
   Leave a field empty for no limit on that axis. For example, to fit 15 ovens in one layer of up to
   five by three, set X to 5, Layers to 1 and Z to 3.
3. For resizable machines, choose the height or length in blocks. The catalog has 13 such entries,
   including the Distillation Tower (3–12 blocks high) and Assembly Line (5–16 blocks long).
4. Choose hatches, tiers and wall sharing. Turn on **Pipes** or **Cables** to route connections.
   **From below** allows a trench one block below the build. Use **X-ray** to inspect hidden routes.
5. Check **Buildability** and any connection warnings, then open **Blocks** for the material list.
   Use **Settings → Add to template** to include the machine plan in a larger layout.

Drag to orbit, right-drag to pan, scroll or pinch to zoom, and double-click to reset the camera.
Click a block to select its unit. Selecting a hatch lets you find its entry in **Hatch tiers**.

### Packing and connections

- **Shared walls** sets a preference. The packer can mirror or turn individual units upside down when
  their definitions allow it. It can also try a looser layout to make room for hatches or routes.
  Check the notice if it uses a different wall arrangement. **Mirror** applies to the whole machine plan.
  In a template, adjacent groups can share compatible casings. Hatches and controllers cannot be shared
  across groups. Choose **Separate** to prevent a group from sharing walls.
- **Share maintenance** and **Share energy hatches** are optional. A shared maintenance hatch may need
  separate repairs for each machine. The planner limits a shared energy hatch to two machines.
- **Tier** sets the default for energy and dynamo hatches. **Hatch tiers** overrides individual hatches.
  Check those overrides after repacking. Machines with supported glass or coils also offer **Glass**
  or **Heating coil**. Buildability reports problems such as missing hatches, too few casings or a hatch
  above the glass tier. Placement hints are listed separately.
- A preview can appear before routing finishes. A required hatch may face the ground even with
  **From below** off. Enable underground routing to reach it. If terminals are still unconnected,
  check for blocked faces, tight spacing or a routing limit. Large builds can exhaust the search budget.

### Templates

Switch to **Template**. A new template starts at 30 × 30 blocks. Each horizontal dimension can range
from 8 to 256 blocks. Open **Inspector** with nothing selected to change the template settings.
On narrow screens the groups and links list is inside the inspector.

1. Use **+ Add** to place a multiblock, a single-block machine or a placeholder.
2. Use **+ Link** to connect two groups or to add a **Template input** or **Template output**.
   Each link carries one item, fluid or power resource. Select a link, pipe or legend entry to focus on
   its network. **Flow** toggles the direction arrows.
3. Select a group to edit **Machine**, **Packing** or **Placement**. Use **Keep these limits** to stop
   automatic repacking from changing the group's limits. **Lock placement** protects the layout itself.
4. Choose an arrangement, then inspect the connection count and **Problems** before building.

| Action       | Effect                                                                                                                                                               |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Arrange**  | Places groups along the flow. It can use multiple floors and leaves room for corridors.                                                                              |
| **Neat**     | Arranges groups and selects Neat routing with at least one underground layer. Undo reverses both changes together.                                                   |
| **Optimize** | Tries alternative positions, orientations and eligible group packings. It checks candidates with the router and keeps the current layout if it finds no improvement. |

In **Inspector → Routing**, choose **Classic** or **Neat** and a depth of 0–3 layers. Depth 0 keeps
routes above ground. A very large template may use less depth than requested. A template without its own
routing settings uses Classic and follows the Machine view's **From below** switch. With a floor, pipes
cross it vertically and the trench starts below it. The material list subtracts the holes from the floor.

#### Groups and ports

- Drag a selected group or port, or use the arrow keys relative to the camera. Hold Shift to move five
  blocks. Press **F** to frame the selection or **Delete** to remove it. For groups, **R** rotates,
  **Shift+R** rotates back and **Page Up** / **Page Down** change elevation. Press **A** to return a
  port to automatic placement. **Ctrl+Z** undoes a template edit and **Ctrl+Y** redoes it.
- In the group's **Machine** tab, assign a resource to a unit, all units or a compatible hatch zone.
  Automatic placement can distribute resources across units when they do not all fit on each one.
  The group tier affects item bus capacity and fluid inputs. At EV and above a quadruple input hatch
  can take four fluids. Turn off **Quadruple input hatches** for one input per fluid.
- Changing a port's **Kind** updates the resource type for every port and link using the same key. Changing its
  machine appearance or tier affects only how that port looks. Choose **Default port block** to restore
  the chest, tank or energy block. Reversing a port reverses its links. **Void** applies to outputs only.

#### Import from GTNH Planner

Use **Export JSON** on a [GTNH Planner](https://gtnhplanner.com) board. In **Template**, choose
**Import from GTNH Planner** and open the file or paste its contents. Use **Share → Open JSON** for
files saved by GTNH Base Planner itself.

Review the mapping for each node. Choose a catalog multiblock, a single-block machine, a placeholder,
a template port or skip the node. Intermediate storage passes resources through, product drains become
outputs and trash drains become void outputs. The importer omits Thaumcraft aspect flows.

The importer shows the initial layout first. **Optimize the layout after import** is on by default.
Keeping the current layout during review retains the imported template. With nothing selected, expand
**Import report** in the inspector to review mappings, substitutions and omitted records.

### Reviewing and repairing a template

The connection fraction counts routed terminals. Missing hatches, machine formation problems and hidden
networks are reported separately. Several networks can share a junction, so the physical pipe count in
**Blocks** can be lower than the sum of route lengths.

**Optimize** starts from the current placement when valid. Otherwise it tries arranging first. It ranks
layouts by build problems, unconnected terminals, routing and material cost, then width plus depth.
Shared walls reduce the cost. Neat routing adds penalties for surface trunks, bends and deeper runs.
If an improved layout still has problems, review the moved groups, remaining issues and material changes
before choosing **Apply** or **Keep current layout**. Cancelling leaves the template unchanged.

Use **Smart Fix** in **Problems** to search for repairs to a specific issue. The search checks the whole
template, including hidden networks, and reports partial improvements separately. It checks a 12-second
budget between trials and tries up to 120 candidates. Apply a suggestion as one undoable edit.

### Building and expanding

- Under **Placement**, **Lock placement** protects position, rotation and unit arrangement.
  **Already built** also preserves the physical blocks, hatch tiers and facing directions. Enable both
  pipes and cables and wait for routing before capturing a build. External pipes can still move.
  Unlock a group before moving or removing it. A duplicate starts unlocked.
- In **Blocks**, enter gathered quantities or tick an entire row. Extra stock remains available if
  demand grows. Enable the networks you intend to build so their pipes and cables appear in the list.
- In **Template**, turn on **Pipes** and **Cables** and wait for routing to finish. Then open
  **Blocks → Build by layer**. It starts at the lowest occupied level. Use the Y selector to step through
  the build. Click a block or enter X and Z to mark a block or layer installed. Installation marks are
  separate from gathered stock. Changed positions need review. Escape returns to the 3D view.

## Privacy

The planner runs in your browser. It saves the machine plan and template in `localStorage`.
Use **Share → Download JSON** for a portable copy. Gathering progress, installed positions and the
import report stay local to the project and are omitted from exported plans and share links.

**Copy share link** puts the compressed plan in the URL fragment (`#p=` for a machine, `#s=` for a
template). The browser omits the fragment from HTTP requests. Anyone with the full link can read
the plan. Send the JSON file if a link is too large or a messaging app truncates it.

The importer reads the JSON file locally. With **Icons** enabled, the browser can request item and
fluid images from [GTNH Planner](https://gtnhplanner.com) without a referrer. Only validated
`/datasets/…png` paths are accepted. Turn off **Icons** for colour swatches without these requests.

If the planner cannot read a saved plan or template, it pauses autosave for that entry and offers
recovery options. It tries to keep up to three backup copies per storage key. An unknown machine in
a template can become a labelled placeholder. A single-machine plan needs a recognized multiblock.
See the [ID aliases](src/data/multiblock-aliases.ts) and [compatibility fixtures](src/share/fixtures/README.md).

## Data model

Each [catalog entry](src/data/multiblocks/) is a JSON file matching
[`MultiblockDef`](src/model/multiblock/types.ts). [Vite discovers the files](src/data/catalogData.ts)
at build time. Await [`loadCatalog()`](src/data/catalog.ts) before reading entries. Minecraft coordinates
run east along X, up along Y and south along Z.

| Field                           | Meaning                                                                                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`, `name`, `tier`            | Stable ID used in saved plans, display name and optional tag such as `Steam` or `LV`.                                                                                             |
| `source`, `generated`, `notes`  | Optional source link, generation flag and notes.                                                                                                                                  |
| `size`, `layers`                | Dimensions `[x, y, z]` in blocks. Each `layers[y][z]` row contains `x` characters. Use `~` for the controller, `-` for required air and a space for a cell outside the structure. |
| `legend`                        | Maps each other character to a `blockId` and optional `hatches`, `region`, `allowFaces` and `disallowFaces`.                                                                      |
| `controller`                    | Local `pos` of the `~` cell, horizontal `facing` and `blockId`.                                                                                                                   |
| `hatchBlocks`, `defaultHatches` | Block ID per hatch kind and the kinds enabled in a new plan.                                                                                                                      |
| `shareableHatches`, `wallshare` | Hatch kinds that can serve several units and whether matching casings can overlap.                                                                                                |
| `requiredHatches`               | Per-kind `min` with optional `max`, `regions` and `perSlab`. Each named region needs a hatch.                                                                                     |
| `requiredAny`                   | Minimum combined count for a set of kinds, such as item or fluid input.                                                                                                           |
| `minCasings`                    | Minimum count of cells that must remain casings across the listed legend keys.                                                                                                    |
| `zones`                         | Named hatch zones, their kinds and optional tooltip text.                                                                                                                         |
| `coils`, `glassTierLimits`      | Coil cells and the glass cells that limit specified hatch tiers.                                                                                                                  |
| `variants`                      | Allowed orientations from 0 to 3. Omitting the field permits all four.                                                                                                            |
| `resize`                        | Variable size along one axis with a repeating slab, limits, default size and label.                                                                                               |

### Placement rules

- The [packer](src/model/layout/modes.ts) considers permitted orientations. Variant 0 is the catalog
  orientation, 1 mirrors local X, 2 turns the unit upside down by flipping X and Y, and 3 mirrors Y.
  A unit's variant composes with the plan mirror. Manual layouts must also respect the allowed set.
- The [hatch placer](src/model/hatches/) checks available cells and casing minimums for each unit
  sharing a wall. It excludes `disallowFaces` and prefers `allowFaces`. A routing connection may
  require a different permitted face. [Buildability](src/model/validity.ts) distinguishes formation
  errors from placement hints.
- [Hatch zones](src/model/hatches/zones.ts) can come from legend regions or a separate cell map.
  A template assignment can constrain a resource to a compatible zone. The inspector reports an
  incompatible assignment and ignores that zone.
- [Resizing](src/model/resize.ts) starts with the smallest form. It repeats the slab `[from, to)`
  along `axis`. Named required regions expand per copy, as with Distillation Tower outputs.
  Each additional slab also increases counts specified by `perSlab`. Preserve `resize.default`
  because older plans can omit the size.
- [Heating coils](src/model/coil.ts) use one selection for all coil cells in a unit. The glass check
  uses the chosen glass tier or the [known tier of the drawn block](src/data/glass-tiers.ts).

### Adding a multiblock

1. For a hand-authored entry, add `src/data/multiblocks/<id>.json` using
   [Coke Oven](src/data/multiblocks/coke-oven.json) as an example. Mirror StructureLib shapes on X
   when transcribing them from [GT sources](tools/gt-source/README.md). For generated entries, update
   the source or generator following the [game dump instructions](tools/game-dump/README.md).
2. Add the new ID to the sorted [ID snapshot](src/data/multiblock-ids.snapshot.json). Keep historical
   IDs in the list so the compatibility tests can detect broken saves.
3. Register new hand-authored block colours in [blocks.ts](src/data/blocks.ts). Add texture mappings
   to [the atlas builder](scripts/build-atlas.mjs) where available. Run `npm run atlas` to regenerate
   [the image](public/textures/atlas.png) and [texture manifest](src/render/textures.json).
4. Run `npm run check` and `npm test`. Inspect the entry in the app with `npm run dev`.

### Saved data compatibility

Append new kinds to [`HATCH_KINDS`](src/model/multiblock/types.ts). Its indices encode hatch masks
and colour keys in existing links. For example, `dataAccess` uses bit 9 and `dataOrb` uses bit 10.
Templates with protected groups use file version 2. Removing the last lock returns them to version 1.
Check old files, browser saves and both link formats when changing the [codecs](src/share/).

## Textures and attribution

The app requests textured rendering (DETAILED) and falls back to flat colours (SIMPLE) if textures
cannot load. Vanilla blocks use flat colours. The [texture sources](tools/texture-sources/) are
offline build inputs. The deployed site uses the generated atlas. See [ATTRIBUTION.md](ATTRIBUTION.md)
for sources and licences.

## Development

Use [Node.js 24](.node-version) and npm. The app uses TypeScript, Svelte 5, Three.js and Vite.

```sh
npm ci
npm run dev
```

[CI](.github/workflows/ci.yml) runs the following checks on pull requests and pushes to `main`.

```sh
npm run format:check
npm run check
npm test
npm audit --omit=dev --audit-level=high
npm run build
npm run size
npx playwright install chromium   # first local Playwright run
npm run e2e
```

Playwright builds a preview with extra renderer test pages and writes screenshots to `test-results/`.
Use `npm run e2e:screenshots` only when updating the tracked references in `e2e/screenshots/`.
For optional performance tests, set `PERF=1` in the environment and run `npm test`.
The [site profile](src/model/site/profile.test.ts) reports preview, warmed build and optimization timings.

### Project structure

```
src/
  data/        block registry, catalog, multiblocks/*.json
  model/       pure logic: geometry, walls, scene model, and one folder per stage:
    core/ multiblock/ plan/ render/   shared types, by domain
    layout/    packing units that share walls
    hatches/   placing hatches on the packed units
    routing/   pipes and cables inside one build
    site/      templates: group builds, ports, resource nets and their router, auto-arrange, scene
  import/      GTNH Planner project import
  render/      Three.js renderer, SIMPLE and DETAILED materials, texture mapping
  share/       share-link codec and local persistence
  state/       app stores
  ui/          Svelte components, pipelines and worker controllers
  i18n/        UI strings
public/        static files (favicon, headers, generated texture atlas)
scripts/       texture atlas generation and production size checks
e2e/           Playwright tests
tools/         offline tooling (game dump import, GT source reader, texture sources)
```

### Architecture

- [Machine planning](src/model/plan.ts) and [site building](src/model/site/build.ts) run independently of Svelte.
  [Group hatch candidates](src/model/site/groupHatches.ts) describe where a resource can connect.
  [Wire estimates](src/model/site/wireEstimate.ts) score layouts before the [router](src/model/site/router.ts) finds actual paths.
- [GTNH Planner import](src/import/gtnhplanner.ts) uses [machine mappings](src/data/gtnhplanner-machines.ts)
  to turn recipe nodes into groups. See the [integration notes](docs/gtnhplanner-integration.md) for the export format.
- [Site commands](src/ui/siteCommands.ts) and [editing](src/ui/siteEditing.ts) share placement helpers in
  [siteOrigin](src/ui/siteOrigin.ts). Use [waitForSiteBuild](src/ui/waitForSiteBuild.ts) to wait for a matching
  template or group. Set `routed` when the operation needs pipes as well as machines.
- [Worker channels](src/ui/workerChannel.ts) own message handlers for one worker lifetime. The machine and site
  controllers decide which jobs to cancel and which results to publish.
- The [renderer](src/render/renderer.ts) owns the shared cube geometry. The [selection layer](src/render/selectionLayer.ts)
  releases its own highlights and outlines. [Pointer handling](src/render/scenePointer.ts) translates picking and
  dragging into callbacks.

## Deployment

Run `npm run build` to regenerate the texture atlas and build the static site in `dist/`.
Run `npm run size` to check the production size limits and `npm run preview` to serve it locally.
After an E2E run, rebuild before publishing so the test pages stay out of the deployment.

Publish the contents of `dist/` on a static host. Vite uses relative asset paths, so the build
can run at the domain root or under a subpath. The [CI workflow](.github/workflows/ci.yml) runs
checks only. Deployment is configured separately.

## License

The planner is released under the [MIT License](LICENSE), © 2026 ryazhenkofc.

Third-party materials keep their own licences.

- GT5-Unofficial block textures (the sources in `tools/texture-sources/` and the generated `public/textures/atlas.png`) are under LGPL-3.0; see [`ATTRIBUTION.md`](ATTRIBUTION.md).
- [The extractor patch](tools/game-dump/extractor.patch) modifies the Apache-2.0 [gtnh-process-line-solver](https://github.com/MrBruh/gtnh-process-line-solver) extractor. It is used only for offline tooling.
