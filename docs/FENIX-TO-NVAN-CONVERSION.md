# Fenix A320 → NVAN A320 Professional: conversion notes

Lessons from converting five Fenix liveries (BA Landor G-BUSH and G-BUSI, Iberia EC-IEF, Air France F-GKXC and
F-HEPG "SL") and checking every one on NVAN's 3D model. Read this before changing the mapping: every rule below
fixed a fault that was seen on the aircraft, and most of them are invisible on one livery and obvious on another.

> **NVAN licence.** NVAN's `LICENSE.txt` forbids redistributing the 3D model and forbids using or converting it inside
> an app. The model is used offline only, to *measure* (lookup maps, calibration numbers, QC renders). Never ship model
> geometry, and never commit it. The numbers in this file are measurements, not geometry.

## 0. How conversions are done now: in Claude, not in the app

From December 2026 every conversion is done by Claude with the Python converter in `tools/fenix/`, then checked on
NVAN's 3D model. The Windows app is no longer used for conversions and its maps are out of date (section 5).

The scripts run from a working folder (`.work/`, git-ignored) that holds the data measured from NVAN's model and the
reference Fenix BA sheets. Copy the scripts from `tools/fenix/` into it.

**Convert a new Fenix livery.**

1. Decode its three fuselage sheets (used to choose its nose paint):
   `python dump_src.py "<livery zip or folder>"` → `src/<REG>/`.
2. Build its own fuselage map:
   `NOSE_PAINT=src/<REG> MAP_SUFFIX=_<REG> python remap_fenix.py 2048` → `map_fenix_a320_fuselage_2048_<REG>.npy`.
   The fin map (`map_fenix_a320_tail_2048.npy`) is shared by all liveries; rebuild it only when `remap_fenix_tail.py`
   changes.
3. Convert: `python direct.py <out dir> "<livery zip or folder>"` (`ONLY=<text>` limits it to liveries whose folder in the package
   contains the text). It writes a folder and a ZIP per livery.
4. QC on NVAN's model: `python qc.py "<out dir>/<livery>" qc/<prefix> <views...>`, or `bash qc_all.sh` for the
   montages. Look at every view in section 4 at full size, and crop the Fenix source at the same place before deciding
   a fault is the mapping's.
5. When a fault is found and fixed, add the rule to this file.

**If `.work/` is lost**, rebuild the measured data in this order. NVAN's MSFS 2024 package must be installed (the path
is `MSFS` at the top of `bake_gltf.py` and `qc.py`), and the BA Landor sheets (from the Fenix Landor pack) go in `fenix/` as
`A320_FUSE_<k>_ALBD.4096.npy` and `A320_FUSE_1/3_COMP.png`, plus `A320_TAIL_ALBD.png` and `A320_TAIL_COMP.png`:
`bake_gltf.py 2048 a320_fuselage a320_tail` (geometry per texel) → `fuse_param.py 2048` → `fenix_masks.py` → `fenix_holes.py` →
`remap_fenix_tail.py 2048` → steps 1–2 above for each livery. The kit assets (`app/kit/`) come from
`tools/build_kit_assets.py`.

## 1. What goes in and what comes out

- **Input.** A Fenix livery folder or ZIP: `A320_FUSE_1/2/3_ALBD`, `A320_TAIL_ALBD`, `A32X_WING_ALBD`,
  `A320_CFM_COWLING_ALBD` and others, plus `aircraft.cfg`/`livery.cfg`. Files may be `.dds`, `.png`, or MSFS 2024
  `.ktx2` (these are really DDS/BC7: decode them as DDS). Textures may be 8K or 4K: reduce to 4096 with a box filter.
- **Output.** The NVAN paint-kit format: six RGB PNGs at 4096² (`a320_fuselage`, `a320_tail`, `a320_wings`,
  `a320_engines_cfm/iae/leap`) plus `nvan-livery.json` (name, registration, SELCAL, `registrationPaint`).
- **Metadata.** Name = `ui_variation` / `name` / `atc_airline` / `title`; registration = `atc_id`. If there is no valid
  SELCAL, make a deterministic one from the registration (the same every time).

## 2. How the mapping works (what to keep)

Fuselage and fin come from per-texel **lookup maps**, baked offline from NVAN's model: for each NVAN texel, which
Fenix sheet and (u, v) to sample. Wings, tailplanes and engines are **tinted**: the livery's colour goes on NVAN's
white parts, then NVAN's details go back on top.

### Fuselage sheets (Fenix, 8K coordinates)

- 626 px per metre along the fuselage. Station `zs = 15.74 − z` (metres from the nose on NVAN's model).
- Sheet origins `F_Z0 = [0.7575, 12.137, 24.527]`, and the sheet changes at 13.6 m and 24.9 m.
- Crown row 3146, keel row 7220. **Side panels map by height** (the height → arc table is measured on the barrel).
  **The belly piece maps by arc fraction** about the keel row.
- **Sheets 1 and 2 overlap by 7558 px**: on every Fenix livery, sheet 2's paint is sheet 1's moved 7558 px left. Treat
  them as one long strip ("ART"). Over the overwing exits Fenix's paint is 0.69 m longer than NVAN's fuselage (Fenix
  has an extra cabin window ahead of exit 1). NVAN's stations take it up two ways:
  - in the window row, **window-for-window**;
  - elsewhere, **evenly** (lettering stays whole, 15 % narrower).
- **The blend between those two must sit in plain paint**: from 0.19 to 0.25 m above the window centreline
  (`WIN_FULL, WIN_BLEND`). NVAN's window frames reach about 0.16 m; the lowest title paint seen is Air France's at
  0.267 m. At 0.24–0.32 m the blend sheared the feet of Air France's "RANCE" into smudges. *If a future livery has
  paint lower than 0.25 m above the windows, this band is the first thing to check.*
- `fixSeams` on NVAN's four fuselage strips (seams at rows 921.5, 1843, 2764).

### Overwing exits

Fenix paints its own exit doors into the livery. On NVAN's model, which draws its own door, they clash:
- a lighter door-panel outline, about 10 px off NVAN's frame;
- a shaded window "fan", bigger and higher than NVAN's window;
- on some liveries (Iberia), a door shadow reaching 23–25 px outside the frame, including the gap between the doors.

NVAN's four exit doors on the fuselage sheet:
- rows 327–482 port, 2170–2325 starboard;
- columns 3102–3211 and 3288–3397 port, 699–808 and 885–994 starboard.

On each side, over both doors and the gap between them plus a margin (26 px each way):

- The livery's paint either side is carried across along the stripes' own slope (found per side, to a quarter pixel).
  This keeps cheatlines running through: Air France's 2–3 px tricolour lines broke up when the match was row for row.
- **It replaces only shading.** A pixel is replaced only if its colour has the same hue and saturation as the fill,
  lighter or darker (within 8°). Real livery colour, such as Air France's red slash or a letter, stays, with 2 px
  around it. Without this test, a wide region erased the inside of the slash.
- A row whose two sides differ (more than 40 % of its pixels) keeps its own paint.
- Then NVAN's exit window (its white livery's grey, 206/211/217) and NVAN's red handle marking go on each door. NVAN's
  grey frame ring does not: the model draws the door edge itself.
- Check above and below the doors on a white livery (Iberia). With a 20 px margin, a 1 px grey line of Iberia's
  shadow survived in the feathered edge.

### Nose (forward of 3.6 m): the hardest part

Fenix cuts the nose into loose pieces (cockpit windows, radome, lower side pieces, the belly piece). Rules, in order:

1. **Side-piece offset.** The nose side pieces sit 0.62 m forward of the barrel spacing
   (`F_NOSE_OFF = ([0, 5.87, 6.62, 99], [0.62, 0.62, 0, 0])`). **The belly piece is offset 27 % more (0.79 m):**
   with the same 0.62 m, Air France's tricolour swoop stepped 0.17 m where it crossed from side to belly.
2. **Piece mask.** BA paints exactly the lower-nose pieces navy, so BA's navy (sheet 1, columns < 1200) is the piece
   mask. Keep only the big components (> 200 000 px at 4K) and **fill their holes**: BA's names and crests are holes in
   the paint, not in the pieces ("Isle of Anglesey" lost letters until the holes were filled). Erode by 8 px for "well
   inside"; dilate by 2 px for "to the edge".
3. **Direct mapping.** Map directly where the texel lands well inside a piece, from 1.7 m aft (`NOSE_BELLY_CUT`). Also
   map directly the band just above the side pieces from 3.35 m (`BAND_CUT`): titles such as "AIRFRANCE KLM GROUP"
   start forward of 3.6 m and were cut off.
4. **Belly-piece taper.** The belly piece narrows towards the nose. Clamp its half-width on sheet 1 to the measured
   edge minus 40 px, per side (`B1_U8 / B1_STBD / B1_PORT`). A constant width smeared white onto BA's navy.
5. **Below a side piece is the belly piece.** Where the by-height mapping lands past a nose side piece's lower edge, map
   the texel to the belly piece. Mapping it round the section put it back on the side piece (a shelf in Air France's
   swoop). Dropping it let the gap fill copy one texel from well forward (a white tongue).
6. **Everything else below the cheatline** takes the nearest directly mapped piece texel, height-weighted. Use two
   KD-trees: pieces with height weight 10, and the band above them with weight 100. Plain nearest-3D made BA's
   cheatline climb towards the nose.
7. **Above the cheatline**, carry a station's paint forward. Choose the station per livery from its own paint
   (palette of the commonest colours, shades within 48 merged; reject a station that is "busy", i.e. has short runs of
   another colour). Stations forward of 3.6 m pick up window-piece junk (a black bar and grey patches on BA): don't.
8. Side texels that land outside the piece mask below the cheatline have no paint of their own; leave them invalid and
   let them fill.

Build one fuselage map **per livery** (`NOSE_PAINT=src/<REG> MAP_SUFFIX=_<REG>`), because the nose station is chosen
from the livery's own paint. The generic map is only a fallback.

### Tail cone

- The belly piece on the cone is a **planar view from below**, not an arc: offset = 720 px per metre of lateral
  distance (`BELLY_K`), and its stations run **0.40 m aft** of the side panels' (`BELLY_SHIFT`). The blend runs over
  29.5–30.5 m.
- This is calibrated so BA's red U meets NVAN's level lines at 0.402 m and 0.482 m. After it, BA's stripe crosses the
  side/belly join within about 1 cm (it used to step 8 cm, seen from behind in the sim).
- The belly piece's half-width on sheet 3 is taken from the measured table, less a per-side shortfall: Iberia stops its
  red 6–26 px short of BA's edge.

### Fin

- Each fin side is an **affine image of the fin's side view** (z, y), fitted to Fenix's two fin islands. The islands
  come from `A320_TAIL_COMP` (green < 110).
- **Map only side-facing texels** (|normal.x| > 0.5). The tip cap, leading edge and rudder trailing edge collapse onto
  the island edge; they take the nearest side texel's paint instead. Without this, BA's fin top had a jagged white
  artefact.
- **Close and fill the islands before eroding them.** The COMP mask has panel lines and fastener dots cut into it. Texels
  next to them were treated as edge, copied a neighbour's mapping, and left white notches wherever BA's flag edges
  crossed them.
- **Keep mapped texels 6 px (about 4 cm) inside the islands.** The top 0.2 m of NVAN's fin lies past Fenix's tip edge.
  It is filled from below, and at 2 px each column copied the edge's unpainted margin: Iberia's yellow tip came out
  white-streaked.

## 3. Things that are the livery's own paint (don't "fix" them)

- Air France: grey patches on the belly and under the tail cone, faint wisps on the starboard navy, a bleed painted
  past the piece edges.
- Iberia: under the tail cone, its side panels' red runs 0.65 m further aft than the belly piece's red. The step under
  the cone is in Iberia's textures; it would show on Fenix's model too.

Always crop the Fenix source at the same place before deciding a fault is the mapping's.

## 4. QC that catches these faults

Render every livery on NVAN's model from all of these views. Look at each one at full size: an earlier tail-cone step
was missed by accepting a small montage.

| Area | Views | What went wrong there |
|---|---|---|
| Whole aircraft | left, right | anything gross |
| Title over the wing | title_l/r, split_l/r | sheet 1/2 join, smudged letter feet |
| Exits | exits_l/r | duplicate markings, Fenix's door outline and window clashing with NVAN's door |
| Nose | nose_l/r, nose_low_l/r, nose_under, nose_top | names, swoop, belly join, cheatline level |
| Tail cone | cone_back, tail_behind, tail_zoom, tail_side_low, cone_under | stripe steps, piece mismatch |
| Fin | fin_l/r, fin_tip_l/r, fin_top | tip artefacts, notches on flag edges |
| Wings, belly | wing_l/r, belly, top | tint, root fairing |

Check at least one livery of each kind: a dark lower fuselage (BA), a white one (Iberia), and one with a diagonal
feature crossing the side/belly join (Air France). Each exposes faults the others hide.

Useful numeric checks (faster than eyeballing):

- **Stripe continuity.** For each height, compare the median station of a stripe on side texels and on belly texels.
- **Side/belly join on the cone.** Per station, compare the colour on either side of the join.
- **Fill audit.** Compare the stored map with a fresh projection. Texels off by more than 1 px are gap-filled: they
  should sit only at real edges.

## 5. Status

The rules live in the converter in `tools/fenix/`: `remap_fenix.py` (fuselage map), `remap_fenix_tail.py` (fin
map), `direct.py` (conversion, exit doors, tint and details), `qc.py` (renders on NVAN's model), and their helpers. The
scripts are code only. The data they build from NVAN's model (`g_*.npz`, `fuse_param_*.npz`, the maps) and the Fenix
reference sheets stay in the git-ignored `.work/` and are never committed.

The Windows app (`app/`, `dist/LiveryLegend.exe`) is no longer used for conversions. Its maps don't have these rules.
