# Livery Legend

A browser-only livery painter for Microsoft Flight Simulator 2020. Upload a zip of an aircraft
package, design a livery with colour pickers and a live 3D preview, and download a new livery
package to extract into your `Community` folder.

**Live app:** https://madmonkeyfpv.github.io/Livery-Legend-App/

Everything runs locally in your browser. Your aircraft files are never uploaded anywhere.

> **Rights and usage.** You are responsible for the rights to any artwork you use. Do not
> distribute or sell liveries that contain logos, trademarks or artwork you do not have rights
> to. Livery Legend ships no logos and no operator presets; logos the AI finds online belong to
> their owners.

## Using it

0. **Describe a livery (optional).** Type a prompt such as *"create a retro looking 1960s livery
   for this aircraft"*, or name a real operator and era. An AI (Claude, with web search) researches
   it and fills in every design setting, finds logo images and loads them as logo layers. Only
   the prompt text and the aircraft name are sent; you can do this before or after uploading.
   Everything it sets stays editable.
1. **Upload** a `.zip` of the aircraft package: its `SimObjects` folder plus `manifest.json` and
   `layout.json`. The zip may wrap everything in the package folder or not. Multi-GB zips are
   fine: only the zip directory is read up front and individual files are inflated on demand.
2. **Choose the aircraft** (folders under `SimObjects/Airplanes/*`; existing liveries with
   `[VARIATION] base_container` are skipped) and load its model.
3. **Design**: fuselage and belly, cheatlines, a fuselage swoosh that can continue up the fin,
   tail-fin designs, engine cowlings and pylons, wing upper/lower surfaces, wingtips (one colour
   or two-tone), titles and registration. The two preview views (front-left, rear-right) update
   live; drag to orbit, scroll to zoom, double-click to reset.
4. **Export** a zip and extract it into `Community`. It contains only a new package; nothing
   from the original aircraft is modified or copied.

### Exported package

```
<creator>-livery-<aircraft>-<livery>/
  manifest.json            dependency on the base package; "liverycreator_build": {"demo": true}
  layout.json              every file except itself and manifest.json (path, size, FILETIME date)
  SimObjects/Airplanes/<BaseFolder>_<livery>/
    aircraft.cfg           [VERSION], [VARIATION] base_container="..\<BaseFolder>", [FLTSIM.0]
    texture.<livery>/
      <same names as the base albedo sheets>.DDS   single-level BC1 (DXT1), no mips
      <file>.DDS.json      {"Version":2,"SourceFileDate":…,"Flags":["FL_BITMAP_COMPRESSION"]}
      <file>.DDS.FLAGS     _DEFAULT=+NOMIPMAP
      texture.cfg          fallbacks: base texture folder, then the base texture.cfg chain
      thumbnail.JPG        1624×584
      thumbnail_small.JPG  600×216
```

`panel` and `sound` are omitted so they inherit from the base aircraft. The dependency name is
the base package's folder name (taken from the zip's wrapping folder, editable in the export
form), falling back to the base manifest's title.

### Demo build

This build is a demo: a semi-transparent diagonal "DEMO" watermark is baked into every exported
texture, the thumbnails and the preview as the final, non-optional render stage. Paid unlock is
not implemented yet.

## How it works

* **Discovery** (`src/msfs`): `aircraft.cfg` → `model.cfg` → exterior XML → `<LOD ModelFile>` and
  `<MergeModel>` glTFs (relative paths, often into sibling aircraft folders), `texture.cfg`
  fallback chains, and `ANIM_NAME`/`ANIM_DEFAULT` pairs (following `<IncludeBase RelativeFile>`).
* **glTF** (`src/gltf`): handles Asobo "optimized" files: half-float UVs in SHORT accessors,
  byte normals divided by 127, shared index/vertex buffers sliced per primitive with
  `extras.ASOBO_primitive` (`StartIndex`, `PrimitiveCount`, `BaseVertexIndex`), absolute image
  URIs, `MSFT_texture_dds`, invisible/decal materials, hidden LOD/blurred/light/GSE nodes,
  mesh nodes outside the scene, merged parts placed on renamed anchors, skins whose vertex space
  is ambiguous, and the default animation pose (frames at 30 fps).
* **Projection painting** (`src/paint`): the model's triangles are rasterised in UV space so
  every texel knows its side-view position (L nose→tail, Y keel→crown with the fin above 1,
  lateral distance, facing). The design is drawn once in a straightened side view and sampled
  per texel, so stripes line up across sheet seams, tapers and onto the fin. Wings are painted
  by facing outboard of the fuselage; engines and pylons by mesh node. Texels shared with parts
  more than 0.9 fuselage heights from the centreline are left unpainted on fuselage/fin sheets.
  The paint layer is multiplied over the base sheet once, preserving baked panel lines and AO.
* **DDS** (`src/dds`): decodes BC1/BC2/BC3 and 32-bit (BC7 falls back to grey), picking a mip
  or downsampling while decoding; encodes single-level BC1 in TypeScript.

### AI proxy (`worker/`)

The static site can't hold an API key, so AI requests go through a small Cloudflare Worker:

* `POST /design` calls `claude-opus-5-5` with the web search and web fetch tools and a strict
  `submit_livery` tool whose schema is `src/ai/schema.ts`; the app validates and clamps the result
  (`src/ai/apply.ts`) before applying it. Server-side refusal fallbacks are enabled
  (`fallbacks: "default"`).
* `GET /image?url=` fetches a logo image (public http(s) hosts only, images only, up to 8 MB) so the
  browser can paint it. The app removes plain white backgrounds and trims the image.

Deploy it once:

```sh
cd worker
npm install
npx wrangler secret put ANTHROPIC_API_KEY   # your Claude API key
# edit ALLOWED_ORIGINS in wrangler.toml if your Pages origin differs
npx wrangler deploy
```

Then set the repository variable **AI_ENDPOINT** (Settings → Secrets and variables → Actions →
Variables) to the worker URL and re-run the Pages workflow. Without it, the AI box is hidden.
Requests are limited per IP (5 a minute, `wrangler.toml`) and only accepted from
`ALLOWED_ORIGINS`; each generation costs Claude API usage on your account.

### Aircraft profiles

Detection is automatic. For refinements, load a JSON profile before loading the model (the
"Download a profile template" link gives you a starting point with the detected sheet classes):

```json
{
  "name": "My aircraft type",
  "match": { "folder": "^MyAircraftFolder$" },
  "anchors": { "merged_root_node": "base_anchor_node" },
  "animDefaults": { "gear_anim_name": 0 },
  "nodeClasses": { "pylon": "pylon", "nacelle|cowl": "engine" },
  "sheetClasses": { "MY_FUSELAGE_ALBD.PNG.DDS": "fuselage", "MY_DECALS_ALBD.PNG.DDS": "skip" },
  "registration": { "L": 0.72, "Y": 0.79, "height": 0.11 },
  "titles": { "L": 0.3, "Y": 0.79, "height": 0.15 },
  "windowLineY": 0.6
}
```

Classes: `fuselage`, `fin`, `wing`, `wingtip`, `engine`, `pylon`, `gear`, `noseDoor`, `other`
(plus `skip` for sheets). A built-in profile for the Fenix A320 (IAE) is in
`src/profiles/fenix-a320.json`.

## Development

```sh
npm install
npm run dev       # local dev server
npm test          # Vitest: parsers, glTF slicing/skinning, DDS round-trip, package writer, painting, AI validation
# AI locally: run `npx wrangler dev` in worker/ (ANTHROPIC_API_KEY in worker/.dev.vars,
# ALLOWED_ORIGINS including http://localhost:5173), then:
VITE_AI_ENDPOINT=http://localhost:8787 npm run dev
npm run build     # type-check and build to dist/
```

Deployment: `.github/workflows/deploy.yml` tests, builds and deploys `dist/` to GitHub Pages on
every push to `main`. In the repository settings, set **Pages → Build and deployment → Source**
to **GitHub Actions** once.
