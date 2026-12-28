# Render every converted livery in <out dir> (default direct/) on NVAN's model and make the QC montages
# qc/<name>_A.png .. _F.png. Run from the working folder; PYTHON overrides the interpreter.
#   bash qc_all.sh [out dir]
P="${PYTHON:-python}"
OUT="${1:-direct}"
mkdir -p qc
V="left right fin_l fin_r nose_l nose_r nose_low_l nose_low_r nose_top title_l title_r split_l split_r exits_l exits_r wing_l wing_r crest_l crest_r tail_l tail_r tail_behind cone_back tail_zoom tail_side_low fin_tip_l fin_tip_r fin_top belly top"
for dir in "$OUT"/*/; do
  dir="${dir%/}"; pre="q_$(basename "$dir" | tr -c 'A-Za-z0-9-' '_')"
  "$P" qc.py "$dir" "qc/$pre" $V > /dev/null 2>&1
  ( cd qc && "$P" ../montage.py ${pre}_A.png ${pre}_left.png ${pre}_right.png ${pre}_nose_l.png ${pre}_nose_r.png ${pre}_title_l.png ${pre}_title_r.png \
    && "$P" ../montage.py ${pre}_B.png ${pre}_split_l.png ${pre}_split_r.png ${pre}_exits_l.png ${pre}_exits_r.png ${pre}_wing_l.png ${pre}_wing_r.png \
    && "$P" ../montage.py ${pre}_C.png ${pre}_tail_l.png ${pre}_tail_r.png ${pre}_tail_behind.png ${pre}_cone_back.png ${pre}_tail_zoom.png ${pre}_tail_side_low.png \
    && "$P" ../montage.py ${pre}_D.png ${pre}_fin_tip_l.png ${pre}_fin_tip_r.png ${pre}_crest_l.png ${pre}_crest_r.png ${pre}_nose_top.png ${pre}_belly.png \
    && "$P" ../montage.py ${pre}_E.png ${pre}_nose_low_l.png ${pre}_nose_low_r.png ${pre}_fin_top.png ${pre}_top.png \
    && "$P" ../montage.py ${pre}_F.png ${pre}_fin_l.png ${pre}_fin_r.png ${pre}_tail_behind.png ${pre}_cone_back.png )
  echo "done $pre"
done
