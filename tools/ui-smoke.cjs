const assert = require('node:assert/strict');
const path = require('node:path');
const { runBrowserTask, waitFor } = require('./browser-fixture.cjs');

runBrowserTask('ui-smoke', async ({ page, state, patch, command, modules, output }) => {
  let checks = 0;
  const check = (name, value) => { assert.ok(value, name); checks += 1; console.log(`PASS ${name}`); };
  const saved = (predicate, label) => waitFor(async () => { const current = await state(); return predicate(current) && current; }, label);
  const control = await page('control.html');
  const overlay = await page('overlay.html', { transparent: true });
  check('seven module tabs', await control.evaluate(`document.querySelectorAll('[data-module-button]').length === 7`));
  for (const id of modules) {
    await control.click(`[data-module-button="${id}"]`);
    check(`${id} tab opens its settings`, await control.evaluate(`[...document.querySelectorAll('[data-module-panel]')].filter(p => !p.hidden).map(p => p.dataset.modulePanel).join(',') === ${JSON.stringify(id)}`));
  }

  await control.click('[data-module-button="logo"]');
  await control.fill('#logoTitle', '烟洲校园艺术节');
  await saved((value) => value.settings.modules.logo.title === '烟洲校园艺术节' && value.savedRevision === value.revision, 'logo title saved');
  await overlay.wait(`document.getElementById('overlay-canvas').textContent.includes('烟洲校园艺术节')`, 'logo reaches output');
  check('logo edit reaches disk and output', true);
  await control.fill('#logoVariant', 'rhythm', 'change');
  await saved((value) => value.settings.modules.logo.variant === 'rhythm', 'rhythm logo');
  await control.fill('#logoVariant', 'school', 'change');
  await saved((value) => value.settings.modules.logo.variant === 'school', 'school logo');
  check('both logo variants can be selected', true);

  await control.click('[data-module-button="hosts"]');
  await control.fill('#hostsEnter', 'slide-right', 'change');
  await saved((value) => value.settings.modules.hosts.animation.enter === 'slide-right', 'hosts animation');
  check('current animation controls save', true);
  await patch('hosts', { slotCount: 2, activeSlot: 0 });
  await command('hosts:manage', { action: 'slot', index: 3, patch: { hidden: true } });
  await control.wait(`document.querySelector('.stage-slot[data-slot="0"]')?.dataset.state === 'live'`, 'initial host slot');
  await control.click('.stage-slot[data-slot="3"]');
  await saved((value) => {
    const hosts = value.settings.modules.hosts;
    return hosts.activeSlot === 3 && hosts.slotCount === 4 && !hosts.slots[3].hidden;
  }, 'fourth host enabled and selected');
  await overlay.wait(`document.querySelector('.solo-name-text')?.textContent === '许清和'`, 'selected host output');
  check('selecting a previously disabled host slot produces output', true);
  await control.click('.stage-slot[data-slot="1"]');
  await overlay.wait(`document.querySelector('.solo-name-text')?.textContent === '陈星河'`, 'second host output');
  check('host switch reaches output', true);

  await control.click('[data-module-button="program"]');
  await control.click('.stage-quick-cell[data-record-id="demo-program-3"]');
  await saved((value) => value.settings.modules.program.selectedId === 'demo-program-3', 'program switch');
  check('program quick switch saves the selected record', true);
  await control.click('#programAutoHideAfterTear');
  await saved((value) => value.settings.modules.program.autoHideAfterTear, 'ticket auto hide');
  await control.click('#programTear');
  await saved((value) => value.stage.ticket.tornAt !== null, 'ticket torn');
  await saved((value) => !value.settings.modules.program.visible, 'ticket automatically hides');
  check('tearing the ticket automatically hides the program', true);
  await control.click('#moduleVisible');
  await saved((value) => value.settings.modules.program.visible, 'program restored');

  await control.click('[data-module-button="countdown"]');
  await control.fill('#countdownLabel', '距离演出');
  await saved((value) => value.settings.modules.countdown.label === '距离演出', 'countdown label');
  await overlay.wait(`document.querySelector('.countdown-label')?.textContent === '距离演出' && document.querySelector('[data-part="seconds"]')?.textContent !== '--'`, 'countdown output');
  check('countdown label and timer render', true);

  await control.click('[data-module-button="eventMark"]');
  check('activity mark has editable kicker and title', await control.evaluate(`['eventMarkKicker', 'eventMarkTitle'].every((id) => document.getElementById(id) instanceof HTMLInputElement)`));
  await control.fill('#eventMarkKicker', '烟洲中学·艺术节');
  await control.fill('#eventMarkTitle', '第十届校园歌手大赛');
  await saved((value) => value.settings.modules.eventMark.kicker === '烟洲中学·艺术节'
    && value.settings.modules.eventMark.title === '第十届校园歌手大赛'
    && value.savedRevision === value.revision, 'activity mark text saved');
  await overlay.wait(`document.querySelector('.event-mark-kicker')?.textContent === '烟洲中学·艺术节' && document.querySelector('.event-mark-title')?.textContent === '第十届校园歌手大赛'`, 'activity mark text output');
  check('activity mark text edits reach disk and output', true);
  check('activity mark keeps the original emblem artwork', await overlay.evaluate(`(() => { const image = document.querySelector('.event-mark-emblem'); return image instanceof HTMLImageElement && image.complete && image.naturalWidth === 274 && image.naturalHeight === 262; })()`));
  check('module cards no longer show position, size or animation details', await control.evaluate(`document.querySelectorAll('[data-module-summary], [data-module-detail], [data-module-map], .module-map, .module-foot').length === 0`));

  const lyrics = await page('lyrics.html');
  check('lyrics desk loads the fixture library', await lyrics.evaluate(`document.getElementById('current-song').textContent === '青春的回响' && document.querySelectorAll('#timeline-list > li').length === 8`));
  const before = (await state()).settings.modules.lyrics.manual.current;
  await lyrics.click('#next');
  await saved((value) => value.settings.modules.lyrics.manual.current !== before, 'manual next line');
  await overlay.wait(`document.querySelector('.lyrics-main')?.textContent.includes('在烟洲遇见每一束光')`, 'manual lyric output');
  check('manual lyric advance reaches output', true);

  await lyrics.click('#open-import');
  await lyrics.fill('#lrc-input', '[00:00.00]新的舞台\n[00:06.00]新的回响');
  await lyrics.click('#parse');
  await lyrics.fill('#song-title', '界面检查导入曲');
  await lyrics.wait(`!document.getElementById('load').disabled`, 'parsed import ready');
  await lyrics.click('#load');
  await lyrics.wait(`!document.getElementById('import-dialog').open && document.getElementById('current-song').textContent === '界面检查导入曲'`, 'import saved and loaded');
  check('LRC import saves to the temporary library and loads', true);
  await lyrics.click('#manual-list .lyric-row');
  await lyrics.click('[data-push="manual"]');
  await overlay.wait(`document.querySelector('.lyrics-main')?.textContent.includes('新的舞台')`, 'imported lyric output');
  check('imported lyrics can be pushed', true);

  await control.click('[data-module-button="logo"]');
  const position = (await state()).settings.modules.logo;
  await control.evaluate(`document.getElementById('previewStage').focus()`);
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await saved((value) => value.settings.modules.logo.x === position.x + 1, 'preview keyboard nudge');
  check('preview arrow key moves the selected module by one pixel', true);
  const visible = (await state()).settings.modules.logo.visible;
  await control.click('#moduleVisible');
  await saved((value) => value.settings.modules.logo.visible !== visible, 'module hidden');
  await control.click('#moduleVisible');
  await saved((value) => value.settings.modules.logo.visible === visible, 'module shown');
  check('visibility toggle saves both states', true);
  await control.screenshot(path.join(output, 'ui-final.png'));

  const beforeClear = (await state()).settings.modules;
  await control.click('#emergencyClear');
  await saved((value) => ['hosts', 'program', 'lyrics', 'speech'].every((id) => !value.settings.modules[id].visible), 'emergency clear');
  const cleared = (await state()).settings.modules;
  check('emergency clear removes temporary modules and preserves corner marks', ['logo', 'eventMark', 'countdown'].every((id) => cleared[id].visible === beforeClear[id].visible));
  check('browser pages have no runtime or resource errors', [control, overlay, lyrics].every((client) => !client.errors.length));
  console.log(`All ${checks} UI checks passed. Diagnostic screenshot: tools/.tmp/ui-final.png`);
}).catch((error) => { console.error(error); process.exitCode = 1; });
