// node render.cjs in.svg out.png W H  -> renders an SVG (with fonts next to it) to a transparent PNG
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
(async () => {
  const jobs = [];
  for (let i = 2; i < process.argv.length; i += 4) jobs.push(process.argv.slice(i, i + 4));
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const [inp, out, W, H] of jobs) {
    const svg = fs.readFileSync(inp, 'utf8');
    const html = `<!doctype html><html><head><style>
@font-face{font-family:Lobster;src:url(fonts/lobster.woff2)}
@font-face{font-family:Yellowtail;src:url(fonts/yellowtail.woff2)}
@font-face{font-family:Oswald;font-weight:600;src:url(fonts/oswald600.woff2)}
@font-face{font-family:RobotoC;font-weight:700;src:url(fonts/robotoc700.woff2)}
html,body{margin:0;background:transparent}svg{display:block}</style></head><body>${svg}</body></html>`;
    const hp = path.join(__dirname, '_tmp.html');
    fs.writeFileSync(hp, html);
    await page.setViewportSize({ width: +W, height: +H });
    await page.goto('file://' + hp);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(100);
    await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: +W, height: +H } });
  }
  await browser.close();
})();
