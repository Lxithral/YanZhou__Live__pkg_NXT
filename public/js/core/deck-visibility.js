/**
 * 底部导播条的显示 / 隐藏开关。
 * 开关在页面右上角，状态存本机 localStorage，主控台与歌词台共用。
 */
const STORAGE_KEY = 'yanzhou-deck-visible';

function readVisible() {
  try { return localStorage.getItem(STORAGE_KEY) !== '0'; } catch { return true; }
}

export function bindDeckVisibility(toggle, deck) {
  if (!toggle || !deck) return;
  let visible = readVisible();
  const apply = () => {
    deck.hidden = !visible;
    toggle.setAttribute('aria-pressed', String(visible));
    toggle.title = visible ? '隐藏底部导播条' : '显示底部导播条';
  };
  toggle.addEventListener('click', () => {
    visible = !visible;
    try { localStorage.setItem(STORAGE_KEY, visible ? '1' : '0'); } catch {}
    apply();
  });
  window.addEventListener('storage', ({ key }) => {
    if (key !== STORAGE_KEY) return;
    visible = readVisible();
    apply();
  });
  apply();
}
