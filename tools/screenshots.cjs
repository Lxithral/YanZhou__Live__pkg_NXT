const path = require('node:path');
const { ROOT, runBrowserTask } = require('./browser-fixture.cjs');

runBrowserTask('screenshots', async ({ page, patch }) => {
  const directory = path.join(ROOT, 'docs/screenshots');
  await patch('logo', { variant: 'rhythm', title: 'YZBTVS', subtitle: '' });
  await patch('eventMark', { label: '烟洲中学', title: '第五届歌手大赛', x: 1340, y: 940 });
  await patch('scoreboard', { visible: true, viewMode: 'ranking', x: 1380, y: 76, scale: 0.92 });
  await patch('ticker', { visible: false });

  const demoScenes = JSON.stringify({
    'slot-1': {
      name: '演唱中',
      visible: { logo: true, hosts: false, program: true, lyrics: true, speech: false, eventMark: true, countdown: false, ticker: false, scoreboard: false },
    },
  });

  // 先打开歌词台设置浅色主题与示例场景槽，同源后续页面直接按真实状态首帧加载
  const lyrics = await page('lyrics.html');
  await lyrics.theme('light');
  await lyrics.evaluate(`localStorage.setItem('yanzhou:custom-scenes-v2', ${JSON.stringify(demoScenes)})`);
  await lyrics.screenshot(path.join(directory, 'lyrics-desk.png'));

  const control = await page('control.html');
  await control.click('[data-module-button="hosts"]');
  await control.wait(`document.querySelector('.logo-rhythm') && !document.querySelector('.logo-rhythm').hidden`, 'rhythm logo rendered');
  await control.screenshot(path.join(directory, 'control-panel.png'));

  const dock = await page('dock.html', { width: 380, height: 830 });
  await dock.screenshot(path.join(directory, 'obs-dock.png'));

  const overlay = await page('overlay.html', { transparent: true });
  await overlay.wait(`document.querySelector('.solo-name-text')?.textContent === '林知夏' && document.querySelector('.lyrics-main')?.textContent.includes('把此刻写进我们的篇章') && document.querySelector('.scoreboard-board .sb-card') && (() => { const img = document.querySelector('.logo-rhythm'); return img && !img.hidden && img.complete && img.naturalWidth > 0; })()`, 'demonstration output');
  await overlay.screenshot(path.join(directory, 'overlay-modules.png'));
  console.log('Updated docs/screenshots/{control-panel,lyrics-desk,obs-dock,overlay-modules}.png.');
}).catch(error => { console.error(error); process.exitCode = 1; });
