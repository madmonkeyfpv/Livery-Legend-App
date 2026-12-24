#!/usr/bin/env python3
"""Build the compact kit assets the app needs from the official NVAN A320 paint kit.

Usage:
    python3 tools/build_kit_assets.py <path to a320-professional-paint-kit> <output dir, e.g. app/kit>

Needs: psd-tools, numpy, pillow, scipy  (pip install psd-tools scipy)

For every sheet (a320_fuselage, a320_tail, a320_wings, a320_engines_cfm/_iae/_leap) it writes
  <sheet>.white.png      RGB   the 'White aircraft' layer (bottom of the template)
  <sheet>.details.png    RGBA  the 'DETAILS (keep visible)' layer (sits on top of the paint)
  <sheet>.g-names.png    RGBA  guide layer 'Names'
  <sheet>.g-outlines.png RGBA  guide layer 'Outlines'
  <sheet>.g-keep.png     L     guide layer 'Keep clear' as codes 0 none, 1 red (keep logos away), 2 grey (hidden)
  <sheet>.g-shading.png  L     guide layer 'Shading' (black) as its alpha
  <sheet>.zones.png      L     bits 0-1: 0 not used, 1 paint here, 2 keep logos away, 3 hidden on the aircraft
                               bit 7: stencil marking pixel of the details layer (recoloured on dark paint)
  <sheet>.blank-1k.png   RGB   1024 px blank (white aircraft + details) for thumbnails
  <sheet>.guides-2k.png  RGBA  2048 px composite of all guide layers, for the viewer overlay
  <sheet>.sig.png        RGB   128 px blank, used to recognise unnamed files
and index.json with the guide layer colours, the marking colours and the sheet geometry.
"""
import json
import os
import sys

import numpy as np
from PIL import Image
from psd_tools import PSDImage
from scipy import ndimage as nd

SHEETS = ["a320_fuselage", "a320_tail", "a320_wings", "a320_engines_cfm", "a320_engines_iae", "a320_engines_leap"]
UNUSED = (206, 211, 217)
KEEP_RED = (226, 48, 48, 105)
KEEP_GREY = (120, 130, 142, 190)


def layer_rgba(psd, layer):
    im = layer.topil().convert("RGBA")
    full = Image.new("RGBA", (psd.width, psd.height), (0, 0, 0, 0))
    full.paste(im, (layer.left, layer.top))
    return np.array(full)


def layers_of(psd):
    out = {}
    for l in psd.descendants():
        if l.is_group():
            continue
        key = l.name.split(" ")[0].lower()
        out[key] = layer_rgba(psd, l)
    return out


def over(dst_rgb, src_rgba):
    a = src_rgba[..., 3:4].astype(np.float32) / 255.0
    return dst_rgb.astype(np.float32) * (1 - a) + src_rgba[..., :3].astype(np.float32) * a


def marking_mask(det):
    """Small red or near-black stencils of the details layer (exit markings, arrows, placards)."""
    r, g, b, a = [det[..., i].astype(np.int32) for i in range(4)]
    red = (r > 140) & (r - g > 60)
    dark = (r < 70) & (g < 70) & (b < 70)
    cand = (a > 0) & (red | dark)
    lab, n = nd.label(cand, structure=np.ones((3, 3)))
    if n == 0:
        return np.zeros(cand.shape, bool)
    idx = np.arange(1, n + 1)
    size = nd.sum(np.ones(lab.shape, np.float32), lab, idx)
    amean = nd.mean(a.astype(np.float32), lab, idx)
    keep = (size >= 20) & (size <= 1000) & (amean >= 150)
    table = np.zeros(n + 1, bool)
    table[1:] = keep
    return table[lab]


def main():
    kit, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    index = {
        "kit": "nvan/a320-professional-paint-kit",
        "size": 4096,
        "unused": UNUSED,
        "keepRed": KEEP_RED,
        "keepGrey": KEEP_GREY,
        "markingLight": [246, 246, 246],
        "sheets": {},
    }
    for sheet in SHEETS:
        psd = PSDImage.open(os.path.join(kit, "templates", sheet + ".psd"))
        L = layers_of(psd)
        white = L["white"][..., :3]
        det = L["details"]
        Image.fromarray(white, "RGB").save(os.path.join(out, sheet + ".white.png"), optimize=True)
        Image.fromarray(det, "RGBA").save(os.path.join(out, sheet + ".details.png"), optimize=True)
        Image.fromarray(L["names"], "RGBA").save(os.path.join(out, sheet + ".g-names.png"), optimize=True)
        Image.fromarray(L["outlines"], "RGBA").save(os.path.join(out, sheet + ".g-outlines.png"), optimize=True)
        keep = L["keep"]
        code = np.zeros(keep.shape[:2], np.uint8)
        code[(keep[..., 3] > 0) & (keep[..., 0] > 180)] = 1
        code[(keep[..., 3] > 0) & (keep[..., 0] <= 180)] = 2
        # the layer must be exactly reproducible from the codes
        rebuilt = np.zeros_like(keep)
        rebuilt[code == 1] = KEEP_RED
        rebuilt[code == 2] = KEEP_GREY
        assert np.array_equal(rebuilt, keep), sheet + ": Keep clear layer has unexpected colours"
        Image.fromarray(code, "L").save(os.path.join(out, sheet + ".g-keep.png"), optimize=True)
        sh = L["shading"]
        assert sh[..., :3][sh[..., 3] > 0].max() == 0, sheet + ": Shading layer is not black"
        Image.fromarray(sh[..., 3], "L").save(os.path.join(out, sheet + ".g-shading.png"), optimize=True)

        unused = np.all(white == np.array(UNUSED, np.uint8), axis=2)
        zones = np.full(code.shape, 1, np.uint8)
        zones[code == 1] = 2
        zones[code == 2] = 3
        zones[unused & (code == 0)] = 0
        marks = marking_mask(det)
        zones[marks] |= 0x80
        Image.fromarray(zones, "L").save(os.path.join(out, sheet + ".zones.png"), optimize=True)

        blank = over(white, det)
        blank8 = np.clip(blank + 0.5, 0, 255).astype(np.uint8)
        ref = np.array(Image.open(os.path.join(kit, "blank", sheet + ".png")).convert("RGB")).astype(np.int32)
        diff = np.abs(ref - blank8.astype(np.int32)).max()
        assert diff <= 1, f"{sheet}: blank composite differs from the kit's blank picture by {diff}"
        Image.fromarray(blank8).resize((1024, 1024), Image.LANCZOS).save(os.path.join(out, sheet + ".blank-1k.png"), optimize=True)
        Image.fromarray(blank8).resize((128, 128), Image.BOX).save(os.path.join(out, sheet + ".sig.png"))

        g = np.zeros(white.shape[:2] + (4,), np.float32)  # premultiplied composite of the guide group
        for layer in (sh, rebuilt, L["outlines"], L["names"]):
            a = layer[..., 3:4].astype(np.float32) / 255
            g[..., :3] = layer[..., :3].astype(np.float32) * a + g[..., :3] * (1 - a)
            g[..., 3:4] = a + g[..., 3:4] * (1 - a)
        rgb = np.where(g[..., 3:4] > 0, g[..., :3] / np.maximum(g[..., 3:4], 1e-6), 0)
        guides = np.concatenate([rgb, g[..., 3:4] * 255], axis=2)
        guides = np.clip(guides + 0.5, 0, 255).astype(np.uint8)
        Image.fromarray(guides, "RGBA").resize((2048, 2048), Image.LANCZOS).save(os.path.join(out, sheet + ".guides-2k.png"), optimize=True)

        # what the blank looks like with the guides left visible, for recognising such exports
        gp = guides[..., 3:4].astype(np.float32) / 255
        guided = np.clip(guides[..., :3].astype(np.float32) * gp + blank * (1 - gp) + 0.5, 0, 255).astype(np.uint8)
        rng = np.random.default_rng(320)
        ys, xs = np.nonzero((det[..., 3] == 255) & ~marks)
        pick = rng.choice(len(ys), size=min(3000, len(ys)), replace=False)
        det_samples = [[int(xs[i]), int(ys[i])] + det[ys[i], xs[i], :3].tolist() + guided[ys[i], xs[i]].tolist() for i in sorted(pick)]
        ys, xs = np.nonzero((zones & 3) == 0)
        pick = rng.choice(len(ys), size=min(3000, len(ys)), replace=False) if len(ys) else []
        unused_samples = [[int(xs[i]), int(ys[i])] + guided[ys[i], xs[i]].tolist() for i in sorted(pick)]
        index["sheets"][sheet] = {
            "zoneCounts": {str(k): int(((zones & 3) == k).sum()) for k in range(4)},
            "markingPixels": int(marks.sum()),
            "detailSamples": det_samples,
            "unusedSamples": unused_samples,
        }
        print(sheet, "done; markings", int(marks.sum()))
    # the kit's finished example livery, for the app's "try the example" button
    ex_in = os.path.join(kit, "example", "ACME Airlines")
    ex_out = os.path.join(out, "example")
    os.makedirs(ex_out, exist_ok=True)
    for name in os.listdir(ex_in):
        with open(os.path.join(ex_in, name), "rb") as src, open(os.path.join(ex_out, name), "wb") as dst:
            dst.write(src.read())
    with open(os.path.join(out, "index.json"), "w") as f:
        json.dump(index, f, separators=(",", ":"))


if __name__ == "__main__":
    main()
