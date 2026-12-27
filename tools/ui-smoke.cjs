const assert = require('node:assert/strict');
const path = require('node:path');
const { runBrowserTask, waitFor } = require('./browser-fixture.cjs');

runBrowserTask('ui-smoke', async ({ base, page, state, patch, command, modules, output }) => {
  let checks = 0;
  const check = (name, value) => { assert.ok(value, name); checks += 1; console.log(`PASS ${name}`); };
  const saved = (predicate, label) => waitFor(async () => { const current = await state(); return predicate(current) && current; }, label);
  const control = await page('control.html');
  const overlay = await page('overlay.html', { transparent: true });
  // 直接打开/刷新不做进场等待：首次打开本来就从空白开始，内容随加载出现即可。
  // 只有从另一个页面切过来（带 sessionStorage 里的方向）才隐藏内容等首帧数据。
  check('first load shows content immediately without the arrival hold', await control.evaluate(`!document.documentElement.dataset.pageEnter && !document.documentElement.dataset.pageEnterActive && getComputedStyle(document.querySelector('.app-shell')).opacity === '1'`));
  check('header restores left-aligned emblem + page-nav pill layout without command trigger', await control.evaluate(`(() => {
    const brand = document.querySelector('.brand-mark')?.getBoundingClientRect();
    const nav = document.querySelector('.app-header .page-nav')?.getBoundingClientRect();
    return !document.querySelector('.brand-name') && !document.getElementById('cmdTrigger') && Boolean(brand && nav) && nav.left > brand.right && nav.left < 160;
  })()`));
  check('nine module tabs', await control.evaluate(`document.querySelectorAll('[data-module-button]').length === 9`));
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
  await patch('hosts', { slotCount: 4, activeSlot: 0 });
  await command('hosts:manage', { action: 'slot', index: 0, patch: { hidden: false } });
  await command('hosts:manage', { action: 'slot', index: 1, patch: { hidden: true } });
  await command('hosts:manage', { action: 'slot', index: 2, patch: { hidden: true } });
  await command('hosts:manage', { action: 'slot', index: 3, patch: { hidden: true } });
  await control.wait(`document.querySelector('.stage-slot[data-slot="0"]')?.dataset.state === 'live' && document.querySelectorAll('[data-host-display]').length === 0`, 'initial dynamic host slot without fixed mode switch');
  // 校验 4 颗「在屏/未选」按钮聚拢在 2×2 四宫格中心十字交汇处
  check('hosts panel removes displayMode switch and clusters 4 on-air pills at 2x2 center cross', await control.evaluate(`(() => {
    if (document.querySelectorAll('[data-host-display]').length !== 0) return false;
    const grid = document.querySelector('.stage-slots')?.getBoundingClientRect();
    const btns = [0, 1, 2, 3].map((i) => document.querySelector(\`.stage-slot[data-slot="\${i}"] .stage-slot-check\`)?.getBoundingClientRect());
    if (!grid || btns.some((b) => !b)) return false;
    const cx = grid.left + grid.width / 2;
    const cy = grid.top + grid.height / 2;
    return btns[0].right <= cx + 2 && btns[0].bottom <= cy + 2
      && btns[1].left >= cx - 2 && btns[1].bottom <= cy + 2
      && btns[2].right <= cx + 2 && btns[2].top >= cy - 2
      && btns[3].left >= cx - 2 && btns[3].top >= cy - 2;
  })()`));
  await control.click('.stage-slot[data-slot="3"] .stage-slot-check');
  await saved((value) => !value.settings.modules.hosts.slots[3].hidden, 'fourth host checked on');
  await overlay.wait(`document.querySelectorAll('.hosts-solo .solo-member').length === 2`, 'checking second host auto-expands into 2-host ribbon');
  await control.click('.stage-slot[data-slot="0"] .stage-slot-check');
  await saved((value) => value.settings.modules.hosts.slots[0].hidden && !value.settings.modules.hosts.slots[3].hidden, 'first host unchecked leaving solo fourth host');
  await overlay.wait(`document.querySelectorAll('.hosts-solo .solo-member').length === 1 && document.querySelector('.solo-name-text')?.textContent === '许清和'`, 'unchecking back to 1 host auto-switches to solo nameplate');
  check('dynamic host count auto-adapts between solo nameplate and multi ribbon', true);
  // 还原仅 0 号槽在屏，保持后续基线一致
  await control.click('.stage-slot[data-slot="0"] .stage-slot-check');
  await control.click('.stage-slot[data-slot="3"] .stage-slot-check');
  await saved((value) => !value.settings.modules.hosts.slots[0].hidden && value.settings.modules.hosts.slots[3].hidden, 'restored single host slot 0');

  await control.click('[data-module-button="program"]');
  check('control panel program section removes lyric binding controls', await control.evaluate(`!document.querySelector('[data-focus-key="auto-match-lyrics"]') && !document.querySelector('[data-module-panel="program"] select[name="songId"]')`));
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
  check('activity mark has editable label and title', await control.evaluate(`['eventMarkLabel', 'eventMarkTitle'].every((id) => document.getElementById(id) instanceof HTMLInputElement)`));
  await control.fill('#eventMarkLabel', '烟洲中学·艺术节');
  await control.fill('#eventMarkTitle', '第十届校园歌手大赛');
  await saved((value) => value.settings.modules.eventMark.label === '烟洲中学·艺术节'
    && value.settings.modules.eventMark.title === '第十届校园歌手大赛'
    && value.savedRevision === value.revision, 'activity mark text saved');
  await overlay.wait(`document.querySelector('.event-mark-label')?.textContent === '烟洲中学·艺术节' && document.querySelector('.event-mark-title')?.textContent === '第十届校园歌手大赛'`, 'activity mark text output');
  check('activity mark text edits reach disk and output', true);
  check('activity mark keeps the original emblem artwork', await overlay.evaluate(`(() => { const image = document.querySelector('.event-mark-emblem'); return image instanceof HTMLImageElement && image.complete && image.naturalWidth === 238 && image.naturalHeight === 254; })()`));
  check('module cards no longer show position, size or animation details', await control.evaluate(`document.querySelectorAll('[data-module-summary], [data-module-detail], [data-module-map], .module-map, .module-foot').length === 0`));
  const fittedTitle = await overlay.evaluate(`(() => { const title = document.querySelector('.event-mark-title'); return title ? parseFloat(getComputedStyle(title).fontSize) : 0; })()`);
  check('activity mark title never exceeds the base size', fittedTitle > 0 && fittedTitle <= 46);

  const lyrics = await page('lyrics.html');
  check('lyrics desk loads three-column workspace with timeline, manual list, and queue', await lyrics.evaluate(`document.getElementById('current-song').textContent === '青春的回响' && document.querySelectorAll('#timeline-list > li').length === 8 && document.querySelectorAll('#manual-list > li').length === 8 && document.querySelectorAll('#queue-list > li').length > 0`));
  // B 列手动切句按钮 + 底部导播条切句双链路校验
  const before = (await state()).settings.modules.lyrics.manual.current;
  await lyrics.fill('#output-source', 'manual', 'change');
  await lyrics.wait(`document.querySelector('#live-deck .deck-btn.is-primary')?.textContent.includes('下一句')`, 'deck switches to manual stepping');
  await lyrics.click('#next');
  await saved((value) => value.settings.modules.lyrics.manual.current !== before, 'manual column next button');
  await overlay.wait(`document.querySelector('.lyrics-main')?.textContent.includes('在烟洲遇见每一束光')`, 'manual lyric output');
  check('restored manual cueing column steps lyrics and reaches output', true);
  // A 列节拍救场速率胶囊与 C 列全部曲库切换校验
  await lyrics.click('[data-quick-rate="1.04"]');
  await saved((value) => Math.abs(value.settings.modules.lyrics.transport.rate - 1.04) < 0.005, 'quick rate 1.04x saved');
  await lyrics.click('[data-quick-rate="1"]');
  await saved((value) => Math.abs(value.settings.modules.lyrics.transport.rate - 1) < 0.005, 'quick rate restored to 1.00x');
  await lyrics.click('#queue-tab-songs');
  check('tempo rescue rate pills and song catalog queue tab work', await lyrics.evaluate(`document.querySelector('#queue-tab-songs').classList.contains('active') && document.querySelectorAll('#queue-list .queue-item').length >= 1`));
  await lyrics.click('#queue-tab-program');

  await lyrics.click('#open-import');
  await lyrics.fill('#lrc-input', '[00:00.00]新的舞台\n[00:06.00]新的回响');
  await lyrics.click('#parse');
  await lyrics.fill('#song-title', '界面检查导入曲');
  await lyrics.wait(`!document.getElementById('load').disabled`, 'parsed import ready');
  await lyrics.click('#load');
  await lyrics.wait(`!document.getElementById('import-dialog').open && document.getElementById('current-song').textContent === '界面检查导入曲'`, 'import saved and loaded');
  check('LRC import saves to the temporary library and loads', true);
  await lyrics.click('[data-push="timeline"]');
  await overlay.wait(`document.querySelector('.lyrics-main')?.textContent.includes('新的舞台')`, 'imported lyric output');
  check('imported lyrics can be pushed', true);
  // DawnUI 黑曜石 Hero 提词舞台检查（且已移除快捷指令按钮）
  await lyrics.wait(`document.getElementById('hero-live-line')?.textContent?.includes('新的舞台')`, 'lyric hero live line synced');
  check('lyrics obsidian stage hero syncs live line and removes command trigger', await lyrics.evaluate(`!document.getElementById('cmdTrigger') && Boolean(document.querySelector('.queue-tabs.dawn-seg-ready .dawn-seg-pill'))`));

  // 主持人字幕 Qwen API 双模式开关校验（流式带热词 ↔ 普通 Qwen3 无热词）
  await control.click('[data-module-button="speech"]');
  check('speech settings place DawnUI Qwen API mode switcher at top with streaming default and visible hotwords', await control.evaluate(`(() => {
    const sw = document.getElementById('speech-asr-mode-switch');
    const hot = document.getElementById('speech-asr-hotword-field');
    const active = sw?.querySelector('.asr-mode-btn.active')?.dataset.asrModel;
    return Boolean(sw && sw.classList.contains('dawn-seg-ready')) && active === 'qwen-audio-3.1-asr-flash-streaming' && Boolean(hot && !hot.hidden);
  })()`));
  await control.click('#speech-asr-mode-switch [data-asr-model="qwen3-asr-flash-realtime"]');
  await control.wait(`document.getElementById('speech-model-name')?.textContent === 'qwen3-asr-flash-realtime' && document.getElementById('speech-asr-hotword-field').hidden`, 'switching to standard qwen3 hides hotwords');
  await control.screenshot(path.join(output, 'speech-qwen-mode-1920.png'));
  await control.click('#speech-asr-mode-switch [data-asr-model="qwen-audio-3.1-asr-flash-streaming"]');
  await control.wait(`document.getElementById('speech-model-name')?.textContent === 'qwen-audio-3.1-asr-flash-streaming' && !document.getElementById('speech-asr-hotword-field').hidden`, 'switching back to streaming restores hotwords');
  check('Qwen API switcher toggles between streaming (with hotwords) and standard qwen3 (without hotwords)', true);

  // DawnUI 洛雪单源按需搜词工作台端到端检查（去并发按需请求、切歌重置清洗选项、右侧第 3 列清洗明细动画窗、仅保存并载入才关窗、封面落盘展示与节目切换提示窗）
  const activeBeforeLx = (await state()).settings.modules.lyrics.song?.id;
  await lyrics.evaluate(`(() => {
    window.__lxSearchUrls = [];
    const orig = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('/api/lxmusic/search')) window.__lxSearchUrls.push(url);
      return orig(input, init);
    };
  })()`);
  await lyrics.click('#open-lxmusic');
  await lyrics.wait(`document.getElementById('lx-music-dialog')?.open && Boolean(document.querySelector('#lx-source-tabs.dawn-seg-ready .dawn-seg-pill'))`, 'LX music studio opened with elastic source bar');
  check('LX music removes aggregate tab and defaults to single source (wy)', await lyrics.evaluate(`!document.querySelector('[data-lx-source="all"]') && document.querySelector('#lx-source-tabs .lx-source-btn.active')?.dataset.lxSource === 'wy'`));
  await lyrics.fill('#lx-search-input', '海阔天空');
  await lyrics.click('#lx-search-btn');
  await lyrics.wait(`document.querySelectorAll('#lx-track-list .lx-track-card').length >= 1 && document.querySelectorAll('#lx-lyric-preview .lx-lyric-row').length >= 4`, 'LX single-source search preview rendered');
  const firstSearchUrls = await lyrics.evaluate(`window.__lxSearchUrls.slice()`);
  check('LX search requests only active single source (no concurrent fan-out)', firstSearchUrls.length === 1 && firstSearchUrls[0].includes('source=wy'));
  // 点切 QQ 标签才触发 QQ 请求；切回网易云直接读缓存不重复发请求
  await lyrics.click('[data-lx-source="tx"]');
  await lyrics.wait(`document.getElementById('lx-stage-title')?.textContent?.includes('校园合唱版')`, 'switching to tx fetches QQ results on demand');
  const afterTxUrls = await lyrics.evaluate(`window.__lxSearchUrls.slice()`);
  await lyrics.click('[data-lx-source="wy"]');
  await lyrics.wait(`document.getElementById('lx-stage-title')?.textContent === '海阔天空'`, 'switching back to wy renders from cache');
  const afterBackWyUrls = await lyrics.evaluate(`window.__lxSearchUrls.slice()`);
  check('LX switches sources on demand and caches visited tabs without extra requests', afterTxUrls.length === 2 && afterTxUrls[1].includes('source=tx') && afterBackWyUrls.length === 2);

  check('LX music strip checkboxes default to unchecked and right cleaned pane starts closed', await lyrics.evaluate(`(() => {
    const heroImg = document.querySelector('#lx-stage-cover img');
    const coverOk = Boolean(heroImg && heroImg.complete && heroImg.naturalWidth > 0 && heroImg.classList.contains('is-loaded'));
    const c = document.getElementById('lx-opt-cantonese');
    const e = document.getElementById('lx-opt-english');
    const cr = document.getElementById('lx-opt-credits');
    const paneClosed = !document.getElementById('lx-music-dialog').classList.contains('has-cleaned-pane');
    return coverOk && !c.disabled && !e.disabled && !c.checked && !e.checked && !cr.checked && paneClosed;
  })()`));
  // 依次勾选清洗项：粒子消散 + 右侧第 3 列「已清理内容」DawnUI 动画展开
  check('LX music shows rlyric phonetic sub-lines when strip-cantonese is unchecked', await lyrics.evaluate(`(() => {
    const phonetics = [...document.querySelectorAll('#lx-lyric-preview .lx-lyric-phonetic')].map((el) => el.textContent);
    return phonetics.length >= 2 && phonetics.some((t) => t.includes('waai4 zoek6'));
  })()`));
  await lyrics.click('#lx-opt-cantonese');
  await lyrics.click('#lx-opt-english');
  if (await lyrics.evaluate(`!document.getElementById('lx-opt-credits').disabled`)) {
    await lyrics.click('#lx-opt-credits');
  }
  await lyrics.wait(`(() => {
    const txt = document.getElementById('lx-lyric-preview').textContent || '';
    const dlg = document.getElementById('lx-music-dialog');
    const items = document.querySelectorAll('#lx-cleaned-list .lx-cleaned-item').length;
    return txt.includes('今天我') && txt.includes('Oh yeah') && !txt.includes('gam1') && !txt.includes('Forgive me') && dlg.classList.contains('has-cleaned-pane') && items >= 2;
  })()`, 'checking LX strip options expands right-side cleaned pane with categorized entries');
  // 点击右侧已清理条目单句还原，再点一次恢复清理（原地更新 DOM 节点、零重建、零闪烁）
  const restoredSampleText = await lyrics.evaluate(`(() => {
    const btn = [...document.querySelectorAll('#lx-cleaned-list .lx-cleaned-item')].find((b) => !b.disabled && b.textContent.includes('Forgive me'));
    if (!btn) return '';
    window.__lxRestoreBtnRef = btn;
    btn.click();
    return 'Forgive me';
  })()`);
  await lyrics.wait(`(() => {
    const btn = [...document.querySelectorAll('#lx-cleaned-list .lx-cleaned-item')].find((b) => b.textContent.includes('Forgive me'));
    const previewTxt = document.getElementById('lx-lyric-preview').textContent || '';
    const countTxt = document.getElementById('lx-cleaned-pane-count')?.textContent || '';
    return Boolean(btn?.classList.contains('is-restored') && btn.getAttribute('aria-pressed') === 'true' && previewTxt.includes('Forgive me') && countTxt.includes('还原'));
  })()`, 'clicking right-pane cleaned item restores that single line in preview');
  const lxSameDomNode = await lyrics.evaluate(`(() => {
    const btn = [...document.querySelectorAll('#lx-cleaned-list .lx-cleaned-item')].find((b) => b.textContent.includes('Forgive me'));
    return btn === window.__lxRestoreBtnRef;
  })()`);
  await lyrics.screenshot(path.join(output, 'lx-restore-line-1920.png'));
  await lyrics.evaluate(`(() => {
    const btn = [...document.querySelectorAll('#lx-cleaned-list .lx-cleaned-item')].find((b) => b.textContent.includes('Forgive me'));
    btn?.click();
  })()`);
  await lyrics.wait(`(() => {
    const btn = [...document.querySelectorAll('#lx-cleaned-list .lx-cleaned-item')].find((b) => b.textContent.includes('Forgive me'));
    const previewTxt = document.getElementById('lx-lyric-preview').textContent || '';
    return Boolean(btn && !btn.classList.contains('is-restored') && !previewTxt.includes('Forgive me'));
  })()`, 'clicking restored item again re-cleans that single line');
  check('LX right-pane cleaned item toggles single-line restore in-place without rebuilding DOM or flickering', Boolean(restoredSampleText) && lxSameDomNode);
  await lyrics.theme('dark');
  await lyrics.screenshot(path.join(output, 'lxmusic-dark-1920.png'));
  await lyrics.theme('light');
  await lyrics.screenshot(path.join(output, 'lxmusic-light-1920.png'));
  await lyrics.theme('dark');
  // 切到另一首歌《追光》再切回《海阔天空》：清洗选项必须全部重置为未勾选，且右侧第 3 列自动收起
  await lyrics.fill('#lx-search-input', '追光');
  await lyrics.click('#lx-search-btn');
  await lyrics.wait(`document.getElementById('lx-stage-title')?.textContent === '追光' && document.getElementById('lx-opt-cantonese').disabled`, 'song without phonetic/translation disables those checkboxes');
  check('switching songs resets all strip checkboxes to unchecked and closes right cleaned pane', await lyrics.evaluate(`!document.getElementById('lx-opt-cantonese').checked && !document.getElementById('lx-opt-english').checked && !document.getElementById('lx-opt-credits').checked && !document.getElementById('lx-music-dialog').classList.contains('has-cleaned-pane')`));
  await lyrics.fill('#lx-search-input', '海阔天空');
  await lyrics.click('#lx-search-btn');
  await lyrics.wait(`document.getElementById('lx-stage-title')?.textContent === '海阔天空' && !document.getElementById('lx-opt-english').disabled`, 'switching back unlocks checkboxes cleanly');
  check('returning to song with cleanable lines still defaults all strip options to unchecked', await lyrics.evaluate(`!document.getElementById('lx-opt-cantonese').checked && !document.getElementById('lx-opt-english').checked && !document.getElementById('lx-opt-credits').checked && !document.getElementById('lx-music-dialog').classList.contains('has-cleaned-pane')`));
  // 切换 LRC 原文视角检查清洗开关即时响应
  await lyrics.click('#lx-opt-english');
  await lyrics.click('[data-lx-view="raw"]');
  await lyrics.wait(`!document.getElementById('lx-lyric-raw').hidden && document.getElementById('lx-lyric-raw').textContent.includes('<00:18.850>今') && !document.getElementById('lx-lyric-raw').textContent.includes('Forgive me')`, 'LX raw view shows word-level cleaned LRC');
  await lyrics.click('#lx-opt-english');
  await lyrics.wait(`document.getElementById('lx-lyric-raw').textContent.includes('Forgive me') && !document.getElementById('lx-music-dialog').classList.contains('has-cleaned-pane')`, 'unchecking restores English line and closes right pane');
  await lyrics.click('#lx-opt-english');
  await lyrics.click('[data-lx-view="preview"]');
  // 点击背景遮罩与「仅存曲库」均不关闭窗口，并同步落盘封面
  await lyrics.evaluate(`document.getElementById('lx-music-dialog').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
  check('clicking backdrop does not accidentally close LX studio', await lyrics.evaluate(`document.getElementById('lx-music-dialog').open`));
  await lyrics.click('#lx-btn-save');
  await lyrics.wait(`document.getElementById('lx-action-status')?.textContent?.includes('已存入曲库')`, 'LX save-only acknowledged');
  check('LX save-only keeps studio open, downloads cover, and does not interrupt active on-air song', await lyrics.evaluate(`document.getElementById('lx-music-dialog').open`) && (await state()).settings.modules.lyrics.song?.id === activeBeforeLx && await lyrics.evaluate(`document.getElementById('current-song').textContent === '界面检查导入曲'`));
  // 送入精修：在同一个 #lx-music-dialog 内滑入精修页（不弹第二个窗口）
  await lyrics.click('#lx-btn-refine');
  await lyrics.wait(`document.getElementById('lx-music-dialog').open && !document.getElementById('import-dialog').open && document.getElementById('lx-music-dialog').dataset.lxPage === 'refine' && document.getElementById('lx-refine-title').value === '海阔天空'`, 'LX refine opens inside the same dialog');
  check('LX refine page parses real timestamps and lyric text (never blank 00:00.000 rows)', await lyrics.evaluate(`(() => {
    const rows = [...document.querySelectorAll('#lx-refine-list .lx-refine-row')];
    return rows.length >= 4 && rows[0].querySelector('time')?.textContent === '00:18.850' && rows[0].querySelector('input')?.value.includes('今天我') && document.getElementById('lx-refine-result')?.textContent.includes('共解析');
  })()`));
  await lyrics.fill('#lx-refine-input', '[00:05.000]精修测试首句\n[00:12.500]精修测试次句');
  await lyrics.click('#lx-refine-parse');
  await lyrics.wait(`document.querySelectorAll('#lx-refine-list .lx-refine-row').length === 2 && document.querySelector('#lx-refine-list .lx-refine-row time')?.textContent === '00:05.000' && document.querySelector('#lx-refine-list .lx-refine-row input')?.value === '精修测试首句'`, 're-parse button updates refine list immediately');
  await lyrics.screenshot(path.join(output, 'lxmusic-refine-1920.png'));
  await lyrics.click('#lx-refine-back');
  await lyrics.wait(`document.getElementById('lx-music-dialog').open && document.getElementById('lx-music-dialog').dataset.lxPage === 'search'`, 'back button returns seamlessly to search page');
  check('LX single-window refine editor parses, re-parses, and transitions back to search cleanly', true);
  // 点击「保存并载入」才自动关闭弹窗
  await lyrics.click('#lx-btn-load');
  await lyrics.wait(`!document.getElementById('lx-music-dialog').open && document.getElementById('current-song').textContent === '海阔天空'`, 'LX save-and-load loads song and closes dialog');
  check('LX save-and-load closes dialog automatically after loading', true);
  // 校验「载入下一首」预告条已搬迁至 A 列时间轴节拍区下方，且 C 列不再占用空间
  check('next-cue bar lives inside timeline A-column below tempo rescue pad and above timeline list', await lyrics.evaluate(`(() => {
    const inA = document.querySelector('#timeline-column #next-cue-card');
    const inC = document.querySelector('#queue-column #next-cue-card');
    const pad = document.querySelector('#timeline-column .tempo-rescue-pad')?.getBoundingClientRect();
    const cue = inA?.getBoundingClientRect();
    const list = document.getElementById('timeline-list')?.getBoundingClientRect();
    return Boolean(inA && !inC && pad && cue && list && cue.top >= pad.bottom - 2 && cue.bottom <= list.top + 2);
  })()`));
  await lyrics.screenshot(path.join(output, 'lyrics-a-col-nextcue-1920.png'));
  // 校验全部曲库列表展示本地封面，而演出节目/绑定界面不展示封面
  await lyrics.click('#queue-tab-songs');
  await lyrics.wait(`(() => {
    const imgs = [...document.querySelectorAll('#queue-list .queue-item.is-song-item .queue-cover img')];
    return imgs.some((img) => img.src.includes('/api/lyrics/cover/') && img.complete && img.naturalWidth > 0);
  })()`, 'all songs tab renders downloaded local cover artwork beside song');
  await lyrics.screenshot(path.join(output, 'lyrics-library-covers-1920.png'));
  await lyrics.click('#queue-tab-program');
  await lyrics.click('#queue-list .queue-bind-btn');
  await lyrics.wait(`Boolean(document.querySelector('#queue-list .queue-bind-tray'))`, 'lyrics queue inline bind tray opens');
  check('program queue and bind tray do not display cover thumbnails', await lyrics.evaluate(`document.querySelectorAll('#queue-list .queue-cover').length === 0`));
  // 绑定第 1 个节目到《界面检查导入曲》，再切节目验证双端弹出 DawnUI 提示窗而不自动覆盖《海阔天空》
  await lyrics.evaluate(`(() => {
    const btn = [...document.querySelectorAll('#queue-list .queue-bind-choice')].find((b) => b.textContent.includes('界面检查导入曲'));
    if (!btn) throw new Error('missing bind choice for 界面检查导入曲');
    btn.click();
  })()`);
  await saved((value) => Boolean(value.settings.modules.program.items[0]?.songId), 'program 1 bound to song');
  const songBeforeProgramSwitch = (await state()).settings.modules.lyrics.song?.id;
  await control.click('[data-module-button="program"]');
  await control.click('.stage-quick-cell[data-record-id="demo-program-1"]');
  await control.wait(`!document.getElementById('lyricCuePrompt').hidden && document.getElementById('lyricCueSong').textContent.includes('界面检查导入曲')`, 'control shows DawnUI lyric cue prompt');
  await lyrics.wait(`!document.getElementById('lyricCuePrompt').hidden && document.getElementById('lyricCueSong').textContent.includes('界面检查导入曲')`, 'lyrics shows DawnUI lyric cue prompt');
  check('switching to a bound program opens DawnUI cue prompt on both pages without auto-overwriting lyrics', (await state()).settings.modules.lyrics.song?.id === songBeforeProgramSwitch);
  await control.screenshot(path.join(output, 'cue-prompt-control-1920.png'));
  await lyrics.screenshot(path.join(output, 'cue-prompt-lyrics-1920.png'));
  await lyrics.click('#lyricCueSwitch');
  await lyrics.wait(`document.getElementById('current-song').textContent === '界面检查导入曲' && document.getElementById('lyricCuePrompt').hidden`, 'clicking switch loads song and dismisses lyrics prompt');
  await control.wait(`document.getElementById('lyricCuePrompt').hidden`, 'control prompt auto-dismisses when switched from lyrics desk');
  check('clicking DawnUI cue prompt switches song and dismisses prompt on both pages', true);
  // 14 寸 FHD 笔记本视口（1280×610 @ 150% DPI）检查 C 列入口与搜词工作台零溢出
  await lyrics.resize(1280, 610);
  await lyrics.settle();
  const laptopOverflow = await lyrics.evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  const entryRectOk = await lyrics.evaluate(`(() => {
    const col = document.getElementById('queue-column').getBoundingClientRect();
    const imp = document.getElementById('open-import').getBoundingClientRect();
    const lxm = document.getElementById('open-lxmusic').getBoundingClientRect();
    return lxm.width > 20 && imp.width > 20 && imp.right <= col.right + 1 && lxm.right <= imp.left + 1;
  })()`);
  await lyrics.click('#open-lxmusic');
  await lyrics.wait(`document.getElementById('lx-music-dialog').open`, 'LX studio reopened at 1280x610');
  await lyrics.screenshot(path.join(output, 'lxmusic-laptop-1280x610.png'));
  await lyrics.click('#close-lxmusic');
  await lyrics.wait(`!document.getElementById('lx-music-dialog').open`, 'LX studio closed after laptop screenshot');
  await lyrics.resize(1920, 1080);
  check(`14" laptop 1280x610 lyrics desk fits C-column online search + import with zero clipping (overflow ${laptopOverflow}px)`, laptopOverflow <= 1 && entryRectOk);

  await control.click('[data-module-button="logo"]');
  const position = (await state()).settings.modules.logo;
  await control.evaluate(`document.getElementById('previewStage').focus()`);
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await saved((value) => value.settings.modules.logo.x === position.x + 1, 'preview keyboard nudge');
  check('preview arrow key moves the selected module by one pixel', true);
  // DawnUI Reset Dot：位置偏离默认值时自动显现，点击后平滑回弹回默认 X (112)
  await control.wait(`(() => { const dot = document.getElementById('logoX')?.closest('.field')?.querySelector('.dawn-reset-dot'); return dot && !dot.hidden; })()`, 'reset dot appears on modified logo X');
  await control.click(`[data-module-panel="logo"] .field:has(#logoX) .dawn-reset-dot`);
  await saved((value) => value.settings.modules.logo.x === 112, 'reset dot rewinds logo X to default');
  check('DawnUI reset dot rewinds modified field back to default', true);
  // DawnUI 日夜变形开关与滚轮数字检查
  await control.theme('light');
  check('DawnUI day/night switch reflects light mode and liveCount uses rolling digits', await control.evaluate(`!document.querySelector('.dawn-theme-ctl .dn')?.classList.contains('night') && document.getElementById('liveCount')?.classList.contains('d9-roll')`));
  await control.theme('dark');
  check('DawnUI day/night switch transitions cleanly into night mode', await control.evaluate(`document.querySelector('.dawn-theme-ctl .dn')?.classList.contains('night')`));
  // DawnUI 9 段通道计量条与浮层提示条位置（位于导播条上方不遮挡按钮）检查
  check('control sidebar renders 9-segment live channel meter and toast clears live deck', await control.evaluate(`(() => {
    const segs = document.querySelectorAll('#sidebarSegMeter > i').length === 9 && document.querySelectorAll('#sidebarSegMeter > i.is-selected').length === 1;
    const toastBottom = parseFloat(getComputedStyle(document.getElementById('toast')).bottom);
    const deckHeight = document.getElementById('liveDeck').getBoundingClientRect().height;
    return segs && toastBottom > deckHeight;
  })()`));
  const visible = (await state()).settings.modules.logo.visible;
  await control.click('#moduleVisible');
  await saved((value) => value.settings.modules.logo.visible !== visible, 'module hidden');
  await control.click('#moduleVisible');
  await saved((value) => value.settings.modules.logo.visible === visible, 'module shown');
  check('visibility toggle saves both states', true);
  await control.screenshot(path.join(output, 'ui-final.png'));

  // 公告条单行右进左出滚动检查 & 画布 DawnUI 四角方框缩放 + 左右边独立调宽检查
  await patch('ticker', { visible: true, scrollMode: 'scroll', label: '现场通知', text: '欢迎收看烟洲中学第四届歌手大赛直播', boxWidth: 1200, scale: 1, x: 240, y: 920 });
  await overlay.wait(`document.querySelectorAll('.ticker-board .ticker-copy').length === 1 && document.querySelector('.ticker-board .ticker-viewport')?.classList.contains('is-scrolling')`, 'ticker single-copy scroll');
  check('ticker renders single copy right-to-left scroll', true);
  await control.click('[data-module-button="ticker"]');
  await control.wait(`(() => {
    const box = document.getElementById('tickerTransformBox');
    return box && !box.hidden && box.querySelectorAll('.ticker-handle.is-corner').length === 4 && box.querySelectorAll('.ticker-handle.is-edge').length === 2;
  })()`, 'ticker transform box shows 4 corner handles and 2 side edge handles');
  await control.screenshot(path.join(output, 'ticker-handles-1920.png'));
  const tickerBeforeResize = (await state()).settings.modules.ticker;
  // 拖动公告条右边手柄拉宽 boxWidth（不改变 scale）
  await control.evaluate(`(() => {
    const h = document.querySelector('#tickerTransformBox [data-handle="e"]');
    const r = h.getBoundingClientRect();
    const x0 = r.left + r.width / 2;
    const y0 = r.top + r.height / 2;
    h.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 61, clientX: x0, clientY: y0 }));
    for (let i = 1; i <= 5; i++) {
      h.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerId: 61, clientX: x0 + i * 16, clientY: y0 }));
    }
    h.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 61, clientX: x0 + 80, clientY: y0 }));
  })()`);
  await saved((value) => value.settings.modules.ticker.boxWidth > tickerBeforeResize.boxWidth && value.settings.modules.ticker.scale === tickerBeforeResize.scale, 'ticker right handle widens boxWidth without changing scale');
  const tickerAfterWidth = (await state()).settings.modules.ticker;
  // 拖动公告条右下角方框手柄等比缩放 scale（左上角锚点不变）
  await control.evaluate(`(() => {
    const h = document.querySelector('#tickerTransformBox [data-handle="se"]');
    const r = h.getBoundingClientRect();
    const x0 = r.left + r.width / 2;
    const y0 = r.top + r.height / 2;
    h.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 62, clientX: x0, clientY: y0 }));
    for (let i = 1; i <= 5; i++) {
      h.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerId: 62, clientX: x0 + i * 12, clientY: y0 + i * 10 }));
    }
    h.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 62, clientX: x0 + 60, clientY: y0 + 50 }));
  })()`);
  await saved((value) => value.settings.modules.ticker.scale > tickerAfterWidth.scale && Math.abs(value.settings.modules.ticker.x - tickerAfterWidth.x) <= 2, 'ticker SE corner handle scales proportionally anchored at top-left');
  check('ticker canvas corner and side handles resize scale and boxWidth cleanly', true);
  await patch('ticker', { boxWidth: 1728, scale: 1, x: 96, y: 984 });

  await command('scoreboard:manage', {
    action: 'awards-add-items',
    items: [{ name: '高二（1）班', meta: '' }, { name: '高二（16）班', meta: '' }],
    tierId: 'tier-first',
  });
  await command('scoreboard:manage', {
    action: 'awards-add-items',
    items: [{ name: '高一（8）班', meta: '《大眠》' }],
    tierId: 'tier-second',
  });
  await command('scoreboard:manage', { action: 'awards-set-meta', activeTierId: '', viewMode: 'awards', visible: true });
  await overlay.wait(`!document.querySelector('.scoreboard-board .sb-awards').hidden && document.querySelector('.scoreboard-board .sb-awards').textContent.includes('高二（1）班') && document.querySelector('.scoreboard-board .sb-awards').textContent.includes('高一（8）班') && !document.querySelector('.scoreboard-board .sb-awards').textContent.includes('三等奖')`, 'awards overview rendered without empty tiers');
  await command('scoreboard:manage', { action: 'awards-set-meta', activeTierId: 'tier-first', viewMode: 'awards', visible: true });
  await overlay.wait(`document.querySelector('.scoreboard-board .sb-awards').classList.contains('is-spotlight') && document.querySelector('.scoreboard-board .sb-spotlight-title')?.textContent === '一等奖'`, 'awards spotlight rendered');
  check('scoreboard independent awards mode hides empty tiers and renders spotlight', true);

  // 评分卡宽屏双栏大看板 + 点击卡片一键快选归类检查
  await control.click('[data-module-button="scoreboard"]');
  await control.click('#scoreboardTabs [data-sb-tab="awards"]');
  await command('scoreboard:manage', { action: 'awards-add-items', items: [{ name: '高一（3）班', meta: '' }], tierId: null });
  await control.wait(`document.querySelectorAll('.aw-pool-zone .aw-chip').length > 0`, 'pool chip visible');
  await control.click('#awardsExpandBtn');
  await control.wait(`document.getElementById('awardsWorkbench')?.open && document.querySelectorAll('#awardsWorkbench .aw-tier-box').length >= 3`, 'awards workbench opened');
  await control.screenshot(path.join(output, 'awards-workbench.png'));
  await control.click('#awardsWorkbench .aw-pool-zone .aw-chip');
  await control.wait(`!document.getElementById('awardsQuickMenu').hidden && document.querySelectorAll('#awardsQuickMenu .aw-qm-item').length >= 3`, 'awards quick menu opened');
  await control.click('#awardsQuickMenu .aw-qm-item:nth-child(3)');
  await saved((value) => value.settings.modules.scoreboard.awards.tiers[2].items.some((i) => i.name === '高一（3）班'), 'quick menu assigned class to third tier');
  await control.click('#awardsWorkbenchClose');
  await control.wait(`!document.getElementById('awardsWorkbench')?.open`, 'awards workbench closed');
  check('awards widescreen workbench and click-to-assign quick menu work', true);

  // 倒计时 PGM 与 OBS 输出端同步校验
  const futureDate = new Date(Date.now() + 90_000);
  const pad2 = (n) => String(n).padStart(2, '0');
  const futureStr = `${futureDate.getFullYear()}-${pad2(futureDate.getMonth() + 1)}-${pad2(futureDate.getDate())}T${pad2(futureDate.getHours())}:${pad2(futureDate.getMinutes())}:${pad2(futureDate.getSeconds())}`;
  await patch('countdown', { visible: true, target: futureStr });
  await overlay.wait(`document.querySelector('.countdown-board [data-part="minutes"]')?.textContent === '01'`, 'overlay countdown updated to 01:xx');
  await control.wait(`document.querySelector('#previewCanvas .countdown-board [data-part="minutes"]')?.textContent === '01'`, 'PGM countdown updated to 01:xx');
  const [pgmCd, obsCd] = await Promise.all([
    control.evaluate(`document.querySelector('#previewCanvas .countdown-board [data-part="minutes"]')?.textContent + ':' + document.querySelector('#previewCanvas .countdown-board [data-part="seconds"]')?.textContent`),
    overlay.evaluate(`document.querySelector('.countdown-board [data-part="minutes"]')?.textContent + ':' + document.querySelector('.countdown-board [data-part="seconds"]')?.textContent`),
  ]);
  const toSec = (t) => { const [m, s] = t.split(':').map(Number); return m * 60 + s; };
  check(`countdown stays synchronized between PGM (${pgmCd}) and OBS (${obsCd})`, Math.abs(toSec(pgmCd) - toSec(obsCd)) <= 1);

  // 倒计时隐蔽暗延（+2 分防穿帮缓流 + 一体化滑块联动 + 按钮按住横拖微调气泡 + 归零恢复常速）校验
  await control.click('[data-module-button="countdown"]');
  await control.click('[data-cd-stealth="2"]');
  await saved((value) => Boolean(value.settings.modules.countdown.stretch && value.settings.modules.countdown.stretch.pace >= 0.55 && value.settings.modules.countdown.stretch.pace < 1), 'countdown stealth delay saved');
  await control.wait(`document.getElementById('countdownStealthBox')?.dataset.stretched === 'true' && !document.getElementById('countdownResumeNormal').hidden && document.getElementById('countdownStealthStatus').textContent.includes('真实剩') && Number(document.getElementById('countdownStealthRange').value) > 0`, 'countdown backstage dual readout & synced slider shown');
  const [pgmStretched, obsStretched] = await Promise.all([
    control.evaluate(`document.querySelector('#previewCanvas .countdown-board [data-part="minutes"]')?.textContent + ':' + document.querySelector('#previewCanvas .countdown-board [data-part="seconds"]')?.textContent`),
    overlay.evaluate(`document.querySelector('.countdown-board [data-part="minutes"]')?.textContent + ':' + document.querySelector('.countdown-board [data-part="seconds"]')?.textContent`),
  ]);
  check(`countdown stealth delay keeps PGM (${pgmStretched}) and OBS (${obsStretched}) synchronized without backward jump`, Math.abs(toSec(pgmStretched) - toSec(obsStretched)) <= 1 && toSec(pgmStretched) <= 91);
  // 整键拖起测试：在按钮原地横拖 35px（未拖入下方滑杆）不应触发编辑；拖入下方滑杆后才激活对应分钟区间 [00:00–01:00] 微调
  await control.evaluate(`(() => {
    const btn = document.querySelector('[data-cd-stealth="1"]');
    const r = btn.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 77, pointerType: 'mouse', button: 0, clientX: cx, clientY: cy }));
    btn.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 77, pointerType: 'mouse', button: 0, clientX: cx + 30, clientY: cy }));
  })()`);
  check('lifting stealth chip without entering slider does not prematurely start editing', await control.evaluate(`Boolean(document.querySelector('.cd-stealth-drag-ghost')) && !document.getElementById('countdownStealthBox').classList.contains('is-scrubbing') && document.getElementById('countdownStealthBubble').hidden`));
  // 将整颗浮起胶囊拖入下方滑杆区域，激活分钟区间微调并高亮区间带
  await control.evaluate(`(() => {
    const btn = document.querySelector('[data-cd-stealth="1"]');
    const slider = document.getElementById('countdownStealthRange').getBoundingClientRect();
    btn.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 77, pointerType: 'mouse', button: 0, clientX: slider.left + slider.width * 0.45, clientY: slider.top + slider.height / 2 }));
  })()`);
  await control.wait(`!document.getElementById('countdownStealthBubble').hidden && document.getElementById('countdownStealthBox').classList.contains('is-scrubbing') && !document.querySelector('#countdownStealthSliderWrap .cd-stealth-bracket').hidden && document.getElementById('countdownStealthBubble').textContent.includes('[00:00–01:00]')`, 'dropping whole button onto slider engages minute-bracket scrub');
  check('stealth bracket aligns cleanly with range track center and preview bubble stays centered', await control.evaluate(`(() => {
    const rangeRect = document.getElementById('countdownStealthRange').getBoundingClientRect();
    const brRect = document.querySelector('#countdownStealthSliderWrap .cd-stealth-bracket').getBoundingClientRect();
    const wrapRect = document.getElementById('countdownStealthSliderWrap').getBoundingClientRect();
    const bubRect = document.getElementById('countdownStealthBubble').getBoundingClientRect();
    const rangeMidY = rangeRect.top + rangeRect.height / 2;
    const brMidY = brRect.top + brRect.height / 2;
    const wrapMidX = wrapRect.left + wrapRect.width / 2;
    const bubMidX = bubRect.left + bubRect.width / 2;
    return Math.abs(rangeMidY - brMidY) <= 1.5 && brRect.left >= rangeRect.left - 1 && brRect.right <= rangeRect.right + 1 && Math.abs(wrapMidX - bubMidX) <= 3;
  })()`));
  await control.screenshot(path.join(output, 'countdown-stealth-1920.png'));
  await control.evaluate(`(() => {
    const btn = document.querySelector('[data-cd-stealth="1"]');
    const slider = document.getElementById('countdownStealthRange').getBoundingClientRect();
    btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 77, pointerType: 'mouse', button: 0, clientX: slider.left + slider.width * 0.45, clientY: slider.top + slider.height / 2 }));
  })()`);
  await control.wait(`document.getElementById('countdownStealthBubble').hidden && !document.getElementById('countdownStealthBox').classList.contains('is-scrubbing') && !document.querySelector('.cd-stealth-drag-ghost')`, 'whole-button drag commits and cleans up ghost');
  // 直接拖动滑块归零（00:00）自动平滑恢复常速
  await control.fill('#countdownStealthRange', '0', 'change');
  await saved((value) => value.settings.modules.countdown.stretch === null, 'countdown slider zero resumes normal pace');
  check('countdown stealth whole-button drag-to-slider bracket + slider zero-resume work cleanly', await control.evaluate(`document.getElementById('countdownStealthBox')?.dataset.stretched === 'false' && document.getElementById('countdownResumeNormal').hidden`));

  // 主持人动态人数长卷（勾选 4 人自动展开 4 人联名 + 自动显现主讲聚焦 + 退回 1 人自动隐藏多人层次）校验
  await control.click('[data-module-button="hosts"]');
  await patch('hosts', { visible: true });
  for (const idx of [0, 1, 2, 3]) {
    await command('hosts:manage', { action: 'slot', index: idx, patch: { hidden: false } });
  }
  await overlay.wait(`document.querySelectorAll('.hosts-solo .solo-member').length === 4 && document.querySelectorAll('.hosts-solo .solo-logo').length === 1 && document.querySelectorAll('.hosts-solo .solo-sep').length === 3`, 'overlay renders unified 4-host royal ribbon with single emblem & 3 diamond dividers');
  await control.wait(`!document.querySelector('.host-focus-row').hidden`, 'multi-host spotlight selector automatically appears when >= 2 hosts checked');
  await control.screenshot(path.join(output, 'multi-hosts-equal-1920.png'));
  await control.click('[data-host-focus="spotlight"]');
  await saved((value) => value.settings.modules.hosts.focusMode === 'spotlight', 'hosts spotlight mode enabled');
  await control.click('[data-management="hosts"] .stage-slot[data-slot="1"]');
  await saved((value) => value.settings.modules.hosts.activeSlot === 1, 'hosts spotlight moved to slot 2');
  await overlay.wait(`document.querySelector('.hosts-solo .solo-member[data-host-slot="1"]')?.classList.contains('is-focused') && document.querySelector('.hosts-solo .solo-member[data-host-slot="0"]')?.classList.contains('is-dimmed')`, 'overlay highlights focused speaker and gently dims co-hosts');
  await control.screenshot(path.join(output, 'multi-hosts-spotlight-1920.png'));
  // 测完还原仅 0 号槽在屏，验证自动退回单人名牌并隐藏多人层次开关
  for (const idx of [1, 2, 3]) {
    await command('hosts:manage', { action: 'slot', index: idx, patch: { hidden: true } });
  }
  await control.wait(`document.querySelector('.host-focus-row').hidden`, 'spotlight row hides automatically when back to 1 host');
  check('multi-host unified royal ribbon adapts automatically by checked count with spotlight focus', true);

  // 左栏 2 自定义场景空位与三合一切换面板（节目流 / 状态 / 便签）检查
  check('sidebar rack renders two custom empty scene slots', await control.evaluate(`document.querySelectorAll('#sceneGrid .scene-btn').length === 2 && document.querySelectorAll('#sceneGrid .scene-btn.is-empty').length === 2`));
  await patch('program', { visible: true });
  await patch('hosts', { visible: false });
  await control.wait(`document.querySelector('[data-module-visibility="program"]')?.getAttribute('aria-pressed') === 'true' && document.querySelector('[data-module-visibility="hosts"]')?.getAttribute('aria-pressed') === 'false'`, 'control synced before slot save');
  await control.click('#sceneGrid [data-scene-slot="slot-1"]');
  await control.wait(`!document.querySelector('#sceneGrid [data-scene-slot="slot-1"]').classList.contains('is-empty')`, 'slot 1 saved current scene');
  await patch('program', { visible: false });
  await patch('hosts', { visible: true });
  await control.wait(`document.querySelector('[data-module-visibility="program"]')?.getAttribute('aria-pressed') === 'false' && document.querySelector('[data-module-visibility="hosts"]')?.getAttribute('aria-pressed') === 'true'`, 'control synced before slot recall');
  await control.click('#sceneGrid [data-scene-slot="slot-1"]');
  await saved((value) => value.settings.modules.program.visible === true && value.settings.modules.hosts.visible === false, 'slot 1 recalled saved scene');
  await control.click('#sceneManageToggle');
  await control.wait(`!document.getElementById('sceneManagePanel').hidden`, 'scene manage panel opened');
  await control.click('#sceneManagePanel .scene-clear-btn');
  await control.wait(`document.querySelector('#sceneGrid [data-scene-slot="slot-1"]').classList.contains('is-empty')`, 'slot 1 cleared back to empty');
  check('custom scene slots save, recall, and clear cleanly', true);

  await control.click('#rackTabStatus');
  await control.wait(`!document.getElementById('rackPaneStatus').hidden && document.getElementById('rackPaneRundown').hidden && Boolean(document.getElementById('telCountdown')?.textContent.trim())`, 'rack status tab active');
  await control.click('#rackTabNotes');
  await control.evaluate(`(() => { const el = document.getElementById('rackNotesInput'); el.value = '第3个节目后校领导致辞'; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  check('sidebar rack tabs and director notes persist', await control.evaluate(`!document.getElementById('rackPaneNotes').hidden && localStorage.getItem('yanzhou:director-notes-v1') === '第3个节目后校领导致辞'`));
  await control.click('#rackNotesClear');
  await control.click('#rackTabRundown');
  check('sidebar rack rundown lists programs', await control.evaluate(`!document.getElementById('rackPaneRundown').hidden && document.querySelectorAll('#rackRundownList .rundown-item').length > 0`));

  // 底部导播条显隐热键开关（无倒计时、仅控制 1–9 显隐、点击激活/再点或 Esc 退出）与全站 01–09 顺序校验
  const expectedOrder = 'logo,eventMark,hosts,program,lyrics,speech,countdown,ticker,scoreboard';
  check('sidebar and live deck share sequential 01–09 layer order', await control.evaluate(`(() => {
    const sideIds = [...document.querySelectorAll('[data-module-button]')].map(b => b.dataset.moduleButton).join(',');
    const sideCh = [...document.querySelectorAll('.module-ch')].map(el => el.textContent.trim()).join(',');
    const deckIds = [...document.querySelectorAll('#liveDeck .deck-tally')].map(b => b.dataset.deckModule).join(',');
    const deckKeys = [...document.querySelectorAll('#liveDeck .deck-tally .deck-key')].map(k => k.textContent.trim()).join(',');
    return sideIds === ${JSON.stringify(expectedOrder)} && sideCh === '01,02,03,04,05,06,07,08,09' && deckIds === ${JSON.stringify(expectedOrder)} && deckKeys === '1,2,3,4,5,6,7,8,9';
  })()`));
  check('live deck has nine tally buttons', await control.evaluate(`document.querySelectorAll('#liveDeck .deck-tally').length === 9`));
  // 底部导播条「关 | 歌词 | 主持」三态互斥字幕胶囊校验（确保歌词与主持语音字幕不同时出现）
  await control.click('#liveDeck [data-cap-mode="lyrics"]');
  await saved((value) => value.settings.modules.lyrics.visible === true && value.settings.modules.speech.visible === false, 'deck exclusive caption -> lyrics only');
  await control.click('#liveDeck [data-cap-mode="speech"]');
  await saved((value) => value.settings.modules.lyrics.visible === false && value.settings.modules.speech.visible === true, 'deck exclusive caption -> speech only');
  await control.click('#liveDeck [data-cap-mode="off"]');
  await saved((value) => value.settings.modules.lyrics.visible === false && value.settings.modules.speech.visible === false, 'deck exclusive caption -> both off');
  await control.click('#liveDeck [data-cap-mode="lyrics"]');
  await saved((value) => value.settings.modules.lyrics.visible === true && value.settings.modules.speech.visible === false, 'deck exclusive caption restored to lyrics');
  check('live deck exclusive caption switch toggles lyrics/speech/off without overlap', await control.evaluate(`document.querySelector('#liveDeck .deck-caption-switch')?.dataset.capState === 'lyrics' && Boolean(document.querySelector('.background-switch.dawn-seg-ready .dawn-seg-pill'))`));
  // 左侧模块栏右侧 DawnUI 自动悬浮字幕互斥条（归类 05/06 + 悬停模块栏周围展开一列三键 + 离开自动收起）
  check('sidebar groups 05 lyrics & 06 speech and keeps floating dock tucked at rest', await control.evaluate(`(() => {
    const grp = document.getElementById('captionModuleGroup');
    const dock = document.getElementById('captionFloatDock');
    const btns = [...document.querySelectorAll('#captionFloatRail [data-float-cap]')].map(b => b.dataset.floatCap).join(',');
    return Boolean(grp?.querySelector('[data-module-button="lyrics"]') && grp?.querySelector('[data-module-button="speech"]')) && dock?.dataset.capState === 'lyrics' && !dock.classList.contains('is-open') && btns === 'lyrics,speech,off';
  })()`));
  // 悬停在顶部 01 Logo 区域时不应误触发字幕悬浮舱（触发区已收紧至 05/06 字幕分组右缘）
  await control.evaluate(`(() => {
    const logo = document.querySelector('[data-module-button="logo"]').getBoundingClientRect();
    document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: logo.left + logo.width / 2, clientY: logo.top + logo.height / 2 }));
  })()`);
  check('hovering unrelated sidebar module (01 Logo) does not trigger floating caption dock', await control.evaluate(`!document.getElementById('captionFloatDock')?.classList.contains('is-open')`));
  await control.evaluate(`(() => {
    const grp = document.getElementById('captionModuleGroup').getBoundingClientRect();
    document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: grp.right - 6, clientY: grp.top + grp.height / 2 }));
  })()`);
  await control.wait(`document.getElementById('captionFloatDock')?.classList.contains('is-open') && document.getElementById('captionFloatPill')?.classList.contains('is-ready')`, 'floating caption dock opens on caption group edge hover');
  // 校验激活的白色胶囊悬停时文字保持深色高对比，不会消失变白
  check('active floating caption button preserves dark text contrast on hover', await control.evaluate(`(() => {
    const rules = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } });
    return rules.some((r) => r.selectorText?.includes('.caption-float-btn:hover:not(:disabled):not(.is-active)'));
  })()`));
  await control.theme('dark');
  await control.screenshot(path.join(output, 'caption-float-dark-1920.png'));
  await control.theme('light');
  await control.screenshot(path.join(output, 'caption-float-light-1920.png'));
  await control.theme('dark');
  await control.click('#captionFloatRail [data-float-cap="speech"]');
  await saved((value) => value.settings.modules.lyrics.visible === false && value.settings.modules.speech.visible === true, 'floating caption dock -> speech only');
  await control.click('#captionFloatRail [data-float-cap="off"]');
  await saved((value) => value.settings.modules.lyrics.visible === false && value.settings.modules.speech.visible === false, 'floating caption dock -> off');
  await control.click('#captionFloatRail [data-float-cap="lyrics"]');
  await saved((value) => value.settings.modules.lyrics.visible === true && value.settings.modules.speech.visible === false, 'floating caption dock -> lyrics only');
  await control.evaluate(`document.activeElement?.blur?.(); document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 1100, clientY: 500 }));`);
  check('floating caption dock tucks immediately when cursor leaves caption zone', await control.evaluate(`!document.getElementById('captionFloatDock')?.classList.contains('is-open')`));
  check('live deck hotkey pad has no timer or non-visibility keycaps', await control.evaluate(`!document.querySelector('#liveDeck .deck-hotkey-bar, #liveDeck .deck-hotkey-badge, #liveDeck .deck-hotkey-charge') && document.querySelectorAll('#liveDeck .deck-key').length === 9`));
  const cdBefore = (await state()).settings.modules.countdown.visible;
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '7', code: 'Digit7', text: '7' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '7', code: 'Digit7' });
  await new Promise((r) => setTimeout(r, 200));
  check('unarmed deck hotkey 7 is ignored', (await state()).settings.modules.countdown.visible === cdBefore);
  await control.send('Page.bringToFront');
  await control.click('.deck-hotkey-pad');
  await control.wait(`document.querySelector('.live-deck').classList.contains('is-hotkeys-active')`, 'deck hotkeys armed');
  const emBefore = (await state()).settings.modules.eventMark.visible;
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '2', code: 'Digit2', text: '2' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '2', code: 'Digit2' });
  await saved((value) => value.settings.modules.eventMark.visible === !emBefore, 'armed deck hotkey 2 toggles eventMark');
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '2', code: 'Digit2', text: '2' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '2', code: 'Digit2' });
  await saved((value) => value.settings.modules.eventMark.visible === emBefore, 'eventMark restored via hotkey 2');
  check('renumbered hotkey 2 controls 02 eventMark cleanly', true);
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '7', code: 'Digit7', text: '7' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '7', code: 'Digit7' });
  await saved((value) => value.settings.modules.countdown.visible === !cdBefore, 'armed deck hotkey toggles countdown');
  const hostBefore = (await state()).settings.modules.hosts.activeSlot;
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'h', code: 'KeyH', text: 'h' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'h', code: 'KeyH' });
  await new Promise((r) => setTimeout(r, 150));
  check('non-visibility key H is ignored while deck hotkeys are active', (await state()).settings.modules.hosts.activeSlot === hostBefore);
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '7', code: 'Digit7', text: '7' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '7', code: 'Digit7' });
  await saved((value) => value.settings.modules.countdown.visible === cdBefore, 'countdown restored via hotkey');
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await control.wait(`!document.querySelector('.live-deck').classList.contains('is-hotkeys-active')`, 'escape disarms deck hotkeys');
  check('deck click-to-toggle visibility hotkey lifecycle works', true);

  // 左栏图层卡片「定时上屏」小按钮：仅 7 图层（排除 Logo 与活动角标）、单击默认 10s / 续期、长按向右拖选时长或常驻
  check('sidebar excludes logo & eventMark timers and removes top duration button', await control.evaluate(`!document.getElementById('timedDurationBtn') && !document.querySelector('[data-module-timer="logo"]') && !document.querySelector('[data-module-timer="eventMark"]') && document.querySelectorAll('.module-timer').length === 7`));
  await patch('ticker', { visible: false });
  await control.wait(`!document.querySelector('[data-module-visibility="ticker"]').closest('.module-card').classList.contains('is-live')`, 'ticker initially hidden');
  await control.click('[data-module-timer="ticker"]');
  await saved((value) => value.settings.modules.ticker.visible === true, 'timed button shows ticker');
  await control.wait(`document.querySelector('[data-module-timer="ticker"]').closest('.module-card').classList.contains('is-timed') && /^(9|10)s$/.test(document.querySelector('[data-module-timer="ticker"] .module-timer-label').textContent)`, 'ticker defaults to 10s');
  // 长按并向右拖动至 30s 档位松手
  await control.evaluate(`(() => {
    const btn = document.querySelector('[data-module-timer="ticker"]');
    const rect = btn.getBoundingClientRect();
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 91, pointerType: 'mouse', button: 0, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
  })()`);
  await control.wait(`!document.querySelector('.timer-scrub-rail').hidden`, 'scrub rail opens on hold');
  await control.evaluate(`(() => {
    const stop = document.querySelector('[data-scrub-stop="30"]');
    const r = stop.getBoundingClientRect();
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 91, pointerType: 'mouse', clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 91, pointerType: 'mouse', clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  })()`);
  await control.wait(`document.querySelector('[data-module-timer="ticker"]').closest('.module-card').classList.contains('is-timed') && /^(29|30)s$/.test(document.querySelector('[data-module-timer="ticker"] .module-timer-label').textContent)`, 'drag scrub selects 30s');
  check('press-and-drag magnetic scrub rail selects 30s duration', true);
  // 定时中单击续期（保持 30s）
  await control.click('[data-module-timer="ticker"]');
  check('clicking timed button renews active 30s duration', await control.evaluate(`/^(29|30)s$/.test(document.querySelector('[data-module-timer="ticker"] .module-timer-label').textContent)`));
  // 长按拖动到「常驻」松手
  await control.evaluate(`(() => {
    const btn = document.querySelector('[data-module-timer="ticker"]');
    const rect = btn.getBoundingClientRect();
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 92, pointerType: 'mouse', button: 0, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
  })()`);
  await control.wait(`!document.querySelector('.timer-scrub-rail').hidden`, 'scrub rail reopens for pin');
  await control.evaluate(`(() => {
    const stop = document.querySelector('[data-scrub-stop="pin"]');
    const r = stop.getBoundingClientRect();
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 92, pointerType: 'mouse', clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 92, pointerType: 'mouse', clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  })()`);
  await control.wait(`!document.querySelector('[data-module-timer="ticker"]').closest('.module-card').classList.contains('is-timed')`, 'drag to pin clears countdown');
  check('dragging scrub rail to pin keeps layer on-air without countdown', (await state()).settings.modules.ticker.visible === true);
  await control.click('[data-module-visibility="ticker"]');
  await saved((value) => value.settings.modules.ticker.visible === false, 'ticker hidden after pinned test');

  // 右上角开关收起 / 展开底部导播条
  await control.click('#deckToggle');
  await control.wait(`document.getElementById('liveDeck').hidden && document.getElementById('deckToggle').getAttribute('aria-pressed') === 'false'`, 'deck hidden');
  check('header switch hides the live deck', await control.evaluate(`document.getElementById('liveDeck').getBoundingClientRect().height === 0`));
  await control.click('#deckToggle');
  await control.wait(`!document.getElementById('liveDeck').hidden && document.getElementById('deckToggle').getAttribute('aria-pressed') === 'true'`, 'deck shown');
  check('the same switch brings the live deck back', true);

  // 顶部导航切换过渡（主控台 ↔ 歌词台）
  const leave = await control.evaluate(`(() => {
    const toMs = (value) => value.split(',').map((part) => {
      const text = part.trim();
      return text.endsWith('ms') ? parseFloat(text) : parseFloat(text) * 1000;
    });
    const nav = document.querySelector('.page-nav');
    const link = [...nav.querySelectorAll('a')].find((a) => new URL(a.href).pathname === '/lyrics.html');
    link.click();
    const shellStyle = getComputedStyle(document.querySelector('.app-shell'));
    return {
      stayed: location.pathname === '/control.html',
      dir: document.documentElement.dataset.pageLeave || '',
      animation: shellStyle.animationName,
      shellMs: toMs(shellStyle.animationDuration)[0],
      pillMs: toMs(getComputedStyle(nav.querySelector('.page-nav-pill')).transitionDuration)[0],
      variableMs: toMs(getComputedStyle(document.documentElement).getPropertyValue('--page-leave').trim())[0],
    };
  })()`);
  check('page switch plays a directional leave animation before navigating', leave.stayed && leave.dir === 'forward' && leave.animation === 'page-slide-out-left');
  check('page switch drives shell and nav pill from one shared timing', leave.shellMs === leave.pillMs && leave.shellMs === leave.variableMs);
  await control.wait(`location.pathname === '/lyrics.html' && !!document.querySelector('.lyric-workspace') && document.querySelectorAll('#live-deck .deck-tally').length === 9`, 'navigated to lyrics');
  // 首帧数据到达前，内容区和导播条都必须不可见：用户只看到顶栏，而不是空骨架。
  check('arriving page hides the shell and deck until its first frame of data lands', await control.evaluate(`(() => {
    const rules = [...document.styleSheets].flatMap((sheet) => {
      try { return [...sheet.cssRules]; } catch { return []; }
    });
    const hides = (fragment) => rules.some((item) => item.selectorText?.includes(fragment) && item.style?.opacity === '0');
    return hides('[data-page-enter] :is(') && hides('[data-page-enter] .live-deck');
  })()`));
  // 进场动画结束（animationend 或超时兜底）后必须把状态清干净，页面回到常态。
  await control.wait(`!document.documentElement.dataset.pageEnter && !document.documentElement.dataset.pageEnterActive && !document.documentElement.dataset.pageLeave`, 'enter state cleared');
  check('arriving page is not left in a stale transition state', await control.evaluate(`getComputedStyle(document.querySelector('.lyric-workspace')).opacity === '1'`));
  await control.click('.page-nav a[href="/control.html"]');
  await control.wait(`location.pathname === '/control.html' && !!document.querySelector('.app-shell') && !document.querySelector('#liveDeck .deck-btn.is-danger')?.disabled && document.querySelectorAll('#liveDeck .deck-tally').length === 9`, 'navigated back to control');
  // 进场动画的结束时机在测试里无法可靠捕捉，这里只验证它一定会被清理干净、页面回到常态。
  await control.wait(`!document.documentElement.dataset.pageLeave && !document.documentElement.dataset.pageEnter && !document.documentElement.dataset.pageEnterActive`, 'transition state cleared');
  check('control and lyrics page transition works cleanly', await control.evaluate(`(() => {
    const style = getComputedStyle(document.querySelector('.app-shell'));
    return style.opacity === '1' && (style.transform === 'none' || style.transform === 'matrix(1, 0, 0, 1, 0, 0)');
  })()`));

  // 切页/重载回主控台后，左侧字幕互斥悬浮条必须精准贴在侧栏右缘外侧，不得偏移压住开关
  check('caption floating dock stays aligned to sidebar right edge after page transition without overlapping switches', await control.evaluate(`(() => {
    const sb = document.querySelector('.module-sidebar').getBoundingClientRect();
    const dockLeft = parseFloat(document.getElementById('captionFloatDock').style.left || '0');
    return Math.abs(dockLeft - Math.round(sb.right)) <= 2;
  })()`));

  // 歌词固定大框限宽 + 超长自动水平滚动 + 播放时拖动不掉字且松手无闪位校验
  await patch('lyrics', { visible: true, boxWidth: 720, x: 180, y: 660, scale: 1 });
  await command('lyrics:load', {
    title: '超长滚动测试曲',
    doc: [
      { start: 0, text: '这是一句非常非常长用来测试固定歌词大框超长自动水平滚动并且播放拖动不掉字也不闪位的校园直播测试歌词', tokens: [], credit: false, end: 18000 },
    ],
  });
  await command('lyrics:onair', { source: 'timeline' });
  await command('lyrics:transport', { action: 'seek', value: 0 });
  await command('lyrics:transport', { action: 'play', value: null });
  await control.click('[data-module-button="lyrics"]');
  await control.wait(`(() => {
    const board = document.querySelector('#previewCanvas .lyrics-board');
    const clip = board?.querySelector('.lyrics-scroll-clip.is-main');
    const main = clip?.querySelector('.lyrics-main');
    return board?.classList.contains('is-selected') && board.dataset.boxWidth === '720' && clip?.classList.contains('is-overflowing') && (main?.textContent || '').includes('非常非常长');
  })()`, 'lyrics big box renders 720px fixed frame and activates overflow scroll');
  check('lyrics limit box removes width badge hint text', await control.evaluate(`getComputedStyle(document.querySelector('#previewCanvas .lyrics-board .lyrics-viewport'), '::after').content === 'none'`));
  // 语音字幕同步固定限宽大框（无提示语）校验
  await patch('speech', { visible: true, boxWidth: 880, x: 240, y: 848, scale: 1 });
  await control.click('[data-module-button="speech"]');
  await control.wait(`(() => {
    const sb = document.querySelector('#previewCanvas .speech-board');
    return sb?.classList.contains('is-selected') && sb.dataset.boxWidth === '880' && parseFloat(sb.querySelector('.module-body').style.width) === 880;
  })()`, 'speech board uses matching 880px fixed-width limit box');
  check('speech caption has matching fixed-width limit box without hint text', await control.evaluate(`getComputedStyle(document.querySelector('#previewCanvas .speech-board .speech-viewport'), '::after').content === 'none'`));
  await patch('speech', { visible: false, boxWidth: 1440 });
  await control.click('[data-module-button="lyrics"]');
  await new Promise((r) => setTimeout(r, 950));
  const scrollActive = await control.evaluate(`(() => {
    const main = document.querySelector('#previewCanvas .lyrics-board .lyrics-main');
    const t = main?.style.transform || '';
    const m = /translate3d\\(-([0-9.]+)px/.exec(t);
    return Boolean(m && Number(m[1]) > 5);
  })()`);
  check('overflowing lyric automatically scrolls horizontally inside fixed-width box during playback', scrollActive);
  // 播放状态下在画布上拖动歌词框：拖动过程中文字保持可见不裁剪，松手后坐标一步到位不回跳闪位
  const dragResult = await control.evaluate(`(() => {
    const board = document.querySelector('#previewCanvas .lyrics-board');
    const r0 = board.getBoundingClientRect();
    const cx = r0.left + r0.width / 2;
    const cy = r0.top + r0.height / 2;
    board.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 31, clientX: cx, clientY: cy }));
    for (let i = 1; i <= 6; i++) {
      board.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerId: 31, clientX: cx + i * 20, clientY: cy - i * 8 }));
    }
    const midMain = board.querySelector('.lyrics-main')?.textContent || '';
    const midBoxW = parseFloat(board.querySelector('.module-body').style.width || '0');
    board.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 31, clientX: cx + 120, clientY: cy - 48 }));
    const afterRect = board.getBoundingClientRect();
    const afterLeft = parseFloat(board.style.left || '0');
    const afterTop = parseFloat(board.style.top || '0');
    return {
      midVisible: midMain.includes('非常非常长') && midBoxW === 720,
      movedRight: afterLeft > 220,
      movedUp: afterTop < 655,
      afterRectLeft: afterRect.left,
      afterRectTop: afterRect.top,
      afterLeft,
      afterTop,
    };
  })()`);
  await new Promise((r) => setTimeout(r, 120));
  const stableAfterRelease = await control.evaluate(`(() => {
    const board = document.querySelector('#previewCanvas .lyrics-board');
    const r = board.getBoundingClientRect();
    return {
      left: parseFloat(board.style.left || '0'),
      top: parseFloat(board.style.top || '0'),
      rectLeft: r.left,
      rectTop: r.top,
      textOk: (board.querySelector('.lyrics-main')?.textContent || '').includes('非常非常长'),
    };
  })()`);
  check(
    'dragging lyrics during playback keeps text intact and settles with zero post-release position flash',
    dragResult.midVisible && dragResult.movedRight && dragResult.movedUp &&
      Math.abs(stableAfterRelease.left - dragResult.afterLeft) <= 1 &&
      Math.abs(stableAfterRelease.top - dragResult.afterTop) <= 1 &&
      Math.abs(stableAfterRelease.rectLeft - dragResult.afterRectLeft) <= 2 &&
      Math.abs(stableAfterRelease.rectTop - dragResult.afterRectTop) <= 2 &&
      stableAfterRelease.textOk,
  );
  await command('lyrics:transport', { action: 'pause', value: null });
  await patch('lyrics', { boxWidth: 1440, x: 240, y: 678 });
  await control.click('[data-module-button="logo"]');

  const beforeClear = (await state()).settings.modules;
  check('emergency clear button uses DawnUI guarded switch cover', await control.evaluate(`Boolean(document.querySelector('#liveDeck .deck-btn.is-danger.dawn-guard-btn .dawn-guard-lid'))`));
  await control.click('#liveDeck .deck-btn.is-danger');
  check('emergency clear lifts guard cover first instead of firing on a single click', await control.evaluate(`document.querySelector('#liveDeck .deck-btn.is-danger').classList.contains('is-confirming')`) && (await state()).settings.modules.hosts.visible === beforeClear.hosts.visible);
  await control.click('#liveDeck .deck-btn.is-danger');
  await saved((value) => ['hosts', 'program', 'lyrics', 'speech', 'ticker', 'scoreboard'].every((id) => !value.settings.modules[id].visible), 'emergency clear');
  const cleared = (await state()).settings.modules;
  check('emergency clear removes temporary modules, closes guard, and preserves corner marks', await control.evaluate(`!document.querySelector('#liveDeck .deck-btn.is-danger').classList.contains('is-confirming')`) && ['logo', 'eventMark', 'countdown'].every((id) => cleared[id].visible === beforeClear[id].visible));

  // 顶栏独立双岔 DawnUI 液态玻璃换挡门（朱红↑计时 · 关↑文案 · 右黑幕）+ 仅滑动防误触点击轻移光轨引导 + 1:1 跟手沿轨拖动 + 弹窗关闭回位动画 + 独立居中幕布倒计时
  const dragCurtainToStops = async (fromState, stopSeq, pointerId) => {
    await control.evaluate(`(() => {
      const slider = document.getElementById('curtainSlider');
      const centerOf = (st) => {
        const r = slider.querySelector('[data-curtain-state="' + st + '"]').getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      };
      const startBtn = slider.querySelector('[data-curtain-state="${fromState}"]');
      let cur = centerOf('${fromState}');
      startBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: ${pointerId}, clientX: cur.x, clientY: cur.y }));
      for (const nextSt of ${JSON.stringify(stopSeq)}) {
        const dst = centerOf(nextSt);
        const steps = 8;
        for (let i = 1; i <= steps; i++) {
          const x = cur.x + ((dst.x - cur.x) * i) / steps;
          const y = cur.y + ((dst.y - cur.y) * i) / steps;
          window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerId: ${pointerId}, clientX: x, clientY: y }));
        }
        cur = dst;
      }
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: ${pointerId}, clientX: cur.x, clientY: cur.y }));
    })()`);
  };

  check('top header renders slide-only dual-prong DawnUI Liquid Glass curtain shifter without standalone copy button', await control.evaluate(`(() => {
    const slider = document.getElementById('curtainSlider');
    const ctlRect = document.getElementById('curtainControl')?.getBoundingClientRect();
    const navRect = document.querySelector('.app-header .page-nav')?.getBoundingClientRect();
    const states = [...document.querySelectorAll('#curtainSlider [data-curtain-state]')].map((b) => b.dataset.curtainState).join(',');
    const magCells = document.querySelectorAll('#curtainThumb .curtain-lens-mag .curtain-lens-cell').length;
    const hasGuideTrace = Boolean(slider?.querySelector('.curtain-guide-trace'));
    const noGuideHint = !document.getElementById('curtainSlideHint');
    const leftGrouped = Boolean(ctlRect && navRect) && ctlRect.left > navRect.right && ctlRect.left - navRect.right < 48;
    return !document.getElementById('curtainConfigBtn') && Boolean(slider?.classList.contains('is-dual-gate')) && Boolean(slider?.classList.contains('is-slide-only')) && slider.dataset.state === 'off' && states === 'crimson-cd,off-copy,crimson,off,black' && magCells === 6 && hasGuideTrace && noGuideHint && leftGrouped;
  })()`));

  // 仅滑动防误触校验：直接点击「朱红」「文案」均不得切幕或弹窗，同时触发滑块轻微试探位移 + 轨道流光引导 + 轻提示胶囊
  await control.click('#curtainSlider [data-curtain-state="crimson"]');
  await control.wait(`(() => {
    const s = document.getElementById('curtainSlider');
    return Boolean(s?.classList.contains('is-nudge-anim')) && parseFloat(s.style.getPropertyValue('--curtain-x') || '1') < 0.96;
  })()`, 'curtain tap triggers visible directional nudge');
  const tapGuideCheck = await control.evaluate(`(() => {
    const slider = document.getElementById('curtainSlider');
    const trace = slider?.querySelector('.curtain-guide-trace');
    const targetBtn = slider?.querySelector('[data-curtain-state="crimson"]');
    const curX = parseFloat(slider?.style.getPropertyValue('--curtain-x') || '1');
    return {
      state: slider?.dataset.state,
      nudgedLeft: curX < 0.96,
      nudgeClass: Boolean(slider?.classList.contains('is-nudge-anim')),
      traceAnimating: Boolean(trace?.classList.contains('is-animating')) && Boolean(trace?.getAttribute('d')),
      targetBeacon: Boolean(targetBtn?.classList.contains('is-guide-target')),
    };
  })()`);
  await control.screenshot(path.join(output, 'curtain-slide-guide-1920.png'));
  await control.wait(`(() => {
    const s = document.getElementById('curtainSlider');
    return !s?.classList.contains('is-nudge-anim') && s?.dataset.state === 'off' && Math.abs(parseFloat(s.style.getPropertyValue('--curtain-x') || '1') - 1) < 0.01;
  })()`, 'curtain tap nudge springs cleanly back to off');
  check('clicking curtain target does not switch mode and plays directional thumb nudge + rail shimmer guide', tapGuideCheck.state === 'off' && tapGuideCheck.nudgedLeft && tapGuideCheck.nudgeClass && tapGuideCheck.traceAnimating && tapGuideCheck.targetBeacon && ((await state()).settings.curtain?.mode || 'off') === 'off');
  await control.click('#curtainSlider [data-curtain-state="off-copy"]');
  check('clicking off-copy in slide-only mode does not open copy popover accidentally', await control.evaluate(`document.getElementById('curtainPopover').hidden && document.getElementById('curtainSlider')?.dataset.state === 'off'`));

  // 未过半中途松手弹回校验：从「关」向左轻拖 24px（未过半格 36px）松手应弹回「关」不切幕
  await control.evaluate(`(() => {
    const offBtn = document.querySelector('#curtainSlider [data-curtain-state="off"]');
    const r = offBtn.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    offBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 7, clientX: x, clientY: y }));
    for (let i = 1; i <= 4; i++) {
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerId: 7, clientX: x - i * 6, clientY: y }));
    }
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 7, clientX: x - 24, clientY: y }));
  })()`);
  check('releasing drag before 50% midpoint snaps back to off without accidental switch', await control.evaluate(`document.getElementById('curtainSlider')?.dataset.state === 'off' && document.getElementById('curtainPopover').hidden`) && ((await state()).settings.curtain?.mode || 'off') === 'off');

  // 1:1 跟手直接上滑（刚好移到「文案」中心，无需过冲）：进入「文案」上岔并弹出文案设置窗口，关闭时平滑回归「关」
  await dragCurtainToStops('off', ['off-copy'], 8);
  await control.wait(`document.getElementById('curtainSlider')?.dataset.state === 'off-copy' && !document.getElementById('curtainPopover').hidden`, '1:1 upward drag from off opens copy popover at off-copy prong');
  await control.click('#curtainPopoverClose');
  await control.wait(`document.getElementById('curtainPopover').hidden && document.getElementById('curtainSlider')?.dataset.state === 'off'`, 'closing copy popover returns slider smoothly back to off');
  check('dual-prong off-copy 1:1 upward drag opens copy popover and animates back to off on close', true);
  // 切到 07 倒计时第二页「幕布倒计时」，校验顶部留白非顶格 + 一键设定 +5 分与暗延 +1 分不污染画面 07 倒计时
  const prevStageCountdownTarget = (await state()).settings.modules.countdown.target;
  await control.click('[data-module-button="countdown"]');
  await control.click('#cdTabCurtain');
  await control.wait(`!document.getElementById('countdownPaneCurtain').hidden && document.getElementById('countdownPaneStage').hidden`, 'curtain countdown second page opened');
  check('curtain countdown banner has balanced inset spacing rather than flush edge', await control.evaluate(`parseFloat(getComputedStyle(document.getElementById('curtainCdBanner')).marginLeft) >= 8`));
  await control.click('[data-curtain-cd-quick="5"]');
  await saved((value) => Boolean(value.settings.curtain?.countdown?.target) && value.settings.modules.countdown.target === prevStageCountdownTarget, 'independent curtain countdown +5m saved without changing stage countdown');
  await control.click('[data-curtain-cd-stealth="1"]');
  await saved((value) => Boolean(value.settings.curtain?.countdown?.stretch?.pace < 1), 'independent curtain countdown stealth delay saved');
  // 1:1 跟手从「关」滑到「朱红」中心，再顺着左槽 1:1 上滑到「计时」中心
  await dragCurtainToStops('off', ['crimson'], 9);
  await saved((value) => value.settings.curtain?.mode === 'crimson' && value.settings.curtain?.showCountdown === false, 'curtain crimson mode saved via 1:1 slide');
  await control.wait(`document.getElementById('curtainSlider')?.dataset.state === 'crimson'`, 'curtain slider synced to crimson before upward drag');
  await dragCurtainToStops('crimson', ['crimson-cd'], 10);
  await saved((value) => value.settings.curtain?.mode === 'crimson' && value.settings.curtain?.showCountdown === true, 'curtain dragged 1:1 upward from crimson into countdown gate');
  await new Promise((r) => setTimeout(r, 980));
  const centeredOk = await overlay.evaluate(`(() => {
    const stage = document.querySelector('#overlay-canvas > .curtain-stage');
    const card = stage?.querySelector('.curtain-cd-card');
    if (!stage || !card || !stage.classList.contains('is-crimson-on') || !stage.classList.contains('is-curtain-cd-on')) return false;
    const rect = card.getBoundingClientRect();
    const centerDelta = Math.abs((rect.left + rect.right) / 2 - 960);
    return getComputedStyle(stage).zIndex === '9999' && rect.width > 300 && centerDelta <= 2;
  })()`);
  check('standalone curtain countdown renders dead-center beneath crimson title without crooked offset', centeredOk);
  await overlay.screenshot(path.join(output, 'curtain-crimson-overlay-1920.png'));
  await control.screenshot(path.join(output, 'curtain-crimson-control-1920.png'));
  // 顺着机械导槽 1:1 从「计时」→「朱红」→「黑幕」，再从「黑幕」→「关」→「文案」打开双幕弹层（自动聚焦黑幕页且不撤除直播中的黑幕）
  await dragCurtainToStops('crimson-cd', ['crimson', 'black'], 11);
  await saved((value) => value.settings.curtain?.mode === 'black' && value.settings.curtain?.showCountdown === false, 'curtain dragged 1:1 along gate to black emergency mode');
  await overlay.wait(`document.querySelector('.curtain-stage')?.classList.contains('is-black-on') && document.querySelector('.curtain-black-title')?.textContent === '直播信号调试中'`, 'overlay black emergency curtain text visible');
  await dragCurtainToStops('black', ['off', 'off-copy'], 12);
  await control.wait(`!document.getElementById('curtainPopover').hidden && !document.querySelector('[data-curtain-pane="black"]').hidden && document.getElementById('curtainSlider').dataset.state === 'off-copy'`, 'copy prong opens popover auto-focused on black emergency tab without dropping live black curtain');
  await control.click('[data-black-preset="pause"]');
  await saved((value) => value.settings.curtain?.blackTitle === '画面暂时中断 · 请稍候' && value.settings.curtain?.title === '元旦联欢晚会', 'black emergency copy updated independently of crimson copy');
  await control.click('[data-black-preset="signal"]');
  await saved((value) => value.settings.curtain?.blackTitle === '直播信号调试中', 'black emergency copy restored to default');
  await control.click('#curtainPopoverClose');
  await control.wait(`document.getElementById('curtainPopover').hidden && document.getElementById('curtainSlider').dataset.state === 'black'`, 'closing copy popover returns slider smoothly back to active black state');
  await new Promise((r) => setTimeout(r, 420));
  await overlay.screenshot(path.join(output, 'curtain-black-overlay-1920.png'));
  await control.screenshot(path.join(output, 'curtain-black-control-1920.png'));
  await dragCurtainToStops('black', ['off'], 13);
  await saved((value) => value.settings.curtain?.mode === 'off' && value.settings.curtain?.showCountdown === false, 'curtain dragged 1:1 back to center off');
  await control.click('#cdTabStage');
  check('dual-prong slide-only curtain shifter tracks cursor 1:1 across all stops, animates copy return, and supports standalone countdown tab', true);

  // OBS 悬浮自动展开胶囊菜单 + 停靠面板（/dock.html）双标签、3×3 大键、窄/宽停靠零溢出与截图校验
  check('control header collapses OBS controls into dropdown capsule with live online indicator', await control.evaluate(`(() => {
    const trig = document.getElementById('obsMenuTrigger');
    const pop = document.getElementById('obsMenuPopover');
    return Boolean(trig && pop && pop.hidden && pop.querySelector('#copyOutputUrl') && pop.querySelector('#copyDockUrl'));
  })()`));
  await control.evaluate(`(() => {
    const wrap = document.getElementById('obsMenuWrap');
    wrap.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false, pointerType: 'mouse' }));
  })()`);
  await control.wait(`!document.getElementById('obsMenuPopover').hidden && document.getElementById('obsOnlineDot')?.classList.contains('is-online')`, 'OBS dropdown auto-opens on hover and reflects live overlay connection');
  await control.screenshot(path.join(output, 'obs-menu-1920.png'));
  await control.evaluate(`(() => {
    const wrap = document.getElementById('obsMenuWrap');
    wrap.dispatchEvent(new PointerEvent('pointerleave', { bubbles: false, pointerType: 'mouse' }));
  })()`);
  await control.wait(`document.getElementById('obsMenuPopover').hidden`, 'OBS dropdown auto-closes cleanly after mouse leaves');
  check('OBS capsule menu auto-opens on hover and auto-closes on mouse leave', true);
  const dock = await page('dock.html', { width: 340, height: 840 });
  await dock.wait(`document.getElementById('dockConnection')?.classList.contains('connected') && document.querySelectorAll('#dockLayerGrid .dock-layer-key').length === 9`, 'dock connected with nine layer keys');
  check('OBS dock 3x3 layer grid uses sequential 01–09 order, 9-seg meter, and DawnUI guarded clear', await dock.evaluate(`(() => {
    const ids = [...document.querySelectorAll('#dockLayerGrid .dock-layer-key')].map(b => b.dataset.dockLayer).join(',');
    const chs = [...document.querySelectorAll('#dockLayerGrid .dock-key-ch')].map(el => el.textContent.trim()).join(',');
    const segs = document.querySelectorAll('#dockSegMeter > i').length;
    const hasGuard = Boolean(document.querySelector('#dockEmergencyClear.dawn-guard-btn .dawn-guard-lid'));
    return ids === ${JSON.stringify(expectedOrder)} && chs === '01,02,03,04,05,06,07,08,09' && segs === 9 && hasGuard;
  })()`));
  const tickerBeforeDock = (await state()).settings.modules.ticker.visible;
  await dock.click('#dockLayerGrid [data-dock-layer="ticker"]');
  await saved((value) => value.settings.modules.ticker.visible === !tickerBeforeDock, 'dock single-click toggles ticker');
  await dock.click('#dockCurtainSlider [data-curtain-state="crimson-cd"]');
  await saved((value) => value.settings.curtain?.mode === 'crimson' && value.settings.curtain?.showCountdown === true, 'dock L-gate crimson+countdown');
  await dock.click('#dockCurtainSlider [data-curtain-state="off"]');
  await saved((value) => value.settings.curtain?.mode === 'off' && value.settings.curtain?.showCountdown === false, 'dock L-gate off');
  check('OBS dock L-gate curtain visibility shifter stays synced with server', await dock.evaluate(`document.getElementById('dockCurtainSlider')?.dataset.state === 'off'`));
  // OBS 停靠面板「字幕关 | 仅歌词 | 仅主持」三态互斥字幕胶囊校验
  await dock.click('#dockCaptionSwitch [data-dock-cap="speech"]');
  await saved((value) => value.settings.modules.lyrics.visible === false && value.settings.modules.speech.visible === true, 'dock exclusive caption -> speech only');
  await dock.click('#dockCaptionSwitch [data-dock-cap="lyrics"]');
  await saved((value) => value.settings.modules.lyrics.visible === true && value.settings.modules.speech.visible === false, 'dock exclusive caption -> lyrics only');
  await dock.click('#dockCaptionSwitch [data-dock-cap="off"]');
  await saved((value) => value.settings.modules.lyrics.visible === false && value.settings.modules.speech.visible === false, 'dock exclusive caption -> off');
  check('OBS dock exclusive caption switch toggles lyrics/speech/off cleanly', await dock.evaluate(`document.getElementById('dockCaptionSwitch')?.dataset.capState === 'off' && Boolean(document.querySelector('#dockLyricSrc.dawn-seg-ready .dawn-seg-pill'))`));
  await dock.click('#dockSubTabCountdown');
  await dock.wait(`!document.getElementById('dockSubPaneCountdown').hidden`, 'dock countdown subtab active');
  await dock.click('[data-cd-plus="5"]');
  await dock.wait(`document.getElementById('dockCdClock')?.textContent?.startsWith('04:') || document.getElementById('dockCdClock')?.textContent?.startsWith('05:')`, 'dock +5m countdown synced');
  await dock.click('#dockSubTabTicker');
  await dock.evaluate(`(() => { localStorage.setItem('yzb-theme', 'dark'); document.documentElement.dataset.theme = 'dark'; document.documentElement.style.colorScheme = 'dark'; const m = document.querySelector('.dock-main'); if (m) m.scrollTop = 0; const t = document.getElementById('dockToast'); if (t) t.hidden = true; })()`);
  await dock.settle();
  await dock.screenshot(path.join(output, 'dock-dark-340.png'));
  await dock.click('#dockThemeBtn');
  await dock.wait(`document.documentElement.dataset.theme === 'light'`, 'dock theme button switches to light');
  await dock.evaluate(`(() => { const m = document.querySelector('.dock-main'); if (m) m.scrollTop = 0; const t = document.getElementById('dockToast'); if (t) t.hidden = true; })()`);
  await dock.settle();
  await dock.screenshot(path.join(output, 'dock-light-340.png'));
  await dock.evaluate(`(() => { localStorage.setItem('yzb-theme', 'dark'); document.documentElement.dataset.theme = 'dark'; document.documentElement.style.colorScheme = 'dark'; })()`);
  await dock.click('#dockTabTune');
  await dock.wait(`!document.getElementById('dockPaneTune').hidden && document.getElementById('dockPaneLive').hidden`, 'dock tune tab active');
  await dock.settle();
  await dock.screenshot(path.join(output, 'dock-tune-340.png'));
  await dock.click('#dockTabLive');
  await dock.resize(280, 720);
  const narrowOverflow = await dock.evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  await dock.resize(640, 720);
  await dock.settle();
  const wideOverflow = await dock.evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  await dock.screenshot(path.join(output, 'dock-dark-640.png'));
  check(`OBS dock renders cleanly across narrow (${narrowOverflow}px) and wide (${wideOverflow}px) viewports`, narrowOverflow <= 2 && wideOverflow <= 2);

  // 刷新控制页时（Logo 为节拍线样式）不得闪现“中山市烟洲中学”文字台标或“未连接/重连后同步”提示
  await patch('logo', { visible: true, variant: 'rhythm', title: 'YZBTVS', subtitle: '' });
  const staticControlHtml = await (await fetch(`${base}/control.html`)).text();
  check('control.html static markup does not hardcode old school logo title', !staticControlHtml.includes('中山市烟洲中学'));
  const reloadedControl = await page('control.html', {
    initScript: `(() => {
      window.__flashedSchoolLogo = false;
      window.__flashedOffline = false;
      const checkNode = () => {
        const summary = document.getElementById('summaryTitle')?.textContent || '';
        const visibleSchool = [...document.querySelectorAll('.logo-body')].some((el) => !el.hidden && !el.closest('.module-layer')?.hidden);
        if (summary.includes('中山市烟洲中学') || visibleSchool) window.__flashedSchoolLogo = true;
        const offlineBanner = document.getElementById('previewOffline');
        const connText = document.getElementById('connectionText')?.textContent || '';
        const stageOffline = [...document.querySelectorAll('.stage-source')].some((el) => el.classList.contains('is-offline') || el.textContent.includes('断线'));
        if ((offlineBanner && !offlineBanner.hidden) || connText.includes('连接中') || connText.includes('断线') || stageOffline) {
          window.__flashedOffline = true;
        }
      };
      new MutationObserver(checkNode).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
      document.addEventListener('DOMContentLoaded', checkNode);
    })();`,
  });
  await reloadedControl.wait(`document.getElementById('summaryTitle')?.textContent === 'YZBTVS 节拍线' && !document.body.classList.contains('is-hydrating') && !document.body.classList.contains('is-connect-grace')`, 'reloaded control with rhythm logo');
  const flashed = await reloadedControl.evaluate(`Boolean(window.__flashedSchoolLogo)`);
  const flashedOffline = await reloadedControl.evaluate(`Boolean(window.__flashedOffline)`);
  check('reloading control.html with rhythm logo never flashes school text logo', !flashed);
  check('loading control.html within grace window never flashes offline or connecting banner', !flashedOffline);

  // 活动角标局部放大预览：输入长数字时自动等比缩小，删掉后必须完整恢复原尺寸（修复 clientWidth 单向棘轮）
  await control.click('[data-module-button="eventMark"]');
  await control.fill('#eventMarkTitle', '第四届歌手大赛');
  await saved((value) => value.settings.modules.eventMark.title === '第四届歌手大赛', 'eventMark baseline title');
  await control.settle();
  const baseEventMark = await control.evaluate(`(() => {
    const zoom = parseInt(document.getElementById('focusScale')?.textContent || '0', 10);
    const fs = parseFloat(getComputedStyle(document.querySelector('#focusCanvas .event-mark-title')).fontSize);
    return { zoom, fs };
  })()`);
  await control.fill('#eventMarkTitle', '第四届歌手大赛12345678901234567890');
  await saved((value) => value.settings.modules.eventMark.title === '第四届歌手大赛12345678901234567890', 'eventMark long title');
  await control.settle();
  const shrunkEventMark = await control.evaluate(`(() => {
    const zoom = parseInt(document.getElementById('focusScale')?.textContent || '0', 10);
    const fs = parseFloat(getComputedStyle(document.querySelector('#focusCanvas .event-mark-title')).fontSize);
    return { zoom, fs };
  })()`);
  await control.fill('#eventMarkTitle', '第四届歌手大赛');
  await saved((value) => value.settings.modules.eventMark.title === '第四届歌手大赛', 'eventMark restored short title');
  await control.settle();
  const restoredEventMark = await control.evaluate(`(() => {
    const zoom = parseInt(document.getElementById('focusScale')?.textContent || '0', 10);
    const fs = parseFloat(getComputedStyle(document.querySelector('#focusCanvas .event-mark-title')).fontSize);
    return { zoom, fs };
  })()`);
  check(
    `eventMark focus preview shrinks on long input (${baseEventMark.zoom}%->${shrunkEventMark.zoom}%) and fully restores on delete (${restoredEventMark.zoom}%, ${restoredEventMark.fs}px)`,
    shrunkEventMark.zoom < baseEventMark.zoom - 15 && Math.abs(restoredEventMark.zoom - baseEventMark.zoom) <= 2 && restoredEventMark.fs === baseEventMark.fs,
  );

  // 左上角校徽居中飞入变形 · macOS / DawnUI 左右分栏设置与调试中心（主控台 + 歌词台双端校验）
  await patch('logo', { x: 260, y: 140 });
  await control.click('#brandCenterBtn');
  await control.wait(`!document.getElementById('brandCenterOverlay').hidden && document.getElementById('brandCenterBtn').classList.contains('is-morphed')`, 'brand center morphs open from emblem');
  await new Promise((r) => setTimeout(r, 450));
  const centeredModalOk = await control.evaluate(`(() => {
    const r = document.getElementById('brandCenterCard').getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    return Math.abs(cx - window.innerWidth / 2) <= 4 && Math.abs(cy - window.innerHeight / 2) <= 4 && document.querySelectorAll('#bcTabs .bc-nav-btn').length === 3;
  })()`);
  check('redesigned settings center opens dead-center with 3-item left rail navigation', centeredModalOk);
  await control.fill('#bcSnapName', '彩排定位快照');
  await control.click('#bcSnapSaveBtn');
  await control.wait(`document.querySelectorAll('#bcSnapList .bc-snap-item').length >= 1 && document.getElementById('bcSnapList').textContent.includes('彩排定位快照')`, 'local snapshot saved in list');
  await control.screenshot(path.join(output, 'brand-center-config-1920.png'));
  // 两步简洁二次确认重置布局，再用本机快照还原坐标
  await control.click('#bcResetLayoutBtn');
  await control.wait(`document.getElementById('bcResetLayoutBtn').classList.contains('is-confirming')`, 'inline layout reset confirm armed');
  await control.click('#bcResetLayoutBtn');
  await saved((value) => value.settings.modules.logo.x === 112 && value.settings.modules.logo.y === 70, 'inline layout reset restored default logo position');
  await control.click('#bcSnapList .bc-snap-btn.is-apply');
  await saved((value) => value.settings.modules.logo.x === 260 && value.settings.modules.logo.y === 140, 'applying saved snapshot restored custom logo position');
  await control.click('[data-bc-tab="access"]');
  await control.wait(`!document.querySelector('[data-bc-pane="access"]').hidden && document.querySelectorAll('#bcCheckList .bc-check-item').length === 4 && document.querySelectorAll('#bcUrlList .bc-url-item').length === 4`, 'access tab displays 4 preflight checks and 4 copyable URLs');
  await control.screenshot(path.join(output, 'brand-center-access-1920.png'));
  await control.click('[data-bc-tab="debug"]');
  await control.wait(`!document.querySelector('[data-bc-pane="debug"]').hidden && document.getElementById('bcMicCanvas').clientWidth > 100 && document.querySelectorAll('#bcTelemetryGrid .bc-tele-cell').length === 4`, 'debug tab renders mic waveform canvas and 4 telemetry cells');
  await control.screenshot(path.join(output, 'brand-center-debug-1920.png'));
  await control.click('[data-bc-tab="config"]');
  await control.theme('light');
  await control.settle();
  await control.screenshot(path.join(output, 'brand-center-light-1920.png'));
  await control.theme('dark');
  await control.click('#bcCloseBtn');
  await control.wait(`document.getElementById('brandCenterOverlay').hidden && !document.getElementById('brandCenterBtn').classList.contains('is-morphed')`, 'brand center morphs closed cleanly');
  await lyrics.click('#brandCenterBtn');
  await lyrics.wait(`!document.getElementById('brandCenterOverlay').hidden`, 'lyrics page emblem also opens shared brand center');
  await lyrics.click('#bcCloseBtn');
  await lyrics.wait(`document.getElementById('brandCenterOverlay').hidden`, 'lyrics page brand center closes cleanly');
  check('centered macOS/DawnUI split-pane settings center works across all 3 categories, snapshots, inline reset, and both pages', true);
  // 校验「清空所有配置」：全部开关关闭、文案与名单清空、数值恢复默认、本机快照清空、但磁盘曲库 LRC 完整保留
  const songsBeforeClear = await lyrics.evaluate(`document.querySelectorAll('#songList .song-item, #songList [data-song-id]').length`);
  await control.click('#brandCenterBtn');
  await control.wait(`!document.getElementById('brandCenterOverlay').hidden`, 'reopen brand center for full config clear');
  await control.click('#bcResetAllBtn');
  await control.wait(`document.getElementById('bcResetAllBtn').classList.contains('is-confirming')`, 'inline full clear confirm armed');
  await control.click('#bcResetAllBtn');
  await saved((value) => {
    const s = value.settings;
    return Object.values(s.modules).every((m) => m.visible === false && m.scale === 1 && m.opacity === 100)
      && s.layout?.autoAvoid === false
      && s.modules.logo.showMark === false && s.modules.logo.title === ''
      && s.modules.eventMark.showMark === false && s.modules.eventMark.title === ''
      && s.modules.hosts.people.length === 0 && s.modules.program.items.length === 0
      && s.modules.program.autoLoadLyrics === false && s.modules.program.autoHideAfterTear === false
      && s.modules.ticker.presets.length === 0
      && s.curtain.mode === 'off' && s.curtain.showMark === false && s.curtain.blackShowText === false;
  }, 'full config clear switches everything off and resets numeric defaults');
  await control.wait(`!document.getElementById('safeAreaToggle').checked && !document.getElementById('autoAvoidToggle').checked && document.querySelectorAll('#bcSnapList .bc-snap-item').length === 0`, 'client switches and local snapshots cleared');
  const diagCleared = await (await fetch(`${base}/api/diagnostics`)).json();
  check('clear all configs turns off every switch, resets numeric defaults, clears local snapshots, and preserves disk songs', diagCleared.library.songCount >= Math.max(1, songsBeforeClear));
  await control.click('#bcCloseBtn');
  await control.wait(`document.getElementById('brandCenterOverlay').hidden`, 'close brand center after full clear');
  // 14 寸 FHD 笔记本主控台（1280×610）检查收拢 OBS 顶栏零溢出
  await control.resize(1280, 610);
  await control.settle();
  const controlLaptopOverflow = await control.evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  await control.screenshot(path.join(output, 'control-laptop-1280x610.png'));
  await control.resize(1920, 1080);
  check(`control page header with collapsed OBS menu has zero overflow on 14" laptop (${controlLaptopOverflow}px)`, controlLaptopOverflow <= 2);

  // 全局核查：主控台、歌词台、OBS 停靠面板均无多余按钮原生 title 悬停提示
  const leftoverTitles = await Promise.all([
    control.evaluate(`document.querySelectorAll('button[title], a[title], [role="button"][title]').length`),
    lyrics.evaluate(`document.querySelectorAll('button[title], a[title], [role="button"][title]').length`),
    dock.evaluate(`document.querySelectorAll('button[title], a[title], [role="button"][title]').length`),
  ]);
  check(`all three workspaces strip unsolicited native button title tooltips (${leftoverTitles.join('/')})`, leftoverTitles.every((n) => n === 0));
  check('dark-mode checked checkbox preserves solid high-contrast fill on hover', await control.evaluate(`(() => {
    const rules = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } });
    return rules.some((r) => r.selectorText?.includes('input[type="checkbox"]:hover:not(:disabled):not(:checked)'));
  })()`));

  const pageErrors = [control, reloadedControl, overlay, lyrics, dock].flatMap((client) => client.errors);
  check(`browser pages have no runtime or resource errors${pageErrors.length ? `: ${pageErrors.join('; ')}` : ''}`, !pageErrors.length);
  console.log(`All ${checks} UI checks passed. Diagnostic screenshot: tools/.tmp/ui-final.png`);
}).catch((error) => { console.error(error); process.exitCode = 1; });
