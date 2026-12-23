/**
 * Link switch on the Situation Solver system map.
 * Without this script the figure has no data-link attribute and the page shows both states.
 * ?link=down opens the page with the link down (used by qa/contrast.py).
 */
const map = document.getElementById('link-map');
const buttons = map.querySelectorAll('[data-set-link]');

function setLink(state) {
  const next = state === 'down' ? 'down' : 'up';
  map.dataset.link = next;
  buttons.forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.setLink === next)));
}

buttons.forEach((btn) => btn.addEventListener('click', () => setLink(btn.dataset.setLink)));
setLink(new URLSearchParams(location.search).get('link'));
