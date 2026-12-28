# Fenix A320 → NVAN A320 Professional converter

Python scripts Claude uses to convert Fenix A320 liveries into the NVAN paint-kit format and check them on NVAN's 3D
model. Read [docs/FENIX-TO-NVAN-CONVERSION.md](../../docs/FENIX-TO-NVAN-CONVERSION.md) first: section 0 is the
workflow, and the rest are the rules each script follows and why.

The scripts are run from a working folder (`.work/`, git-ignored). It holds the data measured from NVAN's model and
the Fenix reference sheets, none of which may be committed. Needs Python 3 with numpy, scipy and Pillow.
