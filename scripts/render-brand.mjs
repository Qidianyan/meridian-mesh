import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { findLocalChromium, MACOS_SAFE_CHROMIUM_ARGS } from './chrome-finder.mjs';

const root = resolve(import.meta.dirname, '..');
const cfgPath = join(root, 'design', 'logo', 'brand.json');
const dir = dirname(cfgPath);
const c = JSON.parse(readFileSync(cfgPath, 'utf8'));

const vars = (v) => `--a:${v.a};--b:${v.b || v.a};--c:${v.c || v.b || v.a}`;
const scale = c.markScale || 0.68;
const fontCssPath = pathToFileURL(
  join(root, 'node_modules', '@fontsource', 'space-grotesk', '700.css')
).href;

const html = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="${fontCssPath}">
<style>
html,body{margin:0}
.icon{width:1024px;height:1024px;display:grid;place-items:center;overflow:hidden;position:relative}
.icon svg{width:${Math.round(1024 * scale)}px;height:${Math.round(1024 * scale)}px;position:relative}
.v{display:none}:target{display:grid}
#sheet{width:1600px;height:1000px;background:${c.sheetBg};padding:64px;box-sizing:border-box;grid-template-columns:1fr 1fr;gap:40px;align-content:start}
.tile{background:#fff;border:1px solid #DCD6CB;padding:40px;display:flex;align-items:center;gap:24px;min-height:160px}
.tile.dark{background:${c.darkTile};color:#FAF8F4;border-color:#1E1B18}
.word{${c.wordCss};font-size:78px;line-height:1;white-space:nowrap}
.m{width:108px;height:108px;flex:none}.m svg{width:100%;height:100%}
.icons{display:flex;gap:28px;align-items:end}.icons img{border-radius:18%;display:block;border:1px solid rgba(30,27,24,0.12)}
.note{font:400 22px/1.5 -apple-system,sans-serif;color:#5E564D;display:block}
.sw{display:flex;gap:12px;margin-top:28px;flex-wrap:wrap}.sw i{width:56px;height:56px;display:block;outline:1px solid rgba(30,27,24,0.12)}
</style></head><body>
${Object.entries(c.icons)
  .map(([k, v]) => `<div id="${k}" class="v icon" style="background:${v.bg};${vars(v)}">${c.mark}</div>`)
  .join('\n')}
<div id="mark-ink" class="v icon" style="background:transparent;${vars(c.ink)}">${c.mark}</div>
<div id="sheet" class="v">
  <div class="tile"><span class="m" style="${vars(c.ink)}">${c.mark}</span><span class="word" style="color:${c.ink.wordColor}">${c.word}</span></div>
  <div class="tile dark"><span class="m" style="${vars(c.white)}">${c.mark}</span><span class="word">${c.word}</span></div>
  <div class="tile" style="flex-direction:column;align-items:flex-start">
    <div class="icons">
      <img src="${c.slug}-app-icon-default-1024.png" width="160">
      <img src="${c.slug}-app-icon-dark-1024.png" width="110">
      <img src="${c.slug}-app-icon-tinted-1024.png" width="110">
      <img src="${c.slug}-app-icon-default-1024.png" width="60">
    </div>
    <div class="sw">${c.swatches.map((s) => `<i style="background:${s}"></i>`).join('')}</div>
  </div>
  <div class="tile note">${c.note}</div>
</div></body></html>`;

const htmlPath = join(dir, 'brand.html');
writeFileSync(htmlPath, html);

const svgFor = (v) =>
  c.mark
    .replace(/var\(--a\)/g, v.a)
    .replace(/var\(--b\)/g, v.b || v.a)
    .replace(/var\(--c\)/g, v.c || v.b || v.a)
    .replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');

writeFileSync(join(dir, `${c.slug}-mark.svg`), svgFor(c.ink));
writeFileSync(join(dir, `${c.slug}-mark-white.svg`), svgFor(c.white));

const browser = await chromium.launch({
  executablePath: findLocalChromium(),
  headless: true,
  args: MACOS_SAFE_CHROMIUM_ARGS,
});

try {
  const shot = async (hash, out, width, height, omitBackground = false) => {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(`${pathToFileURL(htmlPath).href}#${hash}`);
    await page.evaluate(() =>
      Promise.all([
        document.fonts.ready,
        ...[...document.images].map((img) => img.decode().catch(() => {})),
      ])
    );
    await page.screenshot({ path: join(dir, out), omitBackground });
    await page.close();
    console.log('Rendered brand asset:', out);
  };

  for (const key of Object.keys(c.icons)) {
    await shot(key, `${c.slug}-app-icon-${key}-1024.png`, 1024, 1024);
  }
  await shot('mark-ink', `${c.slug}-mark.png`, 1024, 1024, true);
  await shot('sheet', `${c.slug}-brand-sheet.png`, 1600, 1000);
} finally {
  await browser.close();
}
