// Render flyer.html (self-contained, images embedded) to the published PNG and PDF.
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.resolve(__dirname, '../../node_modules/playwright'));
const OUT = path.resolve(__dirname, '../../site/static/flyers');
(async () => {
  const exe = process.env.CHROME_BIN || undefined;
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const page = await browser.newPage({ deviceScaleFactor: 1080 / 640 });
  await page.setViewportSize({ width: 760, height: 1000 });
  const html = fs.readFileSync(path.join(__dirname, 'flyer.html'), 'utf8');
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>@page{size:640px 800px;margin:0}html,body{background:none!important}.stage{padding:0!important}.flyer{box-shadow:none!important}</style></head><body style="margin:0">' + html + '</body></html>', { waitUntil: 'load' });
  await (await page.$('.flyer')).screenshot({ path: path.join(OUT, 'adult-languages-january-2027.png') });
  await page.pdf({ path: path.join(OUT, 'adult-languages-january-2027.pdf'), width: '640px', height: '800px', printBackground: true, pageRanges: '1' });
  await browser.close();
  console.log('Rebuilt', OUT + '/adult-languages-january-2027.{png,pdf}');
})();
