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
4. `remap_fenix.py 1024`, `remap_fenix_tail.py 1024`, `remap_asobo_tail.py 1024`: the maps, as `.npy`.
   Texels with no source are filled from the nearest mapped point on the aircraft.
5. `export_map.py <map.npy> <app/remap/...map.gz>`.

To check a map: `apply.py` rebuilds a sheet from decoded textures, and `render.py` draws the NVAN model
with the result, which is how the fit along the cheatline, titles and fin was judged.

The MSFS A320neo fuselage has no map: Asobo cut it into many small pieces and its 3D model is not
published, so there is nothing to fit them against.
