// node rimg.cjs in.svg out.png H -> renders an SVG file at height H (width by aspect), transparent
const { chromium } = require('playwright');
(async () => {
  const a = process.argv.slice(2);
  const b = await chromium.launch(); const p = await b.newPage();
  for (let i = 0; i < a.length; i += 3) {
    const [inp, out, H] = [a[i], a[i + 1], +a[i + 2]];
    require('fs').writeFileSync(__dirname + '/_r.html', `<html><body style="margin:0;background:transparent"><img id=i src="file://${inp}" style="height:${H}px;display:block"></body></html>`);
    await p.goto('file://' + __dirname + '/_r.html');
    await p.waitForFunction(() => document.getElementById('i').complete);
    const w = await p.evaluate(() => document.getElementById('i').getBoundingClientRect().width);
    await p.setViewportSize({ width: Math.ceil(w), height: H });
    await p.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: Math.ceil(w), height: H } });
  }
  await b.close();
})();
