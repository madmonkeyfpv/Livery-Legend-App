# Lookup maps for other aircraft's liveries

`app/remap/<layout>/<sheet>.map.gz` tells the app, for each texel of a 1024² grid over an NVAN sheet,
which texture of a Fenix A320 or MSFS A320neo livery to read and where. These scripts made them. They are
only needed to change or add a layout: the app and `tools/convert-package.mjs` use the shipped maps.

They need Python 3 with numpy, scipy and pillow, the NVAN A320 installed in MSFS (its glTF models give the
NVAN sheets their 3D shape; paths at the top of `bake_gltf.py` and `render.py`), and the source liveries'
textures decoded to PNG (`decode.py`). Run them from a scratch folder such as `.work/` (git-ignored).

1. `bake_gltf.py <sheet> 1024`: per NVAN texel, its 3D position, normal and model part (`g_<sheet>_1024.npz`).
2. `fuse_param.py 1024`: fuselage texels as distance from the nose and arc length round from the crown.
3. `fenix_masks.py`: the Fenix fuselage pieces (upper lobes and belly) found from its `_COMP` texture.
   `fenix_holes.py`: where Fenix's side panels are cut away (wing-root fairing) or end.
4. `remap_fenix.py 1024`, `remap_fenix_tail.py 1024`, `remap_asobo_tail.py 1024`: the maps, as `.npy`.
   Texels with no source are filled from the nearest mapped point on the aircraft.
5. `export_map.py <map.npy> <app/remap/...map.gz>`.

To check a map: `apply.py` rebuilds a sheet from decoded textures, and `render.py` draws the NVAN model
with the result, which is how the fit along the cheatline, titles and fin was judged.

Fenix lays its side panels out by height: a sheet row is one height on the aircraft from the nose to the
tail cone, so a cheatline sits on one row. `remap_fenix.py` therefore picks the row from a texel's height
(through the barrel's arc for that height), which keeps level paint level on the tapering nose and tail
cone, and moves Fenix's nose section 0.62 m along to match its door and cockpit windows to NVAN's (the move
runs out between the crest aft of the door and the title, so neither is stretched). What else it relies on:

- The layout is Fenix's model's UV layout, the same for every Fenix A320 livery; only its paint differs. The
  piece outlines were measured once, from the BA packs' textures, and are stored in the maps.
- Forward of the door, where NVAN's crown drops, heights above 1.2 m are stretched so the roof reads Fenix's
  crown strip. Forward of 3.6 m from the nose only Fenix's side pieces under the cheatline (aircraft name, logos;
  their extent measured by `nose_lobes`) map directly; the windscreen pieces take the nearest mapped skin.
- `fenix_holes.py` marks the wing-root fairing cut-outs, the riveted seal strips and loose pieces beside the
  panels and the light wedges round the nose crown strip; a texel whose row lands in one keeps the mapping
  round the section instead, and the belly band never reads one.
- On the tail cone the panels' keel-side edges are measured on the full-size sheet (`cone_edges`), trimmed of
  the sheet's light-grey background and fitted with a smooth curve, and the belly piece's half-width is a
  measured table, so cheatlines that run off the side panels meet their continuation on the belly piece.
  Liveries paint to those edges differently (Iberia's red stops 3-6 px short of BA's navy on the side panels,
  and up to 26 px short on the belly piece's port edge), so the map stays 22 px inside the side panels' edges
  and takes the tighter of the two belly-piece edges per side (`HW_SHORT_STBD` / `HW_SHORT_PORT`).
- Texels a mesh's edge triangles sample past the mapped area (the belly fairing's run to the sheet's last
  rows) take the nearest mapping in the sheet, never NVAN's white.

NVAN's fuselage sheet stacks four strips (crown at the top of each, keel at the bottom) with no gap: a crown
edge and the keel edge above it share one line (v 921.5, 1843.0, 2764.0). The 1k map would give the 4k rows next
to a line the paint of the strip across it, a hairline of keel colour along the crown or the reverse, so the app
(`fixSeams` in `app/js/simimport.js`) gives each of those rows back its own strip's paint.

The app keeps an imported livery's own doors and markings: NVAN's DETAILS layer goes only where the livery
supplied nothing, and on NVAN-only solid parts.
To check it as the simulator shows it: `side_raster.py` makes `side_left.npz` / `side_right.npz`
(orthographic views of the NVAN fuselage, sheet position per cm), against which a converted sheet can be
drawn straight from the side.

The app's side view wraps the fuselage sheet with `app/remap/nvan-a320/side-view.png`, made from those
two files by `side_view_table.py`: sheet positions only, every 5 cm along and 2.5 cm up, no geometry.

The MSFS A320neo fuselage has no map: Asobo cut it into many small pieces and its 3D model is not
published, so there is nothing to fit them against.
