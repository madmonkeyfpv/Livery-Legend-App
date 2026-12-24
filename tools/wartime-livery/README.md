# Wartime livery generator: RJ-L "Midnight Mae"

Builds a fictional RAF night-bomber livery for the NVAN A320 paint kit, ready to drop into Livery Legend.
Dark Green / Dark Earth camouflage down to the wing line with Night (black) undersides, Type C1
roundels centred on the cabin window line just forward of the rear door (reading **RJ ◉ L** in Sky on both sides), Type B roundels on the upper wings, fin flashes, and pin-up nose art
on the nose, engines and winglets. Everything (names, codes, serial) is fictional. See `CREDITS.txt`
for the CC0 pin-up drawings in `src/` and where they came from.

![Both sides in the Livery Legend preview](preview.png)

## Rebuild

Needs Python 3 with numpy, scipy and Pillow, plus Node with Playwright (only to redo the art and lettering).
The kit must be checked out and built first (`tools/build_kit_assets.py`), giving `.kit/` and `app/kit/`.

```sh
python make_pinups.py ruby lil peggy vera mae   # optional: recolour the drawings in src/ into art/
python texts.py                                 # optional: redo the lettering in art/
python livery.py                                # writes out/RJ-L Midnight Mae/ (6 sheets + nvan-livery.json)
python livery.py "<out dir>/" a320_fuselage     # or just some sheets
```

| File | What it does |
| --- | --- |
| `livery.py` | Paints every sheet: camouflage, roundels, codes, tally, art; flattens keep-clear areas; lays the kit's details layer on top |
| `colorize.py` | Colours black-and-white line art (skin, seeds, cel shading, cream halo) |
| `make_pinups.py` | The colour choices for each pin-up |
| `texts.py`, `render.cjs`, `rimg.cjs` | Render the lettering and SVGs to PNG through Chromium |
