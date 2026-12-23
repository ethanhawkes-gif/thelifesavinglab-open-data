/**
 * Lightweight shared theme sync (Deep-Water Watch <-> Daylight Chart Mode)
 * for interior reference rooms — zero WebGL overhead on tables & text pages.
 */
const rootEl = document.documentElement;
const modeButtons = document.querySelectorAll('[data-set-mode]');
const saved = sessionStorage.getItem('lsl-view-mode') || '3d';

function applyMode(mode) {
  const next = mode === 'chart' ? 'chart' : '3d';
  rootEl.setAttribute('data-mode', next);
  sessionStorage.setItem('lsl-view-mode', next);
  modeButtons.forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.setMode === next));
  });
}

modeButtons.forEach((btn) => {
  btn.addEventListener('click', () => applyMode(btn.dataset.setMode));
});

applyMode(saved);

const header = document.querySelector('.site-header');
function syncHeader() {
  header.classList.toggle('is-scrolled', window.scrollY > 24);
}
window.addEventListener('scroll', syncHeader, { passive: true });
syncHeader();
