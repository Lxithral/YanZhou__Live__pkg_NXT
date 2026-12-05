const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { runBrowserTask } = require('./browser-fixture.cjs');

// A scrollable panel is intentional. Its controls must remain reachable after
// scrolling; only clipping that cannot be scrolled into view is a failure.
const inspect = `(() => {
  const issues = [];
  const viewport = { left:0, top:0, right:innerWidth, bottom:innerHeight };
  const width = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > width + 2) issues.push('page overflows horizontally by ' + (document.documentElement.scrollWidth - width) + 'px');
  const controls = [...document.querySelectorAll('button, input, select, textarea, summary, .page-nav a')].filter(el =>
    el.checkVisibility() && !el.closest('[hidden], [inert], dialog:not([open])') && !el.closest('.preview-canvas, #overlay-canvas') && getComputedStyle(el).pointerEvents !== 'none');
  for (const el of controls) {
    el.scrollIntoView({block:'nearest', inline:'nearest'});
    const rect = el.getBoundingClientRect();
    const clip = {...viewport};
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent), box = parent.getBoundingClientRect();
      if (/(hidden|clip|auto|scroll)/.test(style.overflowX)) { clip.left = Math.max(clip.left, box.left); clip.right = Math.min(clip.right, box.right); }
      if (/(hidden|clip|auto|scroll)/.test(style.overflowY)) { clip.top = Math.max(clip.top, box.top); clip.bottom = Math.min(clip.bottom, box.bottom); }
    }
    const name = el.id || el.dataset.focusKey || el.getAttribute('aria-label') || el.textContent.trim().slice(0,40) || el.tagName;
    if (rect.width <= 0 || rect.height <= 0 || Math.min(rect.right,clip.right) - Math.max(rect.left,clip.left) < Math.min(20,rect.width) - 2 || Math.min(rect.bottom,clip.bottom) - Math.max(rect.top,clip.top) < Math.min(20,rect.height) - 2) issues.push(name + ': unreachable after scrolling');
    if (rect.left < clip.left - 2 || rect.right > clip.right + 2) issues.push(name + ': horizontally clipped');
  }
  for (const el of document.querySelectorAll('.properties-panel, .module-list, .module-panel, .lyric-scroll, .stage-list')) el.scrollTop = 0;
  window.scrollTo(0,0);
  return { viewport:[innerWidth,innerHeight], controls:controls.length, issues:[...new Set(issues)] };
})()`;

runBrowserTask('layout-check', async ({ page, modules, output }) => {
  const report = [];
  const control = await page('control.html');
  const lyrics = await page('lyrics.html');
  const sizes = [[2560,1440], [1920,1080], [1536,864], [1366,768], [1100,800], [760,900], [390,844]];
  for (const theme of ['light', 'dark']) {
    await control.theme(theme);
    await lyrics.theme(theme);
    for (const [width, height] of sizes) {
      await control.resize(width, height);
      for (const module of modules) {
        await control.click(`[data-module-button="${module}"]`);
        // Exercise the full settings panel, including collapsed advanced fields.
        await control.evaluate(`document.querySelectorAll('[data-module-panel]:not([hidden]) details.settings-section').forEach(el => el.open = true)`);
        const result = await control.evaluate(inspect);
        report.push({ page:'control', theme, module, ...result });
      }
      await lyrics.resize(width, height);
      report.push({ page:'lyrics', theme, ...await lyrics.evaluate(inspect) });
      if (width === 1920 || width === 390) {
        await control.click('[data-module-button="hosts"]');
        await control.screenshot(path.join(output, `control-${theme}-${width}.png`));
        await lyrics.screenshot(path.join(output, `lyrics-${theme}-${width}.png`));
      }
      const current = report.slice(-8);
      console.log(`${theme} ${width}x${height}: ${current.reduce((sum,row) => sum + row.controls,0)} controls, ${current.reduce((sum,row) => sum + row.issues.length,0)} issues`);
    }
  }
  await fs.writeFile(path.join(output, 'layout-report.json'), JSON.stringify(report, null, 2));
  const issues = report.flatMap(row => row.issues.map(issue => `${row.page}/${row.module || 'desk'} ${row.theme} ${row.viewport.join('x')}: ${issue}`));
  assert.equal(issues.length, 0, issues.join('\n'));
  console.log(`All ${report.length} layout scenarios passed. Report and screenshots: tools/.tmp/`);
}).catch(error => { console.error(error); process.exitCode = 1; });
