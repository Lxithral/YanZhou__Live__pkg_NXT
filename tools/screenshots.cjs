const path = require('node:path');
const { ROOT, runBrowserTask } = require('./browser-fixture.cjs');

runBrowserTask('screenshots', async ({ page, patch }) => {
  const directory = path.join(ROOT, 'docs/screenshots');
  await patch('logo', { title: '烟洲校园艺术节' });
  const control = await page('control.html');
  await control.theme('light');
  await control.click('[data-module-button="hosts"]');
  await control.screenshot(path.join(directory, 'control-panel.png'));

  const lyrics = await page('lyrics.html');
  await lyrics.theme('light');
  await lyrics.screenshot(path.join(directory, 'lyrics-desk.png'));

  const overlay = await page('overlay.html', { transparent: true });
  await overlay.wait(`document.querySelector('.solo-name-text')?.textContent === '林知夏' && document.querySelector('.lyrics-main')?.textContent.includes('把此刻写进我们的篇章')`, 'demonstration output');
  await overlay.screenshot(path.join(directory, 'overlay-modules.png'));
  console.log('Updated docs/screenshots/{control-panel,lyrics-desk,overlay-modules}.png (1920x1080).');
}).catch(error => { console.error(error); process.exitCode = 1; });
