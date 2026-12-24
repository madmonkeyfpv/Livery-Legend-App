# Livery Legend

Drop in livery artwork, get back a livery that imports cleanly into the **NVAN A320 Professional**
(Systems → Liveries tab), built to the spec of NVAN's official
[A320 Professional paint kit](https://github.com/nvan/a320-professional-paint-kit).

Everything runs on your own computer in the browser. Your files are never uploaded.

## What it makes

A folder or ZIP holding, at its root:

| File | Contents |
| --- | --- |
| `a320_fuselage.png` | Fuselage, both sides and belly (areas 1–5) |
| `a320_tail.png` | Fin, rudder and horizontal stabiliser (13–16) |
| `a320_wings.png` | Wings, flaps, sharklets (6–12) |
| `a320_engines_cfm.png` / `a320_engines_iae.png` / `a320_engines_leap.png` | The three engine options (17–19) |
| `nvan-livery.json` | `name`, `registration`, `selcal`, and `"registrationPaint": "painted"` when the registration is in the artwork |

Every sheet is a 4096 × 4096 8-bit RGB PNG laid out exactly like the kit's templates. Sheets you
leave out keep NVAN's own look, so a livery can be as small as one fuselage sheet and the JSON.

## What it repairs

Drop PNG, PSD/PSB, KRA, ORA, TGA, DDS, JPEG, WebP or BMP files, a whole folder, or a ZIP
(several liveries at once is fine). For each picture Livery Legend:

- **Works out which sheet it is** from its content, not its name, and turns it back if it was
  exported flipped, mirrored or rotated. File names help only when the content is unclear.
- **Scales** any other size to 4096², relaying the kit's crisp details after enlarging.
- **Flattens Photoshop, Krita and OpenRaster files itself**, hiding the `GUIDES` group, so a PSD
  saved straight from the template works.
- **Takes out guides that were left visible** in a flattened export (labels, outlines, the red
  and grey keep-clear tint, shading), by un-compositing each layer and repainting under solid parts.
- **Puts the DETAILS layer back on top** when it was hidden or painted over.
- **Fills see-through areas** with the template's white aircraft.
- **Turns red and black stencil markings light on dark paint**, the way NVAN's own example does
  (can be switched off).
- **Checks the rules of the kit**: logos and lettering crossing red keep-clear areas, a
  registration painted on, sheets with nothing painted, SELCAL letters (A–S without I, N, O; four
  different; each pair in alphabetical order) and the registration format.

It also draws a side view of the aircraft from your sheets, on either side and with any engine,
and shows each sheet before and after with the kit's guides on top.

What it cannot do: convert a livery painted for another aircraft model's UV layout. Paint those
on the kit's templates first.

## Liveries made for other A320s

Drop a **Fenix A320** livery (the zip or its Community folder) or an **MSFS 2024 A320neo** (Asobo) livery
package and Livery Legend rebuilds it onto the NVAN sheets, reading the name, registration and SELCAL from
its `aircraft.cfg`. A pack with several liveries becomes several NVAN liveries.

- **Fenix A320**: the fuselage and fin are carried across texel by texel through lookup maps baked from the
  NVAN model (`app/remap/`, see `tools/remap/README.md`); the registration is painted on, so
  `registrationPaint` is set. Wings take the Fenix wing colour, all three engine sheets the cowling colour,
  and the tailplane the wing colour.
- **MSFS A320neo**: the fin is carried across; wings and engines are coloured from the package. Its fuselage
  cannot be: Asobo cut it into many small pieces and the 3D model that places them is not published.
  Paint `a320_fuselage` on the NVAN template and add it to the same livery.

Without the browser:

```
npm run convert -- "<livery.zip or folder>" "<output folder>"
```

## Windows app

`npm run exe` builds `dist/LiveryLegend.exe`: one file with the whole app inside (paint kit and lookup maps
included; run `npm run kit` first). It serves the app on this computer only and opens it in its own Edge
window; closing the window quits. It needs nothing installed beyond Windows 10 or 11, and is built with the
C# compiler that ships with Windows (`windows/LiveryLegend.cs`).

## Running it

The app is plain HTML and JavaScript modules in [`app/`](app) with no build step. It needs the
kit-derived assets in `app/kit/`, which are generated from the official paint kit and not kept in
this repository:

```sh
git clone https://github.com/nvan/a320-professional-paint-kit .kit/a320-professional-paint-kit
python3 -m pip install psd-tools numpy pillow scipy
npm run kit      # builds app/kit (about two minutes)
npm run serve    # then open http://localhost:8765
```

It is also published as a Claude artifact. A Windows app will wrap the same page.

## Tests

```sh
npm test
```

Unit tests (PNG, ZIP, TGA, metadata rules, orientation, names) always run. The conversion tests run
NVAN's example livery through the app with the usual export mistakes made on purpose (guides left
on, flipped and renamed, half size, transparent paint layer, the PSD template itself) and check the
result against the original. They need `app/kit` and the kit checkout (`KIT_DIR` to override its
path) and skip otherwise.

## Layout

| Path | |
| --- | --- |
| `app/index.html`, `app/styles.css`, `app/js/app.js` | Interface |
| `app/js/worker.js` | Background work: reading drops, grouping liveries, converting, exporting |
| `app/js/convert.js` | Sheet identification and repairs |
| `app/js/kit.js` | Sheet layouts, areas and the kit assets |
| `app/js/png.js`, `zip.js`, `psd.js`, `dds.js`, `decode.js` | File formats, written from scratch |
| `app/js/meta.js` | `nvan-livery.json` reading, checks and writing |
| `app/js/profile.js` | Side view |
| `tools/build_kit_assets.py` | Derives `app/kit` from the kit's PSD templates |
