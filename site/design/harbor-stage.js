/**
 * The Life-Saving Lab — Continuous Deep-Water Watch · Stage v2
 *
 * One coherent, physically lit world instead of stacked effects:
 * 1. Shared GLSL sky model (night → pre-dawn) drives the visible sky dome, the ocean's
 *    Fresnel reflections, AND a PMREM environment map — so water, sky and station agree.
 * 2. 7-wave Gerstner ocean on a camera-following polar grid (seamless to the horizon),
 *    GGX moon/dawn glitter path, Jacobian crest foam, island wash, restrained contours.
 * 3. Procedural PBR 1908 Wood Island Station (shingle walls, gable roof, watch tower,
 *    lantern, slipway, signal mast, granite island) lit by moon, sky and its own lamp.
 *    It never moves: the camera flies a damped spline past it and it recedes into haze.
 *    `window.LSL_STAGE.loadStationGLB(url)` swaps in a real scan.
 * 4. Real NOAA NCEI CUDEM Portsmouth Harbor relief rises beneath Wood Island's true
 *    position while the sea turns to glass; damped drag-orbit, flowing USV corridor
 *    pulses, and clickable site readouts sampled from the real DEM.
 * 5. Lazy init: Chart Mode never creates a WebGL context (zero GPU).
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const rootEl = document.documentElement;
rootEl.classList.add('js-enabled');

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const urlParams = new URLSearchParams(window.location.search);
// `?t=12` freezes scene time for deterministic QA renders; `?conditions=fog` picks a preset.
const FREEZE_T = urlParams.has('t') ? parseFloat(urlParams.get('t')) : NaN;
const FROZEN = Number.isFinite(FREEZE_T);

// ---------------------------------------------------------------------------
// 0. Light conditions — one state drives sky, sea, station light, mist, scrim
//    and the barograph readout, so every instrument agrees with the scene.
// ---------------------------------------------------------------------------
const CONDITIONS = {
  clear: { label: 'Clear Night', cloud: 0.35, fog: 0.0, overcast: 0.0, sea: 1.0, swell: '4.2 FT', period: 8.1, scrim: 0.0 },
  overcast: { label: 'Overcast', cloud: 1.0, fog: 0.12, overcast: 1.0, sea: 1.12, swell: '5.1 FT', period: 8.8, scrim: 0.12 },
  fog: { label: 'Fog', cloud: 1.0, fog: 1.0, overcast: 0.9, sea: 0.72, swell: '2.6 FT', period: 7.2, scrim: 0.4 },
  heavy: { label: 'Heavy Sea', cloud: 0.85, fog: 0.22, overcast: 0.65, sea: 1.7, swell: '9.8 FT', period: 10.6, scrim: 0.18 },
};
const CONDITION_ORDER = ['clear', 'overcast', 'fog', 'heavy'];
let conditionName = CONDITIONS[urlParams.get('conditions')] ? urlParams.get('conditions') : 'clear';
const light = { ...CONDITIONS[conditionName] };

// Real synodic moon phase for "now" (0 new → 0.5 full); position stays art-directed.
function moonPhaseAt(date) {
  const synodic = 29.530588853;
  const days = (date.getTime() - Date.UTC(2000, 0, 6, 18, 14)) / 86400000;
  return (((days % synodic) + synodic) % synodic) / synodic;
}
const MOON_PHASE = moonPhaseAt(new Date());
const MOON_ILLUM = (1 - Math.cos(MOON_PHASE * Math.PI * 2)) / 2;
const smooth = (x, a, b) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const damp = (cur, target, lambda, dt) => THREE.MathUtils.damp(cur, target, lambda, dt);

// Critically damped spring (Unity SmoothDamp) — frame-rate independent scroll inertia.
function smoothDamp(state, target, smoothTime, dt) {
  const omega = 2 / smoothTime;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = state.value - target;
  const temp = (state.vel + omega * change) * dt;
  state.vel = (state.vel - omega * temp) * exp;
  state.value = target + (change + temp) * exp;
}

// ---------------------------------------------------------------------------
// 1. Mode controller (3D Ocean ↔ Chart Mode). Chart Mode never touches the GPU.
// ---------------------------------------------------------------------------
const modeButtons = document.querySelectorAll('[data-set-mode]');
let currentMode = sessionStorage.getItem('lsl-view-mode') === 'chart' ? 'chart' : '3d';
let renderActive = false;
let rafId = null;
let stageReady = false;

function applyMode(mode) {
  currentMode = mode === 'chart' ? 'chart' : '3d';
  rootEl.setAttribute('data-mode', currentMode);
  sessionStorage.setItem('lsl-view-mode', currentMode);
  modeButtons.forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.setMode === currentMode)));
  if (currentMode === 'chart') {
    stopLoop();
    drawBarograph(1.2);
  } else {
    requestStage();
    if (stageReady) startLoop();
  }
}
modeButtons.forEach((btn) => btn.addEventListener('click', () => applyMode(btn.dataset.setMode)));

const condButton = document.getElementById('conditions-toggle');
const condLabelEl = document.getElementById('conditions-label');
const baroSwellEl = document.getElementById('baro-swell');
const baroPeriodEl = document.getElementById('baro-period');
function setConditions(name, { snap = false } = {}) {
  if (!CONDITIONS[name]) return;
  conditionName = name;
  const c = CONDITIONS[name];
  if (snap) Object.assign(light, c);
  rootEl.style.setProperty('--scrim-boost', String(c.scrim));
  rootEl.dataset.conditions = name;
  if (condLabelEl) {
    condLabelEl.textContent = c.label;
  } else if (condButton) {
    condButton.textContent = c.label;
  }
  if (condButton) {
    condButton.setAttribute('aria-label', `Simulated sea conditions: ${c.label}. Activate to change.`);
  }
  if (baroSwellEl) baroSwellEl.textContent = c.swell;
  if (baroPeriodEl) baroPeriodEl.textContent = `${c.period.toFixed(1)} SEC`;
  if (currentMode === 'chart' || !renderActive) drawBarograph(1.2);
  if (prefersReducedMotion && typeof renderFrame === 'function' && stageReady) renderFrame(performance.now());
}
if (condButton) {
  condButton.addEventListener('click', () => {
    const i = CONDITION_ORDER.indexOf(conditionName);
    setConditions(CONDITION_ORDER[(i + 1) % CONDITION_ORDER.length], { snap: prefersReducedMotion });
  });
}

// Sticky glass header tightens once the page leaves the top.
const headerEl = document.querySelector('.site-header');
function updateHeader() {
  if (headerEl) headerEl.classList.toggle('is-scrolled', window.scrollY > 24);
}
window.addEventListener('scroll', updateHeader, { passive: true });
updateHeader();

// ---------------------------------------------------------------------------
// 2. Simulated NOAA Buoy 44007 barograph — a time-domain sea-surface trace whose
//    dominant component really is the 8.1 s period printed beside it.
// ---------------------------------------------------------------------------
const baroCanvas = document.getElementById('barograph-canvas');
const baroCtx = baroCanvas ? baroCanvas.getContext('2d') : null;
const SEA_COMPONENTS = [
  { T: 8.1, a: 1.0, p: 0.0 },
  { T: 11.6, a: 0.42, p: 1.7 },
  { T: 5.3, a: 0.34, p: 4.1 },
  { T: 3.1, a: 0.16, p: 2.2 },
];
function seaSurface(t) {
  const k = light.period / 8.1;
  let y = 0;
  for (const c of SEA_COMPONENTS) y += c.a * Math.sin((Math.PI * 2 * t) / (c.T * k) + c.p);
  return (y / 1.92) * clamp(0.55 + 0.45 * light.sea, 0.6, 1.25);
}

function drawBarograph(t) {
  if (!baroCanvas || !baroCtx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = baroCanvas.clientWidth || 240;
  const h = baroCanvas.clientHeight || 36;
  if (baroCanvas.width !== Math.round(w * dpr) || baroCanvas.height !== Math.round(h * dpr)) {
    baroCanvas.width = Math.round(w * dpr);
    baroCanvas.height = Math.round(h * dpr);
  }
  const ctx = baroCtx;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const isChart = currentMode === 'chart';
  const mid = Math.round(h * 0.5) + 0.5;
  const windowSec = 48;
  const pxPerSec = w / windowSec;

  // 10-second chart ticks drifting with time, like paper moving under the pen
  ctx.strokeStyle = isChart ? 'rgba(11, 25, 38, 0.14)' : 'rgba(111, 166, 188, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  const offset = (t % 10) * pxPerSec;
  for (let x = w - offset; x > -1; x -= 10 * pxPerSec) {
    const xx = Math.round(x) + 0.5;
    ctx.moveTo(xx, mid - 4);
    ctx.lineTo(xx, mid + 4);
  }
  ctx.moveTo(0, mid);
  ctx.lineTo(w, mid);
  ctx.stroke();

  // Trace with soft fade at the oldest (left) end
  const amp = h * 0.36;
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  if (isChart) {
    grad.addColorStop(0, 'rgba(11, 25, 38, 0)');
    grad.addColorStop(0.18, 'rgba(11, 25, 38, 0.75)');
    grad.addColorStop(1, 'rgba(11, 25, 38, 1)');
  } else {
    grad.addColorStop(0, 'rgba(111, 166, 188, 0)');
    grad.addColorStop(0.18, 'rgba(111, 166, 188, 0.7)');
    grad.addColorStop(1, 'rgba(154, 194, 210, 1)');
  }
  ctx.strokeStyle = grad;
  ctx.lineWidth = 1.35;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let x = 0; x <= w; x += 1.5) {
    const sampleT = t - (w - x) / pxPerSec;
    const y = mid - seaSurface(sampleT) * amp;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Pen nib at "now"
  const nowY = mid - seaSurface(t) * amp;
  ctx.fillStyle = isChart ? '#8a5600' : '#f5d48a';
  ctx.beginPath();
  ctx.arc(w - 2.5, nowY, 2.2, 0, Math.PI * 2);
  ctx.fill();
}
drawBarograph(1.2);

// ---------------------------------------------------------------------------
// 3. Scroll reveal
// ---------------------------------------------------------------------------
const revealEls = document.querySelectorAll('[data-reveal]');
if ('IntersectionObserver' in window && !prefersReducedMotion) {
  const obs = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          obs.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.08, rootMargin: '0px 0px -30px 0px' }
  );
  revealEls.forEach((el) => obs.observe(el));
} else {
  revealEls.forEach((el) => el.classList.add('is-visible'));
}

// ---------------------------------------------------------------------------
// 4. Harbor sites (real GPS), layers, readouts
// ---------------------------------------------------------------------------
const NOAA_BBOX = { west: -70.732, south: 43.038, east: -70.668, north: 43.092 };
const HARBOR_WORLD_SIZE = 84;
let noaaGrid = null;

const SITES = [
  {
    id: 'wood-island', name: 'Wood Island Life Saving Station', label: 'Wood Island Station · 1908',
    lat: 43.0641, lon: -70.6975, tone: 'lamp', layer: 'all', badge: '1908 Station',
    note: 'Historic Duluth-style station in Kittery, Maine — the anchor of the Lab.',
    labeled: true,
  },
  {
    id: 'kittery', name: 'Kittery Point Drill Waters', label: 'Kittery Point Drill · USV / Drone',
    lat: 43.0768, lon: -70.6955, tone: 'signal', layer: 'youth', badge: 'In Development · June 2027',
    note: 'Staged drone and sea-robot rescues toward a manikin: licensed safety boats, manikins only.',
    labeled: true,
  },
  {
    id: 'fort-constitution', name: 'Fort Constitution · New Castle', label: 'Portsmouth Harbor · 1908–1940 Logs',
    lat: 43.0715, lon: -70.7105, tone: 'lamp', layer: 'archive', badge: 'Archive Preview', archive: true,
    labeled: true,
  },
  { id: 'whaleback', name: 'Whaleback Ledge', lat: 43.0599, lon: -70.6962, tone: 'lamp', layer: 'archive', badge: 'Archive Preview', archive: true },
  { id: 'gerrish', name: 'Gerrish Island · Fort Foster', lat: 43.0671, lon: -70.6913, tone: 'lamp', layer: 'archive', badge: 'Archive Preview', archive: true },
  { id: 'odiorne', name: 'Odiorne Point Shelf', lat: 43.0445, lon: -70.716, tone: 'lamp', layer: 'archive', badge: 'Archive Preview', archive: true },
  { id: 'kitts-rocks', name: 'Kitts Rocks', lat: 43.0562, lon: -70.6852, tone: 'lamp', layer: 'archive', badge: 'Archive Preview', archive: true },
  { id: 'piscataqua', name: 'Piscataqua Entrance Shoal', lat: 43.0665, lon: -70.7042, tone: 'lamp', layer: 'archive', badge: 'Archive Preview', archive: true },
  {
    id: 'offshore', name: 'Gulf of Maine · MOB Drift Sector', label: 'Gulf of Maine · MOB Drift Sector',
    lat: 43.0475, lon: -70.6805, tone: 'tide', layer: 'solver', badge: 'In Development',
    note: 'Illustrative person-overboard drift sector for the Situation at Sea Solver — lobster crews first.',
    labeled: true,
  },
];
const ARCHIVE_NOTE =
  'Navigational hazard shown for orientation, not a verified incident. 1908–1940 station-log entries near here are still being transcribed.';

function latLonToHarborXZ(lat, lon) {
  const u = (lon - NOAA_BBOX.west) / (NOAA_BBOX.east - NOAA_BBOX.west);
  const v = (NOAA_BBOX.north - lat) / (NOAA_BBOX.north - NOAA_BBOX.south);
  return { x: (u - 0.5) * HARBOR_WORLD_SIZE, z: (v - 0.5) * HARBOR_WORLD_SIZE };
}
function sampleNoaaMeters(lat, lon) {
  if (!noaaGrid) return 0;
  const u = clamp((lon - NOAA_BBOX.west) / (NOAA_BBOX.east - NOAA_BBOX.west), 0, 1);
  const v = clamp((NOAA_BBOX.north - lat) / (NOAA_BBOX.north - NOAA_BBOX.south), 0, 1);
  const fx = u * (noaaGrid.width - 1);
  const fy = v * (noaaGrid.height - 1);
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const x1 = Math.min(x0 + 1, noaaGrid.width - 1), y1 = Math.min(y0 + 1, noaaGrid.height - 1);
  const tx = fx - x0, ty = fy - y0;
  const d = noaaGrid.data, W = noaaGrid.width;
  const a = d[y0 * W + x0] * (1 - tx) + d[y0 * W + x1] * tx;
  const b = d[y1 * W + x0] * (1 - tx) + d[y1 * W + x1] * tx;
  return (a * (1 - ty) + b * ty) / 10;
}
const RELIEF = HARBOR_WORLD_SIZE / 66;
function metersToSceneY(m) {
  return m >= 0 ? Math.pow(m / 24.0, 0.72) * 3.6 * RELIEF : -(Math.pow(-m / 28.0, 0.78) * 3.4 * RELIEF);
}
function formatLatLon(lat, lon) {
  const fmt = (v, pos, neg) => {
    const a = Math.abs(v);
    const deg = Math.floor(a);
    const min = (a - deg) * 60;
    return `${deg}°${min.toFixed(2).padStart(5, '0')}′ ${v >= 0 ? pos : neg}`;
  };
  return `${fmt(lat, 'N', 'S')} · ${fmt(lon, 'E', 'W')}`;
}

let activeHarborLayer = 'all';
let selectedSiteId = null;
let hoveredSiteId = null;
const layerButtons = document.querySelectorAll('[data-layer]');
const pillarPlates = document.querySelectorAll('[data-pillar]');

function setHarborLayer(layer) {
  activeHarborLayer = layer;
  layerButtons.forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.layer === layer)));
  pillarPlates.forEach((plate) => plate.classList.toggle('is-focused', layer !== 'all' && plate.dataset.pillar === layer));
}
layerButtons.forEach((btn) => btn.addEventListener('click', () => setHarborLayer(btn.dataset.layer)));
pillarPlates.forEach((plate) => {
  plate.addEventListener('mouseenter', () => setHarborLayer(plate.dataset.pillar));
  plate.addEventListener('focusin', () => setHarborLayer(plate.dataset.pillar));
  plate.addEventListener('mouseleave', () => setHarborLayer('all'));
  plate.addEventListener('focusout', (e) => {
    if (!plate.contains(e.relatedTarget)) setHarborLayer('all');
  });
});

const apertureEl = document.getElementById('harbor-aperture');
const markerLayerEl = document.getElementById('harbor-markers');
const readoutEl = document.getElementById('pin-readout');
const siteIndexEl = document.getElementById('harbor-site-index');
const markerEls = {};

function siteById(id) {
  return SITES.find((s) => s.id === id) || null;
}

function renderReadout(site) {
  if (!readoutEl) return;
  if (!site) {
    readoutEl.hidden = true;
    readoutEl.innerHTML = '';
    return;
  }
  const m = sampleNoaaMeters(site.lat, site.lon);
  const depthText = noaaGrid
    ? m < 0
      ? `${Math.abs(m).toFixed(1)} m depth`
      : `${m.toFixed(1)} m elevation`
    : 'DEM loading';
  readoutEl.dataset.tone = site.tone;
  readoutEl.innerHTML = `
    <div class="readout-head">
      <span class="readout-dot" aria-hidden="true"></span>
      <span class="readout-title">${site.name}</span>
      <button type="button" class="readout-close" aria-label="Close site readout">×</button>
    </div>
    <dl class="readout-data">
      <div><dt>Position</dt><dd>${formatLatLon(site.lat, site.lon)}</dd></div>
      <div><dt>NOAA CUDEM</dt><dd>${depthText}</dd></div>
    </dl>
    <p class="readout-note"><span class="badge${site.archive ? ' preview' : ''}">${site.badge}</span> ${site.archive ? ARCHIVE_NOTE : site.note}</p>`;
  readoutEl.hidden = false;
  readoutEl.querySelector('.readout-close').addEventListener('click', () => selectSite(null));
}

function selectSite(id, { fromIndex = false } = {}) {
  selectedSiteId = selectedSiteId === id && !fromIndex ? null : id;
  const site = siteById(selectedSiteId);
  renderReadout(site);
  if (siteIndexEl) {
    siteIndexEl.querySelectorAll('button[data-site]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.site === selectedSiteId)));
  }
  Object.entries(markerEls).forEach(([sid, el]) => el.classList.toggle('is-selected', sid === selectedSiteId));
  if (site && site.layer !== 'all' && activeHarborLayer !== 'all' && activeHarborLayer !== site.layer) setHarborLayer('all');
  orbit.focus = site ? site.id : null;
}

// Accessible site index (always in DOM; doubles as the Chart Mode list)
if (siteIndexEl) {
  siteIndexEl.innerHTML = SITES.map(
    (s) => `<li><button type="button" data-site="${s.id}" data-tone="${s.tone}" aria-pressed="false"><span class="pin-dot" aria-hidden="true"></span>${s.name}</button></li>`
  ).join('');
  siteIndexEl.querySelectorAll('button[data-site]').forEach((b) =>
    b.addEventListener('click', () => selectSite(b.dataset.site === selectedSiteId ? null : b.dataset.site, { fromIndex: true }))
  );
}

// Projected 3D markers (pointer convenience; the index above is the keyboard path)
if (markerLayerEl) {
  SITES.forEach((s) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'harbor-marker' + (s.labeled ? ' is-labeled' : '');
    el.dataset.tone = s.tone;
    el.tabIndex = -1;
    el.innerHTML = `<span class="pin-dot"></span><span class="marker-label">${s.label || s.name}</span>`;
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      selectSite(s.id);
    });
    el.addEventListener('pointerenter', () => (hoveredSiteId = s.id));
    el.addEventListener('pointerleave', () => (hoveredSiteId = null));
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    markerLayerEl.appendChild(el);
    markerEls[s.id] = el;
  });
}

// Damped drag-to-orbit with inertia (Band 3)
const orbit = {
  dragging: false, moved: 0, lastX: 0, lastY: 0,
  yaw: 0, pitch: 0, targetYaw: 0, targetPitch: 0, velYaw: 0, velPitch: 0,
  focus: null, focusWeight: 0, idle: 0,
};
if (apertureEl) {
  apertureEl.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a, .pin-readout, .harbor-site-index')) return;
    orbit.dragging = true;
    orbit.moved = 0;
    orbit.lastX = e.clientX;
    orbit.lastY = e.clientY;
    orbit.velYaw = orbit.velPitch = 0;
    apertureEl.classList.add('is-dragging');
  });
  window.addEventListener(
    'pointermove',
    (e) => {
      if (!orbit.dragging) return;
      const dx = e.clientX - orbit.lastX;
      const dy = e.clientY - orbit.lastY;
      orbit.lastX = e.clientX;
      orbit.lastY = e.clientY;
      orbit.moved += Math.abs(dx) + Math.abs(dy);
      const isTouch = e.pointerType === 'touch';
      orbit.velYaw = dx * 0.0052;
      orbit.velPitch = isTouch ? 0 : dy * 0.0034;
      orbit.targetYaw = clamp(orbit.targetYaw + orbit.velYaw, -1.05, 1.05);
      orbit.targetPitch = clamp(orbit.targetPitch + orbit.velPitch, -0.32, 0.36);
    },
    { passive: true }
  );
  const endDrag = () => {
    if (!orbit.dragging) return;
    orbit.dragging = false;
    apertureEl.classList.remove('is-dragging');
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  apertureEl.addEventListener('keydown', (e) => {
    const step = 0.12;
    if (e.key === 'ArrowLeft') orbit.targetYaw = clamp(orbit.targetYaw - step, -1.05, 1.05);
    else if (e.key === 'ArrowRight') orbit.targetYaw = clamp(orbit.targetYaw + step, -1.05, 1.05);
    else if (e.key === 'ArrowUp') orbit.targetPitch = clamp(orbit.targetPitch - step * 0.6, -0.32, 0.36);
    else if (e.key === 'ArrowDown') orbit.targetPitch = clamp(orbit.targetPitch + step * 0.6, -0.32, 0.36);
    else if (e.key === 'Escape') selectSite(null);
    else return;
    e.preventDefault();
  });
}

const compassTrackEl = document.getElementById('compass-track');
const pointer = { targetX: 0, targetY: 0, x: 0, y: 0 };
window.addEventListener(
  'pointermove',
  (e) => {
    if (prefersReducedMotion || FROZEN || e.pointerType === 'touch') return;
    pointer.targetX = (e.clientX / window.innerWidth - 0.5) * 2;
    pointer.targetY = (e.clientY / window.innerHeight - 0.5) * 2;
  },
  { passive: true }
);

// ---------------------------------------------------------------------------
// 5. Shared GLSL: one sky model for dome, ocean reflection, and environment map
// ---------------------------------------------------------------------------
const MOON_DIR = new THREE.Vector3(0.189, 0.131, -0.973).normalize();
const SUN_DIR = new THREE.Vector3(0.515, 0.015, -0.857).normalize();

const shared = {
  uTime: { value: 0 },
  uDawn: { value: 0 },
  uMoonDir: { value: MOON_DIR.clone() },
  uSunDir: { value: SUN_DIR.clone() },
  uCloud: { value: light.cloud },
  uFog: { value: light.fog },
  uOvercast: { value: light.overcast },
  uSea: { value: light.sea },
  uMoonPhase: { value: MOON_PHASE },
  uMoonIllum: { value: MOON_ILLUM },
};

const SKY_GLSL = /* glsl */ `
  uniform float uDawn;
  uniform float uTime;
  uniform vec3 uMoonDir;
  uniform vec3 uSunDir;
  uniform float uCloud;
  uniform float uFog;
  uniform float uOvercast;
  uniform float uSea;
  uniform float uMoonPhase;
  uniform float uMoonIllum;

  float h21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
  }

  // Linear HDR radiance of the sky in direction dir (no stars / clouds).
  vec3 skyBase(vec3 dir) {
    float y = dir.y;
    float up = max(y, 0.0);
    vec3 nightZen = vec3(0.0030, 0.0072, 0.0135);
    vec3 nightHor = vec3(0.0175, 0.0345, 0.0520);
    vec3 dawnZen  = vec3(0.0060, 0.0170, 0.0400);
    vec3 dawnHor  = vec3(0.0600, 0.0820, 0.1050);
    vec3 zen = mix(nightZen, dawnZen, uDawn);
    vec3 hor = mix(nightHor, dawnHor, uDawn);
    // Overcast: a low slate lid, flatter gradient
    zen = mix(zen, mix(vec3(0.0050, 0.0078, 0.0105), vec3(0.018, 0.024, 0.031), uDawn), uOvercast);
    hor = mix(hor, mix(vec3(0.0150, 0.0225, 0.0290), vec3(0.052, 0.061, 0.068), uDawn), uOvercast);
    vec3 col = mix(zen, hor, pow(1.0 - up, mix(3.6, 2.2, uOvercast)));
    // Aerial-perspective haze band hugging the horizon
    col += hor * 0.38 * pow(1.0 - abs(y), 14.0);

    // Moon: forward-scattering halo; cloud or fog spreads it into a broad glow
    float mu = max(dot(dir, uMoonDir), 0.0);
    float moonVis = (1.0 - uDawn * 0.9) * (0.35 + 0.65 * uMoonIllum);
    float diffuseSky = max(uOvercast, uFog);
    col += vec3(0.050, 0.068, 0.086) * pow(mu, mix(10.0, 2.6, diffuseSky)) * moonVis * mix(1.0, 0.55, diffuseSky);
    col += vec3(0.090, 0.110, 0.130) * pow(mu, 90.0) * moonVis * (1.0 - diffuseSky);

    // Pre-dawn break: warm scattering low around the sun's azimuth
    vec3 flatDir = normalize(vec3(dir.x, max(y, 0.0) * 0.55, dir.z));
    float su = max(dot(flatDir, uSunDir), 0.0);
    float low = pow(1.0 - up, 9.0);
    float lowBand = pow(1.0 - up, 22.0);
    float breakVis = 1.0 - 0.65 * uOvercast;
    col += vec3(0.62, 0.28, 0.10) * pow(su, mix(4.0, 2.0, uFog)) * low * uDawn * 0.30 * breakVis;
    col += vec3(1.00, 0.62, 0.32) * pow(su, 36.0) * lowBand * uDawn * 0.85 * breakVis * (1.0 - 0.7 * uFog);

    // Sea fog: everything greys toward a luminous low haze, densest at the horizon
    vec3 fogTone = mix(vec3(0.050, 0.064, 0.074), vec3(0.115, 0.120, 0.124), uDawn) * (0.75 + 0.25 * uMoonIllum);
    col = mix(col, fogTone, uFog * (0.55 + 0.4 * pow(1.0 - up, 2.5)));

    if (y < 0.0) {
      // Below the horizon (reflection rays / rim gap): continuous with the glow, then darker
      col = mix(col, zen * 0.7, smoothstep(0.0, 0.3, -y));
    }
    return col;
  }

  vec3 skyFull(vec3 dir) {
    vec3 col = skyBase(dir);
    float up = max(dir.y, 0.0);
    float night = 1.0 - uDawn;

    // Sparse, faint stars (night only, thinned near horizon and moon)
    vec3 sd = dir * 230.0;
    vec3 cell = floor(sd);
    float hs = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    float star = step(0.9968, hs) * (1.0 - smoothstep(0.08, 0.22, length(fract(sd) - 0.5)));
    float tw = 0.65 + 0.35 * sin(uTime * (1.5 + hs * 3.0) + hs * 40.0);
    float mu = dot(dir, uMoonDir);
    float diffuseSky = max(uOvercast, uFog);
    float clearSky = (1.0 - uCloud * 0.8) * (1.0 - uFog);
    col += vec3(0.55, 0.62, 0.70) * star * tw * smoothstep(0.06, 0.35, up) * night * (1.0 - smoothstep(0.93, 0.99, mu)) * 0.45 * clearSky;

    // Moon disc: real phase terminator, limb darkening, faint maria, earthshine
    vec3 mRight = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)));
    vec3 mUp = cross(mRight, uMoonDir);
    vec3 off = dir - uMoonDir * dot(dir, uMoonDir);
    vec2 md = vec2(dot(off, mRight), dot(off, mUp)) / 0.0112;
    float r2 = dot(md, md);
    if (r2 < 1.15 && mu > 0.99) {
      float edge = 1.0 - smoothstep(0.86, 1.0, r2);
      vec3 n = vec3(md, sqrt(max(1.0 - r2, 0.0)));
      float ph = uMoonPhase * 6.2831853;
      vec3 Lm = vec3(sin(ph), 0.0, -cos(ph));
      float lit = smoothstep(-0.06, 0.10, dot(n, Lm));
      float maria = 0.78 + 0.22 * vnoise(md * 2.6 + 11.0) * vnoise(md * 5.3 + 3.0) * 2.0;
      float limb = mix(0.72, 1.0, n.z);
      float moonL = (lit * maria * limb + 0.035) * edge;
      float discVis = pow(1.0 - uDawn, 3.0) * (1.0 - smoothstep(0.0, 0.55, diffuseSky));
      col += vec3(0.80, 0.83, 0.85) * moonL * discVis;
    }

    // Marine stratus, silver-lined by the moon, warmed at dawn
    vec2 cuv = dir.xz / (up + 0.14) * 0.85 + vec2(uTime * 0.005, -uTime * 0.0025);
    float c = vnoise(cuv * 1.5) * 0.58 + vnoise(cuv * 3.6 + 3.1) * 0.30 + vnoise(cuv * 8.1 + 7.7) * 0.12;
    float cover = smoothstep(0.50 - 0.40 * uCloud, 0.86 - 0.30 * uCloud, c) * smoothstep(0.015, 0.12, up) * (1.0 - smoothstep(0.42 + 0.5 * uCloud, 0.85 + 0.15 * uCloud, up));
    cover *= 1.0 - uFog * 0.85;
    float lit = pow(max(mu, 0.0), 7.0);
    vec3 cloudNight = vec3(0.0085, 0.0150, 0.0230) + vec3(0.060, 0.072, 0.085) * lit;
    vec3 cloudDawn = vec3(0.016, 0.026, 0.040) + vec3(0.20, 0.10, 0.045) * pow(max(dot(normalize(vec3(dir.x, 0.0, dir.z)), uSunDir), 0.0), 8.0) * (1.0 - smoothstep(0.05, 0.3, up));
    cloudNight = mix(cloudNight, vec3(0.0070, 0.0100, 0.0135) + vec3(0.020, 0.024, 0.028) * pow(max(mu, 0.0), 3.0), uOvercast);
    col = mix(col, mix(cloudNight, cloudDawn, uDawn), cover * mix(0.55, 0.8, uOvercast));
    return col;
  }
`;

// ---------------------------------------------------------------------------
// 6. Post: restrained film grade (split-tone, vignette, grain)
// ---------------------------------------------------------------------------
const MaritimeGradeShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uDawn: { value: 0 }, uAspect: { value: 1 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uDawn;
    uniform float uAspect;
    varying vec2 vUv;
    float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    void main() {
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      // Cold velvety shadows, untouched highlights
      col += mix(vec3(0.0006, 0.0022, 0.0040), vec3(0.0016, 0.0030, 0.0042), uDawn) * (1.0 - smoothstep(0.0, 0.08, lum));
      vec2 c = (vUv - 0.5) * vec2(uAspect, 1.0);
      float vig = smoothstep(1.25, 0.35, length(c));
      col *= mix(0.80, 1.0, vig);
      col += (hash(vUv * vec2(1931.0, 1187.0) + fract(uTime * 7.13)) - 0.5) * 0.0045;
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

// ---------------------------------------------------------------------------
// 7. Engine state
// ---------------------------------------------------------------------------
const canvas = document.getElementById('harbor-canvas');
let renderer, composer, bloomPass, gradePass, scene, camera, pmrem, envScene, envRT;
let skyMesh, oceanMesh, oceanUniforms;
let moonLight, hemiLight;
let stationRoot, stationBuilding, glbStationModel, beaconRig, lampLight;
let datumGroup, datumUniforms;
let bathymetryGroup, terrainUniforms;
let lastEnvDawn = -1;
let mistUniforms = null;
const mistMeshes = [];
const fadeables = [];
const stationFade = { value: 0 };
const buildingInv = { value: new THREE.Matrix4() };
const lanternOnU = { value: 1 };
// FX layer: sky, water, mist, beams and overlays. The opaque world (station, rock,
// relief) stays on layer 0 and is pre-rendered so the water can see what's beneath it.
const FX_LAYER = 1;
function toFx(obj) {
  if (obj) obj.traverse((o) => o.layers.set(FX_LAYER));
}
let prepassRT = null;
let islandMaskRT = null;
let prepassScale = 0.5;
let piwMesh = null;
let surfboat = null;
let piwRing = null;
const stationFadeColor = { value: new THREE.Color(0x0b1824) };
const rockTime = { value: 0 };
const gltfLoader = new GLTFLoader();

// World layout (one consistent space)
const STATION_POS = new THREE.Vector3(6, 0, -4);
const ISLAND = { rx: 5.3, rz: 6.2 };
const DATUM_POS = new THREE.Vector3(-12, 0.95, 26);
let HARBOR_CENTER = new THREE.Vector3(2.5, 0, -5.5); // recomputed so the DEM's Wood Island sits under the station

// ---------------------------------------------------------------------------
// 8. Sky dome + environment map
// ---------------------------------------------------------------------------
function makeSkyMaterial(full) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: shared,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
        vec4 p = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }
    `,
    fragmentShader: `
      ${SKY_GLSL}
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        gl_FragColor = vec4(${full ? 'skyFull(d)' : 'skyBase(d)'}, 1.0);
      }
    `,
  });
}

function buildSky() {
  skyMesh = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 24), makeSkyMaterial(true));
  skyMesh.renderOrder = -10;
  skyMesh.frustumCulled = false;
  scene.add(skyMesh);

  envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), makeSkyMaterial(false)));
  pmrem = new THREE.PMREMGenerator(renderer);
}

let lastEnvKey = '';
function refreshEnvironment(dawn, l = light) {
  const key = [dawn, l.overcast, l.fog].map((v) => Math.round(v * 16)).join(':');
  if (key === lastEnvKey) return;
  lastEnvKey = key;
  lastEnvDawn = dawn;
  const prev = envRT;
  envRT = pmrem.fromScene(envScene, 0, 0.1, 200);
  scene.environment = envRT.texture;
  if (prev) prev.dispose();
}

// ---------------------------------------------------------------------------
// 9. Ocean — camera-following polar grid, 7-wave Gerstner, GGX glitter, foam
// ---------------------------------------------------------------------------
const OCEAN_RADIUS = 700;
function buildPolarGrid(rings, segments, radius, power) {
  const positions = [];
  const indices = [];
  for (let i = 0; i <= rings; i++) {
    const r = radius * Math.pow(i / rings, power);
    for (let j = 0; j < segments; j++) {
      const a = (j / segments) * Math.PI * 2;
      positions.push(Math.cos(a) * r, 0, Math.sin(a) * r);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * segments + j;
      const b = i * segments + ((j + 1) % segments);
      const c = (i + 1) * segments + j;
      const d = (i + 1) * segments + ((j + 1) % segments);
      indices.push(a, b, c, b, d, c); // CCW seen from above (+Y normal)
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
  return geo;
}

// Low sea-mist sheets: camera-following, drifting, soft against geometry and near camera
function buildMist() {
  mistUniforms = {
    ...shared,
    uMist: { value: 0.1 },
    uLampPos: { value: new THREE.Vector3() },
    uLamp: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: mistUniforms,
    vertexShader: `
      varying vec3 vW;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }
    `,
    fragmentShader: `
      ${SKY_GLSL}
      uniform float uMist;
      uniform vec3 uLampPos;
      uniform float uLamp;
      varying vec3 vW;
      float fbm2(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.07 + 13.1; a *= 0.5; } return s; }
      void main() {
        vec2 q = vW.xz;
        float n = fbm2(q * 0.03 + vec2(uTime * 0.010, uTime * 0.0035));
        float n2 = fbm2(q * 0.09 - vec2(uTime * 0.016, -uTime * 0.006));
        float dens = smoothstep(0.32, 0.80, n * 0.7 + n2 * 0.3);
        float dist = length(cameraPosition - vW);
        float nearFade = smoothstep(3.0, 26.0, dist) * (1.0 - smoothstep(380.0, 600.0, dist));
        float alt = 1.0 - smoothstep(14.0, 34.0, cameraPosition.y);
        float a = dens * uMist * nearFade * alt;
        vec3 hz = normalize(vec3(vW.x - cameraPosition.x, 0.02, vW.z - cameraPosition.z));
        vec3 c = skyBase(hz) * 1.35;
        float dl = length(vW - uLampPos);
        c += vec3(1.0, 0.70, 0.40) * 0.12 * uLamp / (1.0 + dl * dl * 0.012);
        gl_FragColor = vec4(c, clamp(a, 0.0, 0.85));
      }
    `,
  });
  [1.55, 3.4].forEach((y, i) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200, 1, 1).rotateX(-Math.PI / 2), mat);
    m.userData.y = y;
    m.position.y = y;
    m.renderOrder = 3 + i;
    m.frustumCulled = false;
    scene.add(m);
    mistMeshes.push(m);
  });
}

function buildOcean(isMobile) {
  oceanUniforms = {
    ...shared,
    uSwellScale: { value: 1.0 },
    uMicro: { value: 1.0 },
    uContour: { value: 0.0 },
    uLampPos: { value: new THREE.Vector3() },
    uLampStrength: { value: 1.0 },
    uBeamDir: { value: new THREE.Vector3(1, 0, 0) },
    uFlashPos: { value: new THREE.Vector3(WHALEBACK_POS.x, 13.25, WHALEBACK_POS.z) },
    uFlash: { value: 0 },
    uIsland: { value: new THREE.Vector4(STATION_POS.x, STATION_POS.z, ISLAND.rx, ISLAND.rz) },
    uIslandFoam: { value: 1.0 },
    uFogDensity: { value: 0.0065 },
    uGlass: { value: 0.0 },
    uGlassRect: { value: new THREE.Vector4(0, 0, 40, 40) },
    uGridRadius: { value: OCEAN_RADIUS },
    tSceneColor: { value: null },
    tSceneDepth: { value: null },
    uHasScene: { value: 0 },
    uCamNear: { value: 0.3 },
    uCamFar: { value: 2400 },
    uDrawSize: { value: new THREE.Vector2(1, 1) },
    tIslandMask: { value: null },
    uMaskRect: { value: new THREE.Vector4(0, 0, 1, 0) },
  };
  const geo = buildPolarGrid(isMobile ? 220 : 300, isMobile ? 224 : 320, OCEAN_RADIUS, 3.1);

  const mat = new THREE.ShaderMaterial({
    uniforms: oceanUniforms,
    transparent: true,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSwellScale;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      varying float vJac;
      varying float vHeight;
      varying float vViewZ;

      void wave(vec2 p, vec2 dir, float steep, float wl, float speed, float atten,
                inout vec3 disp, inout vec3 T, inout vec3 B, inout float jxx, inout float jzz, inout float jxz) {
        float k = 6.2831853 / wl;
        float c = sqrt(9.8 / k) * speed;
        vec2 d = normalize(dir);
        float f = k * (dot(d, p) - c * uTime);
        float Q = steep * atten * uSwellScale;
        float a = Q / k;
        float s = sin(f);
        float cs = cos(f);
        disp += vec3(d.x * a * cs, a * s, d.y * a * cs);
        T += vec3(-d.x * d.x * Q * s, d.x * Q * cs, -d.x * d.y * Q * s);
        B += vec3(-d.x * d.y * Q * s, d.y * Q * cs, -d.y * d.y * Q * s);
        jxx -= d.x * d.x * Q * s;
        jzz -= d.y * d.y * Q * s;
        jxz -= d.x * d.y * Q * s;
      }

      void main() {
        vec4 wp0 = modelMatrix * vec4(position, 1.0);
        vec2 p = wp0.xz;
        float dist = length(p - cameraPosition.xz);
        vec3 disp = vec3(0.0);
        vec3 T = vec3(1.0, 0.0, 0.0);
        vec3 B = vec3(0.0, 0.0, 1.0);
        float jxx = 1.0, jzz = 1.0, jxz = 0.0;
        // Long swell keeps full amplitude; short chop fades where the grid can't resolve it.
        wave(p, vec2(0.88, 0.47),  0.110, 27.0, 0.60, 1.0, disp, T, B, jxx, jzz, jxz);
        wave(p, vec2(-0.44, 0.90), 0.090, 16.0, 0.70, 1.0, disp, T, B, jxx, jzz, jxz);
        wave(p, vec2(0.32, -0.95), 0.085, 9.6, 0.80, 1.0 - smoothstep(70.0, 180.0, dist), disp, T, B, jxx, jzz, jxz);
        wave(p, vec2(-0.92, -0.39), 0.074, 5.9, 0.92, 1.0 - smoothstep(40.0, 110.0, dist), disp, T, B, jxx, jzz, jxz);
        wave(p, vec2(0.65, -0.76), 0.058, 3.6, 1.08, 1.0 - smoothstep(22.0, 60.0, dist), disp, T, B, jxx, jzz, jxz);
        wave(p, vec2(-0.22, -0.97), 0.042, 2.2, 1.25, 1.0 - smoothstep(12.0, 34.0, dist), disp, T, B, jxx, jzz, jxz);
        wave(p, vec2(0.95, -0.28), 0.032, 1.45, 1.42, 1.0 - smoothstep(7.0, 20.0, dist), disp, T, B, jxx, jzz, jxz);
        vec3 wp = wp0.xyz + disp;
        vWorldPos = wp;
        vHeight = disp.y;
        vViewZ = -(viewMatrix * vec4(wp, 1.0)).z;
        vJac = jxx * jzz - jxz * jxz;
        vNormalW = normalize(cross(B, T));
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      uniform float uMicro;
      uniform float uContour;
      uniform vec3 uLampPos;
      uniform float uLampStrength;
      uniform vec3 uBeamDir;
      uniform vec3 uFlashPos;
      uniform float uFlash;
      uniform vec4 uIsland;
      uniform float uIslandFoam;
      uniform float uFogDensity;
      uniform float uGlass;
      uniform vec4 uGlassRect;
      uniform float uGridRadius;
      uniform sampler2D tSceneColor;
      uniform sampler2D tSceneDepth;
      uniform float uHasScene;
      uniform float uCamNear;
      uniform float uCamFar;
      uniform vec2 uDrawSize;
      uniform sampler2D tIslandMask;
      uniform vec4 uMaskRect;
      varying float vViewZ;
      #include <packing>
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      varying float vJac;
      varying float vHeight;

      vec3 noised(vec2 x) {
        vec2 i = floor(x);
        vec2 f = fract(x);
        vec2 u = f * f * (3.0 - 2.0 * f);
        vec2 du = 6.0 * f * (1.0 - f);
        float a = h21(i), b = h21(i + vec2(1.0, 0.0)), c = h21(i + vec2(0.0, 1.0)), d = h21(i + vec2(1.0, 1.0));
        float k1 = b - a, k2 = c - a, k4 = a - b - c + d;
        return vec3(a + k1 * u.x + k2 * u.y + k4 * u.x * u.y, du * vec2(k1 + k4 * u.y, k2 + k4 * u.x));
      }
      float D_GGX(float NoH, float r) {
        float a2 = r * r * r * r;
        float d = NoH * NoH * (a2 - 1.0) + 1.0;
        return a2 / (3.14159 * d * d);
      }

      void main() {
        vec3 toCam = cameraPosition - vWorldPos;
        float dist = length(toCam);
        vec3 V = toCam / dist;

        // Capillary micro-normals (analytic gradients, rotated octaves, fade with distance)
        float microFade = (1.0 - smoothstep(60.0, 320.0, dist)) * uMicro;
        vec2 q = vWorldPos.xz;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        vec2 g = noised(q * 0.75 + vec2(uTime * 0.32, uTime * 0.11)).yz * 0.75 * 0.55;
        g += (rot * noised(rot * q * 1.9 + vec2(-uTime * 0.27, uTime * 0.36)).yz) * 1.9 * 0.20;
        g += noised(q * 4.6 + vec2(uTime * 0.55, -uTime * 0.31)).yz * 4.6 * 0.055;
        vec3 N = normalize(vNormalW + vec3(-g.x, 0.0, -g.y) * 0.24 * microFade * (0.75 + 0.35 * uSea));

        float NoV = max(dot(N, V), 1e-3);
        float F = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);

        // Key light: moon at night, low sun at dawn
        vec3 L = normalize(mix(uMoonDir, uSunDir + vec3(0.0, 0.05, 0.0), smoothstep(0.35, 1.0, uDawn)));
        vec3 lightCol = mix(vec3(0.42, 0.50, 0.58), vec3(1.25, 0.82, 0.50), smoothstep(0.35, 1.0, uDawn));

        // Reflection of the same sky the dome shows
        vec3 R = reflect(-V, N);
        R.y = abs(R.y);
        vec3 refl = skyBase(normalize(R));

        // Water body: cold, deep absorption with faint subsurface glow through crests
        vec3 deep = mix(vec3(0.0010, 0.0034, 0.0066), vec3(0.0060, 0.0170, 0.0280), uDawn);
        vec3 sssCol = mix(vec3(0.0040, 0.0170, 0.0230), vec3(0.020, 0.060, 0.070), uDawn);
        float crest = clamp(vHeight * 0.75 + 0.35, 0.0, 1.0);
        vec3 Lh = normalize(vec3(L.x, 0.0, L.z));
        float back = pow(max(dot(-V, Lh), 0.0), 3.0);
        vec3 body = deep + sssCol * crest * crest * (0.35 + 0.9 * back);

        // What lies beneath: refracted, absorbed (red dies first in cold water),
        // plus a contact line wherever the sea meets rock, plinth or pilings.
        vec3 under = body;
        float contact = 0.0;
        if (uHasScene > 0.5) {
          vec2 suv = gl_FragCoord.xy / uDrawSize;
          float sd = texture2D(tSceneDepth, suv).x;
          if (sd < 0.99999) {
            float sceneZ = -perspectiveDepthToViewZ(sd, uCamNear, uCamFar);
            float thick = sceneZ - vViewZ;
            if (thick > -0.08) {
              thick = max(thick, 0.0);
              vec2 ruv = suv + N.xz * 0.018 * clamp(thick, 0.0, 1.5);
              vec3 sc = texture2D(tSceneColor, ruv).rgb;
              vec3 T = exp(-thick * vec3(2.2, 1.05, 0.78));
              under = sc * T + body * (1.0 - T);
              float cn = vnoise(vWorldPos.xz * 4.0 + vec2(uTime * 0.35, -uTime * 0.22));
              contact = 1.0 - smoothstep(0.02, 0.14 + 0.2 * cn, thick);
            }
          }
        }
        vec3 col = mix(under, refl, F);

        // GGX glitter path: roughness widens with distance (unresolved slope statistics)
        float rough = mix(0.15, 0.44, smoothstep(6.0, 160.0, dist)) + 0.26 * uDawn;
        vec3 H = normalize(L + V);
        float NoL = max(dot(N, L), 0.0);
        float VoH = max(dot(V, H), 0.0);
        float Fh = 0.02 + 0.98 * pow(1.0 - VoH, 5.0);
        float spec = D_GGX(max(dot(N, H), 0.0), rough) * Fh * NoL / (4.0 * NoV + 0.05);
        float glint = mix(0.4 + 0.6 * uMoonIllum, 1.0, uDawn) * (1.0 - smoothstep(0.25, 0.85, uOvercast)) * (1.0 - 0.95 * uFog);
        vec3 specTerm = min(lightCol * spec * mix(0.55, 0.075, uDawn) * glint, vec3(mix(2.2, 0.9, uDawn)));

        // Station lantern: warm specular streak + the sweeping beam grazing the water
        vec3 toLamp = uLampPos - vWorldPos;
        float dL = length(toLamp);
        vec3 Ll = toLamp / dL;
        vec3 Hl = normalize(Ll + V);
        float lampAtt = 1.0 / (1.0 + dL * dL * 0.006);
        float lampSpec = D_GGX(max(dot(N, Hl), 0.0), max(rough, 0.16)) * (0.02 + 0.98 * pow(1.0 - max(dot(V, Hl), 0.0), 5.0)) / (4.0 * NoV + 0.05);
        col += min(vec3(1.0, 0.70, 0.36) * lampSpec * lampAtt * uLampStrength * 0.32, vec3(1.4));
        // Whaleback Light: each flash throws a cold-white glint path across the swell
        vec3 Lf = normalize(uFlashPos - vWorldPos);
        vec3 Hf = normalize(Lf + V);
        float flashSpec = D_GGX(max(dot(N, Hf), 0.0), rough) * (0.02 + 0.98 * pow(1.0 - max(dot(V, Hf), 0.0), 5.0)) / (4.0 * NoV + 0.05);
        col += min(vec3(0.95, 0.96, 0.92) * flashSpec * uFlash * 0.07, vec3(1.0));

        // Foam: Jacobian folding on crests + wash ringing the granite island
        float fn = vnoise(vWorldPos.xz * 0.9 + vec2(uTime * 0.08, -uTime * 0.05));
        float fn2 = vnoise(vWorldPos.xz * 3.1 - vec2(uTime * 0.12, uTime * 0.07));
        float crestFoam = smoothstep(0.58 + 0.22 * (uSea - 1.0), 0.32 + 0.18 * (uSea - 1.0), vJac + (fn - 0.5) * 0.30) * smoothstep(0.3, 0.75, fn2);
        // Waterline foam from a baked top-down slice of rock/plinth/pilings at sea level:
        // mip levels give a soft proximity field that hugs the true shape from any angle.
        float islandFoam = 0.0;
        if (uMaskRect.w > 0.5) {
          vec2 muv = vec2((vWorldPos.x - uMaskRect.x) / uMaskRect.z, (uMaskRect.y - vWorldPos.z) / uMaskRect.z);
          if (muv.x > 0.0 && muv.x < 1.0 && muv.y > 0.0 && muv.y < 1.0) {
            float near1 = textureLod(tIslandMask, muv, 2.2).r;
            float near2 = textureLod(tIslandMask, muv, 3.2).r;
            vec2 fq = vWorldPos.xz;
            float ln = vnoise(fq * 3.4 + vec2(uTime * 0.25, -uTime * 0.18)) * 0.6 + vnoise(fq * 8.3 - vec2(uTime * 0.4, uTime * 0.31)) * 0.4;
            float fringe = smoothstep(0.04, 0.3, near2) * (1.0 - smoothstep(0.55, 0.95, near1));
            float pulse = 0.5 + 0.5 * sin(near2 * 24.0 - uTime * 1.6 + fn * 5.0);
            float lace = smoothstep(0.6 - 0.18 * pulse, 0.74, ln + near1 * 0.25);
            islandFoam = clamp(fringe * lace, 0.0, 1.0) * uIslandFoam;
          }
        }
        float foam = clamp(crestFoam * (0.2 + 0.25 * max(uSea - 1.0, 0.0)) + islandFoam * 0.5 * (0.75 + 0.45 * uSea) + contact * (0.45 + 0.55 * smoothstep(0.2, 0.7, fn2 + 0.2)) * (0.8 + 0.3 * uSea), 0.0, 1.0) * (1.0 - smoothstep(50.0, 160.0, dist));
        // Foam is a diffuse, near-white surface: lit by moon/sun, sky dome, and the lantern nearby
        float fNoL = max(dot(vNormalW, L), 0.0);
        vec3 foamCol = lightCol * 0.32 * (0.35 + 0.65 * fNoL) * mix(1.0, 0.35, uOvercast) + skyBase(vec3(0.0, 1.0, 0.0)) * 3.0
                     + vec3(1.0, 0.74, 0.46) * 0.16 * lampAtt * uLampStrength;
        col = mix(col, foamCol, foam * 0.82);

        // Hydrographic contour filaments: faint, thin, only where they stay crisp
        float cc = vHeight * 5.0 + 0.5;
        float lw = fwidth(cc);
        float line = (1.0 - smoothstep(0.0, 1.0, abs(fract(cc) - 0.5) / max(lw, 1e-4))) * (1.0 - smoothstep(0.18, 0.45, lw));
        col += vec3(0.040, 0.085, 0.110) * line * uContour * (1.0 - smoothstep(10.0, 70.0, dist));

        // Aerial perspective into the exact horizon colour of the dome
        vec3 hz = normalize(vec3(-V.x, 0.0, -V.z));
        vec3 fogCol = skyBase(normalize(vec3(hz.x, 0.002, hz.z)));
        float fog = 1.0 - exp(-dist * uFogDensity);
        fog = max(fog, 1.0 - smoothstep(0.004, 0.075, V.y));   // grazing rays melt into horizon haze
        fog = max(fog, smoothstep(uGridRadius * 0.45, uGridRadius * 0.92, length(vWorldPos.xz - cameraPosition.xz)));
        col = mix(col, fogCol, fog) + specTerm * (1.0 - fog * 0.55);

        // Band 3: sea turns to glass over the real NOAA relief
        vec2 gq = abs(vWorldPos.xz - uGlassRect.xy) / uGlassRect.zw;
        float inside = 1.0 - smoothstep(0.80, 1.0, max(gq.x, gq.y));
        float alpha = mix(1.0, 0.14 + 0.55 * F, uGlass * inside);

        gl_FragColor = vec4(col, alpha);

      }
    `,
  });

  oceanMesh = new THREE.Mesh(geo, mat);
  oceanMesh.frustumCulled = false;
  oceanMesh.renderOrder = 1;
  scene.add(oceanMesh);
}

// ---------------------------------------------------------------------------
// 10. Procedural PBR 1908 Wood Island Station
// ---------------------------------------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash3(x, y, z) {
  const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return h - Math.floor(h);
}
function vnoise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a, b, t) => a + (b - a) * t;
  const c = (dx, dy, dz) => hash3(xi + dx, yi + dy, zi + dz);
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v),
    l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v),
    w
  );
}
function fbm3(x, y, z, oct = 4) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    s += a * vnoise3(x * f, y * f, z * f);
    f *= 2.03;
    a *= 0.5;
  }
  return s;
}

// Canvas-authored PBR maps (shingle coursing, planking) — no external assets needed
function makeCanvasTextures({ size = 512, kind = 'wall', seed = 7 }) {
  const rand = mulberry32(seed);
  const map = document.createElement('canvas');
  const bump = document.createElement('canvas');
  map.width = map.height = bump.width = bump.height = size;
  const m = map.getContext('2d');
  const b = bump.getContext('2d');
  b.fillStyle = '#000';
  b.fillRect(0, 0, size, size);

  if (kind === 'plank') {
    m.fillStyle = '#4a4239';
    m.fillRect(0, 0, size, size);
    const plank = size / 8;
    for (let i = 0; i < 8; i++) {
      const tone = 52 + rand() * 26;
      m.fillStyle = `rgb(${tone + 8}, ${tone}, ${tone - 8})`;
      m.fillRect(0, i * plank + 1, size, plank - 2);
      const g = b.createLinearGradient(0, i * plank, 0, (i + 1) * plank);
      g.addColorStop(0, '#555');
      g.addColorStop(0.5, '#bbb');
      g.addColorStop(1, '#555');
      b.fillStyle = g;
      b.fillRect(0, i * plank + 1, size, plank - 2);
      for (let k = 0; k < 40; k++) {
        m.fillStyle = `rgba(20, 16, 12, ${0.05 + rand() * 0.08})`;
        m.fillRect(rand() * size, i * plank + rand() * plank, 20 + rand() * 90, 1);
      }
    }
  } else {
    const roof = kind === 'roof';
    const course = roof ? size / 14 : size / 18;
    m.fillStyle = roof ? '#1d2125' : '#3c3631';
    m.fillRect(0, 0, size, size);
    for (let row = 0; row < size / course; row++) {
      let x = -rand() * 30;
      const y = row * course;
      while (x < size) {
        const w = roof ? 18 + rand() * 30 : 12 + rand() * 30;
        const base = roof ? 40 + rand() * 18 : 92 + rand() * 46;
        const warm = roof ? 0 : rand() * 14;
        const r = base + warm, gg = base + warm * 0.45, bb = base - warm * 0.4 + (roof ? 4 : 0);
        const grad = m.createLinearGradient(0, y, 0, y + course);
        grad.addColorStop(0, `rgb(${r * 0.78 | 0}, ${gg * 0.78 | 0}, ${bb * 0.78 | 0})`);
        grad.addColorStop(0.85, `rgb(${r | 0}, ${gg | 0}, ${bb | 0})`);
        grad.addColorStop(1, `rgb(${r * 0.55 | 0}, ${gg * 0.55 | 0}, ${bb * 0.55 | 0})`);
        m.fillStyle = grad;
        m.fillRect(x + 1, y + 1, w - 1.5, course - 1);
        const bg = b.createLinearGradient(0, y, 0, y + course);
        bg.addColorStop(0, '#3a3a3a');
        bg.addColorStop(0.9, '#e0e0e0');
        bg.addColorStop(1, '#202020');
        b.fillStyle = bg;
        b.fillRect(x + 1, y + 1, w - 1.5, course - 1);
        // weathering streaks
        if (rand() > 0.6) {
          m.fillStyle = `rgba(18, 18, 18, ${0.06 + rand() * 0.1})`;
          m.fillRect(x + 2 + rand() * (w - 4), y + 2, 1, course - 4);
        }
        x += w;
      }
    }
  }
  const mapTex = new THREE.CanvasTexture(map);
  mapTex.colorSpace = THREE.SRGBColorSpace;
  mapTex.wrapS = mapTex.wrapT = THREE.RepeatWrapping;
  mapTex.anisotropy = 8;
  const bumpTex = new THREE.CanvasTexture(bump);
  bumpTex.wrapS = bumpTex.wrapT = THREE.RepeatWrapping;
  bumpTex.anisotropy = 8;
  return { map: mapTex, bump: bumpTex };
}

// World-scaled planar UVs so coursing stays horizontal and square on every face
function worldUV(geo, scale, slopeAxis = false) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i));
    let u, v;
    if (ny >= nx && ny >= nz) {
      u = slopeAxis ? z : x;
      v = slopeAxis ? x : z;
    } else if (nx >= nz) {
      u = z;
      v = y;
    } else {
      u = x;
      v = y;
    }
    uv.setXY(i, u * scale, v * scale);
  }
  uv.needsUpdate = true;
  return geo;
}

// Every station material dissolves into sea haze through the same uniform (no sorting pops)
function injectStationFade(mat, { rock = false, ao = true } = {}) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uStationFade = stationFade;
    shader.uniforms.uStationFadeColor = stationFadeColor;
    shader.uniforms.uRockTime = rockTime;
    shader.uniforms.uBuildingInv = buildingInv;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRockWorld;\nvarying vec3 vBLocal;\nuniform mat4 uBuildingInv;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvRockWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvBLocal = (uBuildingInv * vec4(vRockWorld, 1.0)).xyz;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uStationFade;
        uniform vec3 uStationFadeColor;
        uniform float uRockTime;
        varying vec3 vRockWorld;
        varying vec3 vBLocal;
        float lslH3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
        float lslN3(vec3 x) {
          vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(lslH3(i), lslH3(i + vec3(1,0,0)), f.x), mix(lslH3(i + vec3(0,1,0)), lslH3(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(lslH3(i + vec3(0,0,1)), lslH3(i + vec3(1,0,1)), f.x), mix(lslH3(i + vec3(0,1,1)), lslH3(i + vec3(1,1,1)), f.x), f.y), f.z);
        }
        float lslRock(vec3 p) { float r = 1.0 - abs(lslN3(p * 0.9) * 2.0 - 1.0); return r * r * 0.6 + lslN3(p * 2.7) * 0.3 + lslN3(p * 7.9) * 0.1; }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        ${
          rock
            ? `float wetLine = 0.55 + 0.25 * sin(uRockTime * 0.9 + vRockWorld.x * 0.7) ;
               float wet = 1.0 - smoothstep(wetLine - 0.2, wetLine + 0.5, vRockWorld.y);
               diffuseColor.rgb *= mix(1.0, 0.42, wet);
               roughnessFactor = mix(roughnessFactor, 0.22, wet);
               float swash = smoothstep(-0.45, -0.05, vRockWorld.y) * (1.0 - smoothstep(0.0, 0.42, vRockWorld.y - 0.18 * sin(uRockTime * 1.4 + vRockWorld.z * 1.3)));
               float speck = lslN3(vRockWorld * 6.0 + vec3(0.0, uRockTime * 0.6, 0.0));
               diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.47, 0.50), swash * smoothstep(0.45, 0.8, speck) * 0.7);
               // granite: feldspar/quartz speckle and darker fracture seams
               float grain = lslN3(vRockWorld * 23.0);
               float seam = smoothstep(0.82, 0.97, lslRock(vRockWorld * 1.3));
               diffuseColor.rgb *= (0.82 + 0.32 * grain) * (1.0 - 0.45 * seam);
               // contact occlusion where granite meets the plinth
               float nearWall = 1.0 - smoothstep(0.0, 1.1, max(abs(vBLocal.x) - 4.35, abs(vBLocal.z) - 3.15));
               diffuseColor.rgb *= 1.0 - 0.45 * nearWall * (1.0 - smoothstep(-0.4, 0.6, vBLocal.y));`
            : ao
            ? `// Building-space occlusion + salt weathering (analytic, no extra pass)
               float hb = vBLocal.y;
               float inFoot = 1.0 - smoothstep(0.0, 0.35, max(abs(vBLocal.x) - 4.1, abs(vBLocal.z) - 2.9));
               float baseAO = mix(0.5, 1.0, smoothstep(-0.3, 1.0, hb));
               float eave = smoothstep(2.35, 2.95, hb) * (1.0 - smoothstep(2.98, 3.1, hb)) * inFoot;
               float streak = fract(sin(floor((vBLocal.x + vBLocal.z) * 12.0) * 91.7) * 4373.1);
               float grime = (1.0 - smoothstep(0.0, 0.7 + streak * 0.9, hb)) * 0.3
                           + smoothstep(0.82, 1.0, streak) * 0.22 * (1.0 - smoothstep(0.4, 3.2, hb));
               diffuseColor.rgb *= baseAO * (1.0 - 0.34 * eave);
               diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.66, 0.71, 0.62), clamp(grime, 0.0, 1.0));
               roughnessFactor = clamp(roughnessFactor + (streak - 0.5) * 0.14 + grime * 0.08, 0.04, 1.0);`
            : ''
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        ${
          rock
            ? `{ // fractured granite detail normal (world-space noise gradient → view space)
                 vec3 rp = vRockWorld * 1.6;
                 float e = 0.08;
                 float n0 = lslRock(rp);
                 vec3 gW = vec3(lslRock(rp + vec3(e,0,0)) - n0, lslRock(rp + vec3(0,e,0)) - n0, lslRock(rp + vec3(0,0,e)) - n0) / e;
                 vec3 gV = mat3(viewMatrix) * gW;
                 normal = normalize(normal - (gV - dot(gV, normal) * normal) * 0.55);
               }`
            : ''
        }`
      )
      .replace(
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uStationFadeColor, smoothstep(0.0, 0.8, uStationFade));
        if (uStationFade > 0.0) {
          float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          if (n < smoothstep(0.55, 1.0, uStationFade)) discard;
        }`
      );
  };
  mat.customProgramCacheKey = () => (rock ? 'lsl-rock' : ao ? 'lsl-station-ao' : 'lsl-station');
  return mat;
}

// Interior mapping: each lit window is a ray-traced room (plaster, wainscot, chart frame,
// floorboards, a hanging lamp, a backlit curtain) — depth without geometry.
function interiorMat(w, h, seed, level) {
  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    { uSize: { value: new THREE.Vector2(w, h) }, uSeed: { value: seed }, uLevel: { value: level } },
  ]);
  uniforms.uStationFade = stationFade;
  uniforms.uStationFadeColor = stationFadeColor;
  return new THREE.ShaderMaterial({
    fog: true,
    uniforms,
    vertexShader: `
      varying vec3 vP;
      varying vec3 vCamO;
      #include <fog_pars_vertex>
      void main() {
        vP = position;
        vCamO = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: `
      uniform vec2 uSize;
      uniform float uSeed;
      uniform float uLevel;
      uniform float uStationFade;
      uniform vec3 uStationFadeColor;
      varying vec3 vP;
      varying vec3 vCamO;
      #include <fog_pars_fragment>
      void main() {
        vec3 rd = normalize(vP - vCamO);
        vec3 R = vec3(uSize.x * 1.5, uSize.y * 0.95, 1.4);
        float tz = (-R.z - vP.z) / min(rd.z, -1e-3);
        float tx = ((rd.x > 0.0 ? R.x : -R.x) - vP.x) / (abs(rd.x) < 1e-4 ? 1e-4 : rd.x);
        float ty = ((rd.y > 0.0 ? R.y : -R.y) - vP.y) / (abs(rd.y) < 1e-4 ? 1e-4 : rd.y);
        float t = min(tz, min(tx, ty));
        vec3 hp = vP + rd * t;
        vec3 plaster = vec3(0.92, 0.66, 0.40);
        vec3 c;
        if (t == tz) {
          c = plaster * (0.6 + 0.4 * smoothstep(-R.y, R.y * 0.7, hp.y));
          c = mix(c, vec3(0.42, 0.25, 0.14), step(hp.y, -R.y * 0.38) * 0.85);
          vec2 fr = abs(hp.xy - vec2(R.x * (uSeed - 0.5) * 0.9, R.y * 0.18)) - vec2(R.x * 0.26, R.y * 0.2);
          c = mix(c, vec3(0.26, 0.30, 0.28), step(max(fr.x, fr.y), 0.0) * 0.7);
        } else if (t == ty) {
          c = hp.y < 0.0 ? vec3(0.24, 0.14, 0.075) * (0.8 + 0.2 * step(0.5, fract(hp.x * 7.0))) : plaster * 0.5;
        } else {
          c = plaster * 0.7;
        }
        vec3 lampP = vec3(R.x * (uSeed - 0.5) * 1.2, R.y * 0.6, -R.z * 0.5);
        vec3 dl = hp - lampP;
        float lamp = 1.0 / (1.0 + dot(dl, dl) * 2.6);
        c *= (0.3 + 1.0 * lamp) * mix(1.0, 0.72, clamp(-hp.z / R.z, 0.0, 1.0));
        float side = uSeed > 0.5 ? vP.x : -vP.x;
        float curtain = smoothstep(uSize.x * 0.16, uSize.x * 0.24, side);
        vec3 fabric = vec3(0.86, 0.60, 0.36) * (0.5 + 0.22 * sin(vP.x * 95.0 + uSeed * 9.0));
        c = mix(c, fabric, curtain * 0.85);
        c *= uLevel;
        c = mix(c, vec3(0.02, 0.032, 0.045), pow(1.0 - abs(rd.z), 3.0) * 0.5);
        gl_FragColor = vec4(c, 1.0);
        #include <fog_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uStationFadeColor, smoothstep(0.0, 0.8, uStationFade));
        if (uStationFade > 0.0) {
          float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          if (n < smoothstep(0.55, 1.0, uStationFade)) discard;
        }
      }
    `,
  });
}

function stdMat(params, opts) {
  return injectStationFade(new THREE.MeshStandardMaterial(params), opts);
}

function addMesh(parent, geo, mat, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, cast = true, receive = true } = {}) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  parent.add(mesh);
  return mesh;
}

// --- Reference-modelled site: Wood Island Life Saving Station (WILSSA photographs, 2024 restoration) ---
// Proportions are estimated from photographs, not survey drawings. Building-local axes:
// +z = boat-room front (faces the footbridge and marine railway), −x = gable end with the
// exterior brick chimney, lookout tower at the rear-left corner.
const SITE = {
  FW: 8.2, FD: 5.8, EH: 3.1, RH: 3.0, // building footprint, eave height, roof rise
  GROUND: 1.2, // yard level above mean sea level
  ROT: 0.35,
  poly: [[-9.0, -5.6], [5.8, -6.2], [8.6, -3.6], [8.8, 3.6], [6.8, 6.4], [0.1, 6.4], [-3.5, 6.4], [-8.2, 5.8], [-9.6, 1.5]],
  gapEdge: 5, // F→G: the seawall opening for the railway and footbridge
};
const WHALEBACK_POS = new THREE.Vector3(133, 0, -178); // art-directed bearing: open water right of the station
let whaleback = null;

function makeSiteTextures() {
  const rnd = mulberry32(42);
  const mk = (w, h, draw, srgb = true) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  };
  // Painted white cedar shingles (+ bump) and red architectural roof shingles (+ bump)
  const shingles = (palette, rows, minW, maxW) => {
    const draw = (bump) => (g, w, h) => {
      g.fillStyle = bump ? '#000' : palette.gap;
      g.fillRect(0, 0, w, h);
      const r = mulberry32(palette.seed);
      const ch = h / rows;
      for (let row = 0; row < rows; row++) {
        let x = -r() * maxW;
        const y = row * ch;
        while (x < w) {
          const sw = minW + r() * (maxW - minW);
          const v = palette.base + (r() - 0.5) * palette.jitter;
          const grad = g.createLinearGradient(0, y, 0, y + ch);
          if (bump) {
            grad.addColorStop(0, '#404040');
            grad.addColorStop(0.88, '#e8e8e8');
            grad.addColorStop(1, '#111');
          } else {
            const [cr, cg, cb] = palette.rgb.map((k) => Math.min(255, Math.round(v * k)));
            grad.addColorStop(0, `rgb(${cr * 0.86 | 0},${cg * 0.86 | 0},${cb * 0.86 | 0})`);
            grad.addColorStop(0.85, `rgb(${cr},${cg},${cb})`);
            grad.addColorStop(1, `rgb(${cr * 0.6 | 0},${cg * 0.6 | 0},${cb * 0.6 | 0})`);
          }
          g.fillStyle = grad;
          g.fillRect(x + 1, y + 1, sw - 1.5, ch - 1);
          x += sw;
        }
      }
    };
    return { map: mk(512, 512, draw(false)), bump: mk(512, 512, draw(true), false) };
  };
  const white = shingles({ seed: 3, gap: '#8c8f90', base: 236, jitter: 18, rgb: [1, 1, 0.985] }, 24, 14, 34);
  const red = shingles({ seed: 9, gap: '#2a0c08', base: 150, jitter: 34, rgb: [1, 0.3, 0.24] }, 16, 26, 46);
  // Cut granite seawall: ashlar courses
  const ashlar = mk(512, 256, (g, w, h) => {
    g.fillStyle = '#6f6c66';
    g.fillRect(0, 0, w, h);
    const rows = 4;
    for (let row = 0; row < rows; row++) {
      let x = -rnd() * 120;
      const y = (row * h) / rows;
      while (x < w) {
        const bw = 80 + rnd() * 90;
        const v = 168 + (rnd() - 0.5) * 34;
        g.fillStyle = `rgb(${v | 0},${(v * 0.985) | 0},${(v * 0.95) | 0})`;
        g.fillRect(x + 2, y + 2, bw - 4, h / rows - 4);
        for (let k = 0; k < 60; k++) {
          g.fillStyle = `rgba(${rnd() > 0.5 ? '40,40,40' : '230,230,225'},${0.06 + rnd() * 0.08})`;
          g.fillRect(x + rnd() * bw, y + rnd() * (h / rows), 2, 2);
        }
        x += bw;
      }
    }
  });
  // Whaleback: dovetailed granite courses
  const courses = mk(256, 256, (g, w, h) => {
    for (let row = 0; row < 16; row++) {
      const v = 92 + (rnd() - 0.5) * 22;
      g.fillStyle = `rgb(${v | 0},${v | 0},${(v * 1.03) | 0})`;
      g.fillRect(0, (row * h) / 16, w, h / 16 - 1.5);
    }
  });
  // "U.S. LIFE SAVING STATION" signboard
  const sign = mk(1024, 128, (g, w, h) => {
    g.fillStyle = '#f1f0ea';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#1b1b1b';
    g.lineWidth = 6;
    g.strokeRect(8, 8, w - 16, h - 16);
    g.fillStyle = '#141414';
    g.font = '700 70px Georgia, "Times New Roman", serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('U.S. LIFE SAVING STATION', w / 2, h / 2 + 4);
  });
  sign.wrapS = sign.wrapT = THREE.ClampToEdgeWrapping;
  // Small US flag (stripes + canton), seen at a distance
  const flag = mk(96, 50, (g, w, h) => {
    for (let i = 0; i < 13; i++) {
      g.fillStyle = i % 2 ? '#f2f2f2' : '#b22234';
      g.fillRect(0, (i * h) / 13, w, h / 13 + 1);
    }
    g.fillStyle = '#3c3b6e';
    g.fillRect(0, 0, w * 0.4, (h * 7) / 13);
  });
  flag.wrapS = flag.wrapT = THREE.ClampToEdgeWrapping;
  return { white, red, ashlar, courses, sign, flag };
}

function buildStationBuilding(tex) {
  const { FW, FD, EH, RH } = SITE;
  const g = new THREE.Group();
  const plank = makeCanvasTextures({ kind: 'plank', seed: 5 });
  const doorTex = plank.map.clone();
  doorTex.rotation = Math.PI / 2;
  doorTex.center.set(0.5, 0.5);
  doorTex.needsUpdate = true;

  const wallMat = stdMat({ map: tex.white.map, bumpMap: tex.white.bump, bumpScale: 1.6, roughness: 0.78, color: 0xffffff, envMapIntensity: 0.9 });
  const roofMat = stdMat({ map: tex.red.map, bumpMap: tex.red.bump, bumpScale: 2.0, roughness: 0.8, color: 0xffffff, envMapIntensity: 0.7 });
  const trimMat = stdMat({ color: 0xf4f5f2, roughness: 0.5, envMapIntensity: 0.9 });
  const greenMat = stdMat({ bumpMap: doorTex, bumpScale: 1.2, color: 0x3d7256, roughness: 0.5, envMapIntensity: 0.8 });
  const brickMat = stdMat({ color: 0x8a3f2e, roughness: 0.92, envMapIntensity: 0.5 });
  const stoneMat = stdMat({ color: 0x9c9a93, roughness: 0.85 });
  const glassDark = stdMat({ color: 0x060b10, roughness: 0.05, envMapIntensity: 1.8 });
  const signMat = stdMat({ map: tex.sign, roughness: 0.6, color: 0xffffff }, { ao: false });

  // Foundation + shingled walls
  addMesh(g, new THREE.BoxGeometry(FW + 0.2, 0.5, FD + 0.2), stoneMat, { y: -0.12 });
  addMesh(g, worldUV(new THREE.BoxGeometry(FW, EH, FD), 0.75), wallMat, { y: EH / 2 });

  // Gable ends (ridge runs along x)
  const gable = new THREE.Shape();
  gable.moveTo(-FD / 2, 0);
  gable.lineTo(FD / 2, 0);
  gable.lineTo(0, RH);
  gable.closePath();
  const gableGeo = worldUV(new THREE.ExtrudeGeometry(gable, { depth: 0.08, bevelEnabled: false }), 0.75);
  addMesh(g, gableGeo, wallMat, { x: -FW / 2, y: EH, ry: Math.PI / 2 });
  addMesh(g, gableGeo, wallMat, { x: FW / 2 - 0.08, y: EH, ry: Math.PI / 2 });

  // Roof slopes with real eave/rake overhang, ridge cap
  const ov = 0.38;
  const pitch = Math.atan2(RH, FD / 2);
  const slopeLen = (FD / 2 + ov) / Math.cos(pitch);
  const ridgeY = EH + RH + 0.09;
  const slab = worldUV(new THREE.BoxGeometry(FW + ov * 2, 0.16, slopeLen), 0.62);
  const cz = (slopeLen / 2) * Math.cos(pitch);
  const cy = ridgeY - (slopeLen / 2) * Math.sin(pitch);
  addMesh(g, slab, roofMat, { z: cz, y: cy, rx: pitch });
  addMesh(g, slab, roofMat, { z: -cz, y: cy, rx: -pitch });
  addMesh(g, new THREE.BoxGeometry(FW + ov * 2 + 0.02, 0.12, 0.26), roofMat, { y: ridgeY + 0.07 });
  const roofY = (z) => EH + RH - (Math.abs(z) / (FD / 2)) * RH; // roof surface height at depth z

  // Trim: corner boards, water table, eave frieze, rake boards
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) =>
    addMesh(g, new THREE.BoxGeometry(0.17, EH, 0.17), trimMat, { x: (sx * FW) / 2, y: EH / 2, z: (sz * FD) / 2 })
  );
  addMesh(g, new THREE.BoxGeometry(FW + 0.08, 0.18, FD + 0.08), trimMat, { y: 0.12 });
  addMesh(g, new THREE.BoxGeometry(FW + 0.1, 0.26, FD + 0.1), trimMat, { y: EH - 0.1 });
  const rakeLen = Math.hypot(FD / 2 + ov, RH + ov * Math.tan(pitch));
  [-1, 1].forEach((sx) =>
    [-1, 1].forEach((sz) =>
      addMesh(g, new THREE.BoxGeometry(0.1, 0.2, rakeLen), trimMat, {
        x: sx * (FW / 2 + ov - 0.02), y: EH + RH / 2 - 0.05, z: (sz * FD) / 4, rx: sz * pitch,
      })
    )
  );

  // Six-over-six double-hung windows; lit ones open onto interior-mapped rooms
  function windowAt(parent, x, y, z, ry, lit, w = 0.72, h = 1.12, seed = 0.3) {
    const wg = new THREE.Group();
    wg.position.set(x, y, z);
    wg.rotation.y = ry;
    addMesh(wg, new THREE.BoxGeometry(w + 0.22, h + 0.24, 0.06), trimMat, { z: 0.02 });
    addMesh(wg, new THREE.PlaneGeometry(w, h), lit ? interiorMat(w, h, seed, lit) : glassDark, { z: 0.056, cast: false });
    [-w / 6, w / 6].forEach((mx) => addMesh(wg, new THREE.BoxGeometry(0.03, h, 0.03), trimMat, { x: mx, z: 0.07, cast: false }));
    [0, -h / 4, h / 4].forEach((my) => addMesh(wg, new THREE.BoxGeometry(w, my === 0 ? 0.05 : 0.025, 0.03), trimMat, { y: my, z: 0.07, cast: false }));
    addMesh(wg, new THREE.BoxGeometry(w + 0.36, 0.08, 0.16), trimMat, { y: -h / 2 - 0.14, z: 0.06 });
    addMesh(wg, new THREE.BoxGeometry(w + 0.34, 0.1, 0.1), trimMat, { y: h / 2 + 0.16, z: 0.05 });
    parent.add(wg);
  }
  const fz = FD / 2 + 0.005;
  const sx = FW / 2 + 0.005;

  // Front: two green boat-room doors, signboard, small window, entry porch
  [-2.65, -0.95].forEach((x) => {
    addMesh(g, new THREE.BoxGeometry(1.52, 2.42, 0.08), greenMat, { x, y: 1.29, z: fz + 0.02 });
    addMesh(g, new THREE.BoxGeometry(0.04, 2.3, 0.04), trimMat, { x, y: 1.29, z: fz + 0.07, cast: false });
  });
  addMesh(g, new THREE.BoxGeometry(3.6, 0.14, 0.12), trimMat, { x: -1.8, y: 2.55, z: fz + 0.05 });
  [-3.47, -1.8, -0.13].forEach((x) => addMesh(g, new THREE.BoxGeometry(0.14, 2.5, 0.12), trimMat, { x, y: 1.3, z: fz + 0.05 }));
  addMesh(g, new THREE.BoxGeometry(2.72, 0.32, 0.05), trimMat, { x: -1.8, y: 2.73, z: fz + 0.12 });
  addMesh(g, new THREE.PlaneGeometry(2.6, 0.26), signMat, { x: -1.8, y: 2.73, z: fz + 0.15, cast: false });
  windowAt(g, 0.55, 1.75, fz, 0, 0, 0.55, 0.8);
  // Lean-to entry porch at the right end
  const porch = new THREE.Group();
  porch.position.set(2.65, 0, fz);
  addMesh(porch, new THREE.BoxGeometry(0.85, 2.0, 0.07), greenMat, { x: 0.2, y: 1.05, z: 0.03 });
  addMesh(porch, new THREE.BoxGeometry(1.05, 2.15, 0.05), trimMat, { x: 0.2, y: 1.1, z: 0.01 });
  windowAt(porch, -0.85, 1.75, 0, 0, 0, 0.5, 0.95);
  addMesh(porch, new THREE.BoxGeometry(2.7, 0.1, 1.6), roofMat, { x: 0, y: 2.62, z: 0.75, rx: 0.28 });
  addMesh(porch, new THREE.BoxGeometry(2.6, 0.12, 1.45), trimMat, { x: 0, y: 0.32, z: 0.72 });
  [-1.2, 1.2].forEach((px) => addMesh(porch, new THREE.BoxGeometry(0.12, 2.25, 0.12), trimMat, { x: px, y: 1.4, z: 1.38 }));
  addMesh(porch, new THREE.BoxGeometry(2.45, 0.06, 0.06), trimMat, { y: 1.15, z: 1.38, cast: false });
  for (let i = 0; i < 11; i++) addMesh(porch, new THREE.BoxGeometry(0.03, 0.75, 0.03), trimMat, { x: -1.1 + i * 0.22, y: 0.77, z: 1.38, cast: false });
  g.add(porch);

  // Front roof: wide shed dormer (left) and two gabled dormers
  function gabledDormer(x, zf, w, lit) {
    const yb = roofY(zf);
    const yt = yb + 1.0;
    const zb = ((EH + RH - yt) / RH) * (FD / 2);
    const d = new THREE.Group();
    addMesh(d, worldUV(new THREE.BoxGeometry(w, yt - yb + 0.6, 0.1), 0.75), wallMat, { x, y: (yb + yt) / 2 - 0.3, z: zf });
    [-1, 1].forEach((s) => addMesh(d, worldUV(new THREE.BoxGeometry(0.1, yt - yb + 0.4, zf - zb), 0.75), wallMat, { x: x + (s * w) / 2, y: (yb + yt) / 2 - 0.2, z: (zf + zb) / 2 }));
    const tri = new THREE.Shape();
    tri.moveTo(-w / 2 - 0.05, 0);
    tri.lineTo(w / 2 + 0.05, 0);
    tri.lineTo(0, w * 0.55);
    tri.closePath();
    addMesh(d, worldUV(new THREE.ExtrudeGeometry(tri, { depth: 0.1, bevelEnabled: false }), 0.75), wallMat, { x, y: yt, z: zf - 0.05 });
    const dp = Math.atan2(w * 0.55, w / 2);
    const dl = (w / 2 + 0.16) / Math.cos(dp);
    [-1, 1].forEach((s) =>
      addMesh(d, new THREE.BoxGeometry(dl, 0.09, zf - zb + 0.25), roofMat, {
        x: x + (s * (w / 2 + 0.16)) / 2, y: yt + (w * 0.55) / 2 + 0.02, z: (zf + zb) / 2 + 0.12, rz: -s * dp,
      })
    );
    windowAt(d, x, (yb + yt) / 2 + 0.08, zf + 0.055, 0, lit, w * 0.56, 0.62, x * 0.17 + 0.5);
    g.add(d);
  }
  gabledDormer(0.75, 1.75, 1.05, 0);
  gabledDormer(2.45, 1.75, 1.05, 0.8);
  {
    const zf = 1.95, w = 2.7, x = -1.85;
    const yb = roofY(zf), yt = yb + 0.95;
    const zb = ((EH + RH - yt - 0.25) / RH) * (FD / 2);
    addMesh(g, worldUV(new THREE.BoxGeometry(w, yt - yb + 0.5, 0.1), 0.75), wallMat, { x, y: (yb + yt) / 2 - 0.25, z: zf });
    [-1, 1].forEach((s) => addMesh(g, worldUV(new THREE.BoxGeometry(0.1, yt - yb + 0.3, zf - zb), 0.75), wallMat, { x: x + (s * w) / 2, y: (yb + yt) / 2 - 0.1, z: (zf + zb) / 2 }));
    const sl = Math.hypot(zf - zb + 0.3, 0.25);
    addMesh(g, new THREE.BoxGeometry(w + 0.3, 0.1, sl), roofMat, { x, y: yt + 0.12, z: (zf + zb) / 2 + 0.12, rx: Math.atan2(0.25, zf - zb) });
    [-0.75, 0.75].forEach((wx, i) => windowAt(g, x + wx, (yb + yt) / 2 + 0.05, zf + 0.055, 0, i === 0 ? 0.55 : 0, 0.62, 0.55, 0.2 + i * 0.4));
  }

  // Left gable: exterior brick chimney, flanking windows (two lit), attic windows
  addMesh(g, new THREE.BoxGeometry(0.55, ridgeY + 1.15, 0.78), brickMat, { x: -FW / 2 - 0.28, y: (ridgeY + 1.15) / 2 - 0.2, z: 0 });
  addMesh(g, new THREE.BoxGeometry(0.66, 0.12, 0.9), brickMat, { x: -FW / 2 - 0.28, y: ridgeY + 0.9, z: 0 });
  [-1.55, 1.55].forEach((z, i) => windowAt(g, -sx, 1.75, z, -Math.PI / 2, i === 0 ? 1.35 : 1.1, 0.72, 1.12, 0.3 + i * 0.4));
  [-0.95, 0.95].forEach((z, i) => windowAt(g, -sx, EH + 1.0, z, -Math.PI / 2, i ? 0.7 : 0, 0.56, 0.9, 0.7));
  // Right gable
  [-1.4, 1.4].forEach((z) => windowAt(g, sx, 1.75, z, Math.PI / 2, 0));
  windowAt(g, sx, EH + 1.05, 0, Math.PI / 2, 0, 0.56, 0.9);
  // Rear wall windows
  [-0.4, 1.4, 3.1].forEach((x, i) => windowAt(g, x, 1.75, -fz, Math.PI, i === 1 ? 0.9 : 0));
  // Ridge chimney
  addMesh(g, new THREE.BoxGeometry(0.55, 1.6, 0.55), brickMat, { x: 1.3, y: ridgeY + 0.35, z: -0.45 });
  addMesh(g, new THREE.BoxGeometry(0.66, 0.1, 0.66), brickMat, { x: 1.3, y: ridgeY + 1.17, z: -0.45 });

  // Lookout tower at the rear-left corner: full height, watch room, pyramidal roof
  const TW = 1.9, tx = -2.55, tz = -FD / 2 - 0.3, TH = 7.9;
  addMesh(g, worldUV(new THREE.BoxGeometry(TW, TH, TW), 0.75), wallMat, { x: tx, y: TH / 2, z: tz });
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) =>
    addMesh(g, new THREE.BoxGeometry(0.14, TH, 0.14), trimMat, { x: tx + (a * TW) / 2, y: TH / 2, z: tz + (b * TW) / 2 })
  );
  addMesh(g, new THREE.BoxGeometry(TW + 0.14, 0.22, TW + 0.14), trimMat, { y: TH - 0.1, x: tx, z: tz });
  addMesh(g, new THREE.BoxGeometry(TW + 0.1, 0.12, TW + 0.1), trimMat, { y: TH - 1.45, x: tx, z: tz });
  const faces = [
    { ry: 0, ox: 0, oz: TW / 2 + 0.005 },
    { ry: Math.PI, ox: 0, oz: -TW / 2 - 0.005 },
    { ry: -Math.PI / 2, ox: -TW / 2 - 0.005, oz: 0 },
    { ry: Math.PI / 2, ox: TW / 2 + 0.005, oz: 0 },
  ];
  faces.forEach((f, fi) => {
    const lat = (x) => ({ x: tx + f.ox + Math.cos(f.ry) * x, z: tz + f.oz - Math.sin(f.ry) * x });
    [-0.55, 0, 0.55].forEach((wx, wi) => {
      const p = lat(wx);
      windowAt(g, p.x, TH - 0.78, p.z, f.ry, 1.45, 0.38, 0.62, 0.15 + fi * 0.2 + wi * 0.07);
    });
    if (fi !== 0) {
      const p = lat(0);
      windowAt(g, p.x, 4.6, p.z, f.ry, 0, 0.42, 0.6);
      windowAt(g, p.x, 1.8, p.z, f.ry, 0, 0.5, 0.8);
    }
  });
  const pyr = new THREE.ConeGeometry((TW / 2 + 0.4) * Math.SQRT2, 1.35, 4, 1);
  pyr.rotateY(Math.PI / 4);
  addMesh(g, pyr, roofMat, { x: tx, y: TH + 0.66, z: tz });
  addMesh(g, new THREE.SphereGeometry(0.09, 10, 8), trimMat, { x: tx, y: TH + 1.4, z: tz });
  addMesh(g, new THREE.CylinderGeometry(0.018, 0.018, 0.6, 5), stdMat({ color: 0x2a2a2a, roughness: 0.4, metalness: 0.6 }), { x: tx, y: TH + 1.7, z: tz, cast: false });

  // Observation deck off the watch room, over the rear roof
  const deckY = EH + RH + 0.15;
  const deck = new THREE.Group();
  deck.position.set(-0.55, deckY, -1.15);
  addMesh(deck, new THREE.BoxGeometry(2.1, 0.12, 2.1), trimMat, { y: 0 });
  for (let i = 0; i <= 6; i++) {
    const t = -1.0 + (i / 6) * 2.0;
    [[t, 1.0], [1.0, t], [t, -1.0]].forEach(([x, z]) => addMesh(deck, new THREE.BoxGeometry(0.05, 0.8, 0.05), trimMat, { x, y: 0.45, z, cast: false }));
  }
  [[0, 1.0, 0], [1.0, 0, Math.PI / 2], [0, -1.0, 0]].forEach(([x, z, ry]) =>
    addMesh(deck, new THREE.BoxGeometry(2.08, 0.07, 0.09), trimMat, { x, y: 0.86, z, ry })
  );
  [[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]].forEach(([x, z]) =>
    addMesh(deck, new THREE.BoxGeometry(0.12, 2.2, 0.12), trimMat, { x, y: -1.1, z })
  );
  g.add(deck);
  addMesh(g, new THREE.BoxGeometry(0.05, 1.3, 0.55), greenMat, { x: tx + TW / 2 + 0.03, y: deckY + 0.72, z: -1.25 });

  g.userData.lanternLocal = new THREE.Vector3(tx, TH - 0.8, tz);
  return g;
}

function buildYard(site, tex) {
  const { GROUND, poly, gapEdge } = SITE;
  const inside = (x, z) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, zi] = poly[i];
      const [xj, zj] = poly[j];
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
    }
    return c;
  };
  // Gravel yard with salt-grass patches
  const yard = new THREE.PlaneGeometry(22, 16, 88, 64).rotateX(-Math.PI / 2);
  const yp = yard.attributes.position;
  const ycol = [];
  for (let i = 0; i < yp.count; i++) {
    const x = yp.getX(i), z = yp.getZ(i);
    const n = fbm3(x * 0.35, 1.7, z * 0.35, 4);
    const fine = vnoise3(x * 3.1, 0.5, z * 3.1);
    yp.setY(i, inside(x, z) ? GROUND + (n - 0.5) * 0.08 : -2.5);
    const grass = smooth(n + (Math.abs(z) > 4 ? 0.12 : 0), 0.52, 0.66);
    const gr = 0.26 + fine * 0.07;
    ycol.push(
      THREE.MathUtils.lerp(gr * 1.02, 0.17, grass),
      THREE.MathUtils.lerp(gr * 0.98, 0.21, grass),
      THREE.MathUtils.lerp(gr * 0.92, 0.12, grass)
    );
  }
  yard.setAttribute('color', new THREE.Float32BufferAttribute(ycol, 3));
  yard.computeVertexNormals();
  addMesh(site, yard, stdMat({ vertexColors: true, roughness: 0.95 }, { ao: false }), { cast: false });

  // Cut-granite seawall following the yard outline (gap for railway + footbridge)
  const wallMat = stdMat({ map: tex.ashlar, roughness: 0.82, color: 0xffffff, envMapIntensity: 0.8 }, { rock: true });
  for (let i = 0; i < poly.length; i++) {
    if (i === gapEdge) continue;
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[(i + 1) % poly.length];
    const len = Math.hypot(x1 - x0, z1 - z0);
    const ang = Math.atan2(z1 - z0, x1 - x0);
    const geo = new THREE.BoxGeometry(len + 0.7, 3.0, 0.75);
    const uv = geo.attributes.uv;
    const pos = geo.attributes.position;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, (pos.getX(k) + (i * 7.3)) / 4.2, (pos.getY(k) + 1.5) / 3.0);
    // outward normal is +local z after rotation → offset outward so the yard meets the wall inside
    const nx = Math.sin(ang), nz = -Math.cos(ang);
    const cx = (x0 + x1) / 2 + nx * 0.2, cz = (z0 + z1) / 2 + nz * 0.2;
    const inner = inside(cx - nx * 0.6, cz - nz * 0.6);
    const s = inner ? 1 : -1;
    addMesh(site, geo, wallMat, { x: (x0 + x1) / 2 + s * nx * 0.25, y: GROUND + 0.22 - 1.5, z: (z0 + z1) / 2 + s * nz * 0.25, ry: -ang });
  }

  // Dark ledges and rockweed spreading from the wall foot into the sea
  const geo = new THREE.SphereGeometry(1, 140, 48);
  const pos = geo.attributes.position;
  const cols = [];
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n1 = fbm3(x * 2.2 + 3.1, y * 1.5, z * 2.2, 4);
    const n2 = fbm3(x * 9.0, y * 6.0 + 1.7, z * 9.0, 3);
    const r = 1 + (n1 - 0.5) * 0.9 + (n2 - 0.5) * 0.2;
    const px = x * 15.5 * r;
    const pz = z * 12.5 * r;
    let py = y * 2.2 * r - 1.05 + (n2 - 0.5) * 0.35;
    py = Math.min(py, 0.45 + (n2 - 0.5) * 0.3);
    pos.setXYZ(i, px, py, pz);
    const shade = 0.11 + n2 * 0.1;
    c.setRGB(shade, shade * 1.0, shade * 1.06);
    const weed = smooth(py, -0.55, -0.1) * (1 - smooth(py, 0.2, 0.42));
    c.lerp(new THREE.Color(0.16, 0.12, 0.05), weed * smooth(n1, 0.35, 0.6));
    cols.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  addMesh(site, geo, stdMat({ vertexColors: true, roughness: 0.88, envMapIntensity: 0.9 }, { rock: true }), { cast: false });
}

function buildRailwayAndBridge(site, tex) {
  const { GROUND, FD } = SITE;
  const wood = makeCanvasTextures({ kind: 'plank', seed: 17 });
  const greyWood = stdMat({ bumpMap: wood.bump, bumpScale: 1.2, color: 0x9c978e, roughness: 0.88 });
  const darkWood = stdMat({ color: 0x4e4740, roughness: 0.9 });
  const greenWood = stdMat({ color: 0x3f6a50, roughness: 0.8 });
  const steel = stdMat({ color: 0x4b3a2e, roughness: 0.55, metalness: 0.7 });
  const zWall = 6.4;

  // Marine railway: level across the yard, then down into the sea on timber cribbing
  const rx = -2.65;
  const slope = Math.atan2(2.4, 11.5);
  const runLen = 11.5 / Math.cos(slope);
  const level = zWall - FD / 2;
  [-0.42, 0.42].forEach((o) => {
    addMesh(site, new THREE.BoxGeometry(0.08, 0.1, level), steel, { x: rx + o, y: GROUND + 0.1, z: FD / 2 + level / 2 });
    addMesh(site, new THREE.BoxGeometry(0.08, 0.1, runLen), steel, { x: rx + o, y: GROUND + 0.1 - 1.2, z: zWall + 5.75, rx: slope });
    addMesh(site, new THREE.BoxGeometry(0.16, 0.24, runLen), greenWood, { x: rx + o, y: GROUND - 0.08 - 1.2, z: zWall + 5.75, rx: slope });
  });
  for (let i = 0; i < 15; i++) {
    const t = i / 14;
    const z = zWall + 0.4 + t * 11;
    const y = GROUND - 0.25 - (z - zWall) * Math.tan(slope);
    addMesh(site, new THREE.BoxGeometry(1.35, 0.12, 0.2), darkWood, { x: rx, y, z });
    if (i % 2 === 0) [-0.5, 0.5].forEach((o) => addMesh(site, new THREE.CylinderGeometry(0.09, 0.11, 3.0, 8), darkWood, { x: rx + o, y: y - 1.5, z }));
  }

  // Pulling surfboat on its launch carriage outside the left boat-room door
  const boat = new THREE.Group();
  boat.position.set(rx, GROUND + 0.75, FD / 2 + 1.75);
  const hull = new THREE.SphereGeometry(1, 28, 14, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  const hp = hull.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    const x = hp.getX(i), y = hp.getY(i), z = hp.getZ(i);
    const taper = 1 - Math.pow(Math.abs(z), 2.2) * 0.82;
    hp.setXYZ(i, x * 0.62 * taper, y * 0.5 + Math.pow(Math.abs(z), 2) * 0.22, z * 2.05);
  }
  hull.computeVertexNormals();
  addMesh(boat, hull, stdMat({ color: 0xf2f1ec, roughness: 0.4, side: THREE.FrontSide }), {});
  addMesh(boat, hull, stdMat({ color: 0xb06a2e, roughness: 0.45, side: THREE.BackSide }, { ao: false }), { cast: false });
  [-0.9, 0, 0.9].forEach((z) => addMesh(boat, new THREE.BoxGeometry(1.0, 0.05, 0.18), stdMat({ color: 0xb87a40, roughness: 0.5 }, { ao: false }), { y: -0.12, z }));
  addMesh(boat, new THREE.BoxGeometry(1.0, 0.12, 3.6), steel, { y: -0.6 });
  [-1.2, 1.2].forEach((z) => [-0.5, 0.5].forEach((x) => addMesh(boat, new THREE.CylinderGeometry(0.22, 0.22, 0.08, 14), steel, { x, y: -0.62, z, rz: Math.PI / 2 })));
  site.add(boat);

  // Timber footbridge on pilings, running out from the seawall opening
  const bx = -0.65, bw = 1.7, deckY = GROUND + 0.16, z0 = zWall - 0.4, z1 = 25;
  const deckLen = z1 - z0;
  const deckGeo = new THREE.BoxGeometry(bw, 0.1, deckLen);
  const duv = deckGeo.attributes.uv, dpos = deckGeo.attributes.position;
  for (let k = 0; k < duv.count; k++) duv.setXY(k, dpos.getX(k) * 0.6, dpos.getZ(k) * 0.6);
  addMesh(site, deckGeo, greyWood, { x: bx, y: deckY, z: z0 + deckLen / 2 });
  const railTop = 1.0;
  for (let z = z0 + 0.6; z < z1; z += 1.25) {
    [-1, 1].forEach((s) => addMesh(site, new THREE.BoxGeometry(0.09, railTop, 0.09), greyWood, { x: bx + (s * bw) / 2, y: deckY + railTop / 2, z, cast: false }));
  }
  [-1, 1].forEach((s) => {
    addMesh(site, new THREE.BoxGeometry(0.12, 0.08, deckLen), greyWood, { x: bx + (s * bw) / 2, y: deckY + railTop, z: z0 + deckLen / 2, cast: false });
    addMesh(site, new THREE.BoxGeometry(0.06, 0.06, deckLen), greyWood, { x: bx + (s * bw) / 2, y: deckY + railTop * 0.5, z: z0 + deckLen / 2, cast: false });
  });
  for (let z = z0 + 1.6; z < z1; z += 2.6) {
    addMesh(site, new THREE.BoxGeometry(bw + 0.5, 0.18, 0.22), darkWood, { x: bx, y: deckY - 0.18, z });
    [-1, 1].forEach((s) => addMesh(site, new THREE.CylinderGeometry(0.12, 0.14, 4.2, 8), darkWood, { x: bx + (s * (bw + 0.3)) / 2, y: deckY - 2.2, z }));
  }
}

function buildOutbuildingAndMast(site, tex) {
  const { GROUND } = SITE;
  const wallMat = stdMat({ map: tex.white.map, bumpMap: tex.white.bump, bumpScale: 1.6, roughness: 0.78, color: 0xffffff });
  const roofMat = stdMat({ map: tex.red.map, bumpMap: tex.red.bump, bumpScale: 2.0, roughness: 0.8, color: 0xffffff });
  const trim = stdMat({ color: 0xf4f5f2, roughness: 0.5 });
  const shed = new THREE.Group();
  shed.position.set(-6.6, GROUND, -1.2);
  shed.rotation.y = 0.04;
  addMesh(shed, worldUV(new THREE.BoxGeometry(2.6, 2.1, 2.1), 0.75), wallMat, { y: 1.05 });
  const roof = new THREE.ConeGeometry(2.25, 1.0, 4, 1);
  roof.rotateY(Math.PI / 4);
  roof.scale(1.12, 1, 0.92);
  addMesh(shed, roof, roofMat, { y: 2.6 });
  addMesh(shed, new THREE.BoxGeometry(0.75, 1.65, 0.06), stdMat({ color: 0x2c5a40, roughness: 0.55 }), { x: 0.5, y: 0.85, z: 1.07 });
  addMesh(shed, new THREE.BoxGeometry(0.55, 0.6, 0.06), stdMat({ color: 0x060b10, roughness: 0.05, envMapIntensity: 1.6 }), { x: -0.6, y: 1.35, z: 1.07 });
  [-0.4, -0.1, 0.2].forEach((x) => addMesh(shed, new THREE.CylinderGeometry(0.05, 0.05, 0.45, 6), trim, { x, y: 2.85, z: 0.2 }));
  site.add(shed);

  // Modern flag mast with lattice platform, yard and halyards
  const steel = stdMat({ color: 0x9aa0a4, roughness: 0.4, metalness: 0.75 });
  const mast = new THREE.Group();
  mast.position.set(6.4, GROUND, 3.6);
  addMesh(mast, new THREE.CylinderGeometry(0.07, 0.12, 9.2, 10), steel, { y: 4.6 });
  addMesh(mast, new THREE.CylinderGeometry(0.55, 0.55, 0.06, 16), steel, { y: 5.4 });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    addMesh(mast, new THREE.CylinderGeometry(0.015, 0.015, 0.6, 4), steel, { x: Math.cos(a) * 0.52, y: 5.7, z: Math.sin(a) * 0.52, cast: false });
  }
  addMesh(mast, new THREE.TorusGeometry(0.52, 0.02, 4, 24), steel, { y: 6.0, rx: Math.PI / 2, cast: false });
  addMesh(mast, new THREE.CylinderGeometry(0.03, 0.03, 2.4, 6), steel, { y: 7.1, rz: Math.PI / 2 });
  const flagGeo = new THREE.PlaneGeometry(1.5, 0.8, 12, 4);
  flagGeo.translate(0.75, 0, 0);
  const flag = addMesh(mast, flagGeo, stdMat({ map: tex.flag, side: THREE.DoubleSide, roughness: 0.8 }, { ao: false }), { x: 0.08, y: 8.7, cast: false });
  flag.userData.base = Float32Array.from(flagGeo.attributes.position.array);
  site.userData.flag = flag;
  const stayMat = new THREE.LineBasicMaterial({ color: 0x4f5a62, transparent: true, opacity: 0.45 });
  mast.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 6.0, 0), new THREE.Vector3(-2.6, 0, 1.2),
    new THREE.Vector3(0, 6.0, 0), new THREE.Vector3(2.4, 0, 1.6),
    new THREE.Vector3(0, 6.0, 0), new THREE.Vector3(0.6, 0, -2.6),
    new THREE.Vector3(1.2, 7.1, 0), new THREE.Vector3(0.08, 9.0, 0),
  ]), stayMat));
  fadeables.push({ mat: stayMat, base: 0.45, group: 'station' });
  site.add(mast);
}

// Whaleback Light (Fl (2) W 10s): granite tower on its ledge beyond the station
function buildWhaleback(tex) {
  const g = new THREE.Group();
  g.position.copy(WHALEBACK_POS).sub(STATION_POS);
  const granite = stdMat({ map: tex.courses, color: 0xb0b0ae, roughness: 0.85 }, { ao: false });
  const iron = stdMat({ color: 0x15191c, roughness: 0.45, metalness: 0.6 }, { ao: false });
  const ledge = new THREE.SphereGeometry(1, 40, 16);
  const lp = ledge.attributes.position;
  for (let i = 0; i < lp.count; i++) {
    const x = lp.getX(i), y = lp.getY(i), z = lp.getZ(i);
    const r = 1 + (fbm3(x * 2 + 7, y, z * 2, 3) - 0.5) * 0.7;
    lp.setXYZ(i, x * 6 * r, Math.min(y * 1.4 - 0.7, 0.35), z * 4.5 * r);
  }
  ledge.computeVertexNormals();
  addMesh(g, ledge, stdMat({ color: 0x23272a, roughness: 0.9 }, { ao: false, rock: true }), { cast: false });
  const towerGeo = new THREE.CylinderGeometry(1.25, 1.75, 12.5, 32, 1);
  const tuv = towerGeo.attributes.uv;
  for (let k = 0; k < tuv.count; k++) tuv.setXY(k, tuv.getX(k) * 4, tuv.getY(k) * 3);
  addMesh(g, towerGeo, granite, { y: 6.25, cast: false });
  addMesh(g, new THREE.CylinderGeometry(1.55, 1.45, 0.25, 24), iron, { y: 12.6, cast: false });
  addMesh(g, new THREE.TorusGeometry(1.5, 0.03, 4, 32), iron, { y: 13.25, rx: Math.PI / 2, cast: false });
  const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 0.38, 0.32) });
  const lantern = addMesh(g, new THREE.CylinderGeometry(0.62, 0.62, 1.0, 16), lampMat, { y: 13.25, cast: false });
  addMesh(g, new THREE.SphereGeometry(0.75, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), iron, { y: 13.75, cast: false });
  const halo = makeHaloSprite();
  halo.position.set(0, 13.25, 0);
  g.add(halo);
  stationRoot.add(g);
  whaleback = { group: g, lampMat, halo, lantern };
}

function makeHaloSprite() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (let i = 0; i <= 16; i++) {
    const r = i / 16;
    const a = Math.exp(-r * 9) * 0.85 + Math.exp(-r * 3.2) * 0.12 * (1 - r);
    gr.addColorStop(r, `rgba(255, 248, 236, ${a.toFixed(4)})`);
  }
  x.fillStyle = gr;
  x.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, fog: false, opacity: 0 }));
  s.renderOrder = 8;
  return s;
}

// Fl (2) W 10s: two ~0.5 s flashes two seconds apart, then the long eclipse
function whalebackFlash(t) {
  const p = ((t % 10) + 10) % 10;
  const pulse = (c) => {
    const d = p - c;
    if (d < -0.08 || d > 0.6) return 0;
    return d < 0 ? 1 + d / 0.08 : Math.exp(-Math.pow((d - 0.05) / 0.22, 2));
  };
  return Math.min(1, pulse(0.0) + pulse(2.0));
}

// Lookout lamp: the manned watch room glows; a warm light spills onto deck and roof
function buildLookoutLamp() {
  const rig = new THREE.Group();
  lampLight = new THREE.PointLight(0xffc98a, 3, 4.5, 2);
  rig.add(lampLight);
  return rig;
}

function buildStation() {
  stationRoot = new THREE.Group();
  stationRoot.position.copy(STATION_POS);
  const tex = makeSiteTextures();
  const site = new THREE.Group();
  site.rotation.y = SITE.ROT;
  stationRoot.add(site);
  buildYard(site, tex);
  buildRailwayAndBridge(site, tex);
  buildOutbuildingAndMast(site, tex);
  stationBuilding = buildStationBuilding(tex);
  stationBuilding.position.set(0, SITE.GROUND + 0.05, 0);
  site.add(stationBuilding);
  stationRoot.userData.site = site;

  beaconRig = buildLookoutLamp();
  beaconRig.position.copy(stationBuilding.userData.lanternLocal).add(new THREE.Vector3(1.2, -0.1, 0.4));
  stationBuilding.add(beaconRig);
  scene.add(stationRoot);
  buildWhaleback(tex);
  stationRoot.updateMatrixWorld(true);
  buildingInv.value.copy(stationBuilding.matrixWorld).invert();
}

// Drop-in `.glb` hook — swaps the procedural building for a real model/scan
async function loadStationGLB(url) {
  await requestStage();
  return new Promise((resolve, reject) => {
    gltfLoader.load(
      url,
      (gltf) => {
        if (glbStationModel) stationRoot.remove(glbStationModel);
        const model = gltf.scene;
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const scale = 9.5 / Math.max(size.x, size.y, size.z, 0.001);
        model.scale.setScalar(scale);
        model.position.set(-center.x * scale, -box.min.y * scale + 1.2, -center.z * scale);
        model.traverse((o) => {
          if (o.isMesh) {
            o.castShadow = o.receiveShadow = true;
            if (o.material && o.material.isMeshStandardMaterial) injectStationFade(o.material, { ao: false });
          }
        });
        glbStationModel = model;
        stationRoot.add(model);
        stationBuilding.visible = false;
        stationBuilding.remove(beaconRig);
        stationRoot.add(beaconRig);
        const nb = new THREE.Box3().setFromObject(model);
        const top = nb.getCenter(new THREE.Vector3());
        stationRoot.worldToLocal(top);
        beaconRig.position.set(top.x, nb.max.y - STATION_POS.y - 0.45, top.z);
        resolve(model);
      },
      undefined,
      (err) => reject(err)
    );
  });
}
function useProceduralStation() {
  if (glbStationModel) glbStationModel.visible = false;
  if (stationBuilding) {
    stationBuilding.visible = true;
    if (beaconRig && beaconRig.parent !== stationBuilding) {
      beaconRig.parent.remove(beaconRig);
      stationBuilding.add(beaconRig);
      beaconRig.position.copy(stationBuilding.userData.lanternLocal);
    }
  }
}

// ---------------------------------------------------------------------------
// 11. Band 2 — Coast Guard search datum, drawn analytically on the water
// ---------------------------------------------------------------------------
// Illustrative six-oared pulling surfboat: keeper at the steering oar, three pairs of
// surfmen pulling in time, a Kelvin wake. Sits in the datum group (FX layer).
const SURF_STROKE_HZ = 0.45; // ~27 strokes a minute
function buildSurfboat() {
  const group = new THREE.Group();
  const mats = [];
  const mat = (params) => {
    const m = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0, ...params });
    mats.push(m);
    return m;
  };
  const S = 1.3;
  const hull = new THREE.SphereGeometry(1, 32, 14, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  const hp = hull.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    const x = hp.getX(i), y = hp.getY(i), z = hp.getZ(i);
    const taper = 1 - Math.pow(Math.abs(z), 2.2) * 0.82;
    hp.setXYZ(i, x * 0.62 * taper * S, (y * 0.5 + Math.pow(Math.abs(z), 2) * 0.22) * S, z * 2.05 * S);
  }
  hull.computeVertexNormals();
  const boat = new THREE.Group();
  boat.add(new THREE.Mesh(hull, mat({ color: 0xffffff, roughness: 0.32, envMapIntensity: 1.6, side: THREE.FrontSide })));
  boat.add(new THREE.Mesh(hull, mat({ color: 0xc9925a, roughness: 0.5, side: THREE.BackSide })));
  const gunwale = new THREE.Mesh(new THREE.TorusGeometry(1, 0.035, 4, 48), mat({ color: 0x6b3d1e, roughness: 0.5 }));
  gunwale.rotation.x = Math.PI / 2;
  gunwale.scale.set(0.62 * S, 2.05 * S, 1);
  gunwale.position.y = 0.02;
  boat.add(gunwale);
  const thwartMat = mat({ color: 0xb87a40, roughness: 0.5 });
  const slicker = mat({ color: 0x1b2328, roughness: 0.55, metalness: 0.0 });
  const sou = mat({ color: 0xc9a23a, roughness: 0.5 });
  const oarMat = mat({ color: 0xd7cdb6, roughness: 0.6 });
  const rowers = [];
  [-1.05, 0, 1.05].forEach((tz) => {
    const z = tz * S;
    const thwart = new THREE.Mesh(new THREE.BoxGeometry(1.0 * S, 0.05, 0.16), thwartMat);
    thwart.position.set(0, -0.12, z);
    boat.add(thwart);
    [-1, 1].forEach((side) => {
      const r = new THREE.Group();
      r.position.set(-side * 0.2 * S, -0.08, z);
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.42, 0.24), slicker);
      torso.position.y = 0.22;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), sou);
      head.position.y = 0.5;
      r.add(torso, head);
      boat.add(r);
      // oar pivots on the opposite gunwale and reaches out over the water
      const pivot = new THREE.Group();
      const halfBeam = 0.62 * S * (1 - Math.pow(Math.abs(tz) / 2.05, 2.2) * 0.82);
      pivot.position.set(side * halfBeam, 0.05, z);
      const loom = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.3, 5), oarMat);
      loom.rotation.z = Math.PI / 2;
      loom.position.x = side * 0.75;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.02, 0.13), oarMat);
      blade.position.x = side * 1.75;
      pivot.add(loom, blade);
      boat.add(pivot);
      rowers.push({ body: r, pivot, side });
    });
  });
  // Keeper standing aft with the long steering oar
  const keeper = new THREE.Group();
  keeper.position.set(0, -0.05, -1.75 * S);
  const kt = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.75, 0.24), slicker);
  kt.position.y = 0.37;
  const kh = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), sou);
  kh.position.y = 0.84;
  keeper.add(kt, kh);
  const sweep = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 3.4, 5), oarMat);
  sweep.rotation.x = Math.PI / 2 - 0.35;
  sweep.position.set(0.12, 0.2, -1.5);
  keeper.add(sweep);
  boat.add(keeper);
  boat.position.y = -0.95 + 0.34; // datum group sits at y 0.95; freeboard clears the (calmed) swell
  group.add(boat);

  // Kelvin wake (19.5° arms) + turbulent centre track, trailing aft
  const wakeU = { uOpacity: { value: 0 }, uTime: shared.uTime, uSpeed: { value: 1 } };
  const wake = new THREE.Mesh(
    new THREE.PlaneGeometry(9, 16, 1, 1).rotateX(-Math.PI / 2).translate(0, 0, -8 - 1.6 * S),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: wakeU,
      vertexShader: `varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        uniform float uOpacity; uniform float uTime; uniform float uSpeed; varying vec2 vP;
        float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h(i), h(i + vec2(1,0)), f.x), mix(h(i + vec2(0,1)), h(i + vec2(1,1)), f.x), f.y); }
        void main() {
          float d = -(vP.y + ${(1.6 * S).toFixed(2)});            // distance aft of the stern
          if (d < 0.0) discard;
          float arm = abs(abs(vP.x) - d * 0.354);                 // tan(19.5°)
          float arms = exp(-arm * arm * 18.0) * exp(-d * 0.16);
          float track = exp(-vP.x * vP.x * 6.0) * exp(-d * 0.3);
          float churn = n(vec2(vP.x * 3.0, d * 1.6 - uTime * 0.6)) * 0.6 + 0.4;
          float a = (arms * 0.55 + track * 0.8) * churn * uSpeed * uOpacity;
          gl_FragColor = vec4(vec3(0.62, 0.70, 0.76) * a, a);
        }
      `,
    })
  );
  wake.position.y = -0.95 + 0.3;
  wake.renderOrder = 3;
  group.add(wake);
  return { group, boat, rowers, mats, wakeU, prev: new THREE.Vector3(), heading: 0 };
}

function updateSurfboat(t, k, vis) {
  if (!surfboat) return;
  const sb = surfboat;
  // Rows from the station's side toward the drifting swimmer, arriving as the cycle ends
  const arrive = 0.88;
  const kk = Math.min(k, arrive) / arrive;
  const p = kk * kk * (3 - 2 * kk);
  // aim to come alongside the swimmer (bow stops short), not to run them down
  const px = 6.5 * Math.min(k, arrive) * 0.92, pz = -4.2 * Math.min(k, arrive) * 0.92;
  const sx = 11, sz = -17;
  const ax = px - sx, az = pz - sz, al = Math.hypot(ax, az);
  const stop = 2.05 * 1.3 + 1.1;
  const tx = px - (ax / al) * stop + (az / al) * 0.9, tz = pz - (az / al) * stop - (ax / al) * 0.9;
  // stroke surge: the boat checks slightly on each recovery
  const phase = t * SURF_STROKE_HZ * Math.PI * 2;
  const surge = 0.06 * Math.sin(phase) * (1 - p);
  const pathX = (q) => THREE.MathUtils.lerp(sx, tx, q) - 0.9 * (1 - q) * Math.sin(q * Math.PI);
  const x = pathX(p) + surge;
  const z = THREE.MathUtils.lerp(sz, tz, p);
  // heading from the path tangent (works under frozen QA time, where frames don't move)
  const q2 = Math.min(p + 0.01, 1), q1 = q2 - 0.01;
  sb.heading = Math.atan2(pathX(q2) - pathX(q1), (tz - sz) * 0.01);
  sb.group.position.set(x, 0, z);
  sb.group.rotation.y = sb.heading;
  sb.boat.rotation.z = Math.sin(t * 1.1) * 0.035;
  sb.boat.rotation.x = Math.sin(t * 0.8 + 1.0) * 0.025;
  const rowing = 1 - smooth(kk, 0.82, 1.0);
  sb.rowers.forEach((r) => {
    const sw = Math.sin(phase);
    r.pivot.rotation.y = r.side * sw * 0.42 * rowing;
    r.pivot.rotation.z = r.side * (Math.cos(phase) > 0 ? 0.0 : -0.12) * rowing - r.side * 0.05;
    r.body.rotation.x = -sw * 0.32 * rowing;
  });
  const fade = vis * smooth(k, 0.0, 0.08) * (1 - smooth(k, 0.94, 1.0));
  sb.group.visible = fade > 0.01;
  sb.mats.forEach((m) => (m.opacity = fade));
  sb.wakeU.uOpacity.value = fade;
  sb.wakeU.uSpeed.value = 0.35 + 0.65 * rowing;
}

function buildSearchDatum() {
  datumGroup = new THREE.Group();
  datumGroup.position.copy(DATUM_POS);
  datumUniforms = { uOpacity: { value: 0 }, uTime: shared.uTime };
  const size = 64;
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size, 1, 1).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      uniforms: datumUniforms,
      vertexShader: `varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        uniform float uTime;
        varying vec2 vP;
        float aaLine(float d, float w) { float fw = fwidth(d); return 1.0 - smoothstep(w * 0.5, w * 0.5 + fw * 1.25, abs(d)); }
        void main() {
          float r = length(vP);
          float ang = atan(vP.y, vP.x);
          vec3 col = vec3(0.0);
          float a = 0.0;
          vec3 tide = vec3(0.30, 0.52, 0.62);
          // Range rings every 4 units, majors every 12
          float ring = aaLine(mod(r + 2.0, 4.0) - 2.0, 0.035);
          float major = aaLine(mod(r + 6.0, 12.0) - 6.0, 0.07);
          float ringA = (ring * 0.22 + major * 0.38) * (1.0 - smoothstep(22.0, 30.0, r)) * smoothstep(1.2, 2.0, r);
          col += tide * ringA; a += ringA;
          // Bearing ticks on the 12-unit ring
          float deg = degrees(ang) + 180.0;
          float t5 = aaLine(mod(deg + 2.5, 5.0) - 2.5, 0.22);
          float t30 = aaLine(mod(deg + 15.0, 30.0) - 15.0, 0.32);
          float tickBand = step(11.25, r) * step(r, 12.0);
          float tickBandMaj = step(10.6, r) * step(r, 12.0);
          float ticks = max(t5 * tickBand * 0.6, t30 * tickBandMaj) * 0.38;
          col += tide * ticks; a += ticks;
          // 8 faint radials
          float rad = aaLine(sin(ang * 4.0) * r, 0.04) * smoothstep(1.5, 3.0, r) * (1.0 - smoothstep(18.0, 28.0, r)) * 0.14;
          col += tide * rad; a += rad;
          // Expanding sonar-calm pulse from the datum
          float pr = mod(uTime * 2.2, 26.0);
          float pulse = exp(-pow((r - pr) * 1.4, 2.0)) * (1.0 - pr / 26.0) * 0.32;
          col += vec3(0.95, 0.80, 0.52) * pulse; a += pulse * 0.6;
          // Datum: signal-orange ring + dot (kept tiny: one-beacon rule)
          float dot0 = 1.0 - smoothstep(0.32, 0.32 + fwidth(r) * 1.5, r);
          float dring = aaLine(r - 0.85, 0.08);
          vec3 sig = vec3(1.6, 0.45, 0.14);
          col += sig * (dot0 + dring * 0.85); a += dot0 + dring * 0.85;
          gl_FragColor = vec4(col * uOpacity, clamp(a, 0.0, 1.0) * uOpacity);
        }
      `,
    })
  );
  plane.renderOrder = 4;
  datumGroup.add(plane);

  // Expanding-square search pattern (real Coast Guard SAR pattern), brass hairline
  const pts = [];
  let x = 0, z = 0;
  const leg = 2.0;
  const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  pts.push(new THREE.Vector3(0, 0.02, 0));
  for (let i = 0; i < 18; i++) {
    const n = Math.floor(i / 2) + 1;
    x += dirs[i % 4][0] * leg * n;
    z += dirs[i % 4][1] * leg * n;
    pts.push(new THREE.Vector3(x, 0.02, z));
  }
  const sqGeo = new THREE.BufferGeometry().setFromPoints(pts);
  const sqMat = new THREE.LineDashedMaterial({ color: 0xf5d48a, dashSize: 0.55, gapSize: 0.35, transparent: true, opacity: 0, depthWrite: false, depthTest: false });
  const sq = new THREE.Line(sqGeo, sqMat);
  sq.computeLineDistances();
  sq.renderOrder = 5;
  sq.rotation.y = 0.3;
  datumGroup.add(sq);
  fadeables.push({ mat: sqMat, base: 0.34, group: 'datum' });

  // Leeway drift vector (wind + current set) toward the NE
  const driftMat = new THREE.LineBasicMaterial({ color: new THREE.Color(1.3, 0.45, 0.16), transparent: true, opacity: 0, depthWrite: false, depthTest: false });
  const drift = new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.03, 0), new THREE.Vector3(6.5, 0.03, -4.2),
      new THREE.Vector3(6.5, 0.03, -4.2), new THREE.Vector3(5.4, 0.03, -4.25),
      new THREE.Vector3(6.5, 0.03, -4.2), new THREE.Vector3(6.0, 0.03, -3.2),
    ]),
    driftMat
  );
  drift.renderOrder = 5;
  datumGroup.add(drift);

  // Illustrative person-in-water marker drifting down the leeway vector
  piwMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 12, 8),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.5, 0.17), transparent: true, opacity: 0, depthTest: false })
  );
  piwRing = new THREE.Mesh(
    new THREE.RingGeometry(0.5, 0.56, 40).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, 0.5, 0.2), transparent: true, opacity: 0, depthTest: false, depthWrite: false })
  );
  piwMesh.renderOrder = piwRing.renderOrder = 6;
  datumGroup.add(piwMesh, piwRing);
  surfboat = buildSurfboat();
  datumGroup.add(surfboat.group);
  fadeables.push({ mat: driftMat, base: 0.85, group: 'datum' });
  scene.add(datumGroup);
}

// ---------------------------------------------------------------------------
// 12. Band 3 — Real NOAA NCEI CUDEM Portsmouth Harbor relief
// ---------------------------------------------------------------------------
function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}
function bicubicGrid(grid, fx, fy) {
  const W = grid.width, H = grid.height, d = grid.data;
  const x = Math.floor(fx), y = Math.floor(fy);
  const tx = fx - x, ty = fy - y;
  const at = (ix, iy) => d[clamp(iy, 0, H - 1) * W + clamp(ix, 0, W - 1)] / 10;
  const row = (iy) => catmullRom(at(x - 1, iy), at(x, iy), at(x + 1, iy), at(x + 2, iy), tx);
  return catmullRom(row(y - 1), row(y), row(y + 1), row(y + 2), ty);
}

const harborMarkers3D = {};
let corridorMats = [];

function buildRealNoaaBathymetry(grid) {
  noaaGrid = grid;
  // Align the DEM so the real Wood Island sits exactly beneath the station
  const wi = latLonToHarborXZ(43.0641, -70.6975);
  HARBOR_CENTER = new THREE.Vector3(STATION_POS.x - wi.x, 0, STATION_POS.z - wi.z);

  bathymetryGroup = new THREE.Group();
  bathymetryGroup.position.copy(HARBOR_CENTER);
  bathymetryGroup.position.y = -6;

  const RES = 2; // bicubic upsample for silky relief
  const gw = (grid.width - 1) * RES + 1;
  const gh = (grid.height - 1) * RES + 1;
  const geo = new THREE.PlaneGeometry(HARBOR_WORLD_SIZE, HARBOR_WORLD_SIZE, gw - 1, gh - 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const meters = new Float32Array(gw * gh);
  for (let iy = 0; iy < gh; iy++) {
    for (let ix = 0; ix < gw; ix++) {
      const m = bicubicGrid(grid, ix / RES, iy / RES);
      const idx = iy * gw + ix;
      meters[idx] = m;
      pos.setY(idx, metersToSceneY(m));
    }
  }
  // Cavity term (ambient occlusion proxy) from local height difference
  const cavity = new Float32Array(gw * gh);
  const R = 4;
  for (let iy = 0; iy < gh; iy++) {
    for (let ix = 0; ix < gw; ix++) {
      let sum = 0, n = 0;
      for (let k = -R; k <= R; k += 2) {
        for (let l = -R; l <= R; l += 2) {
          const jx = clamp(ix + k, 0, gw - 1), jy = clamp(iy + l, 0, gh - 1);
          sum += pos.getY(jy * gw + jx);
          n++;
        }
      }
      cavity[iy * gw + ix] = sum / n - pos.getY(iy * gw + ix);
    }
  }
  geo.setAttribute('aMeters', new THREE.BufferAttribute(meters, 1));
  geo.setAttribute('aCavity', new THREE.BufferAttribute(cavity, 1));
  geo.computeVertexNormals();

  const wiLocal = latLonToHarborXZ(43.0641, -70.6975);
  terrainUniforms = {
    uReveal: { value: 0 },
    uTime: shared.uTime,
    uHalf: { value: HARBOR_WORLD_SIZE / 2 },
    uSweepCenter: { value: new THREE.Vector2(wiLocal.x, wiLocal.z) },
    uFadeColor: { value: new THREE.Color(0.003, 0.008, 0.014) },
  };
  const terrainMat = new THREE.ShaderMaterial({
    uniforms: terrainUniforms,
    vertexShader: /* glsl */ `
      attribute float aMeters;
      attribute float aCavity;
      varying float vMeters;
      varying float vCavity;
      varying vec3 vNormalW;
      varying vec3 vLocal;
      varying vec3 vWorld;
      void main() {
        vMeters = aMeters;
        vCavity = aCavity;
        vLocal = position;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uReveal;
      uniform float uTime;
      uniform float uHalf;
      uniform vec2 uSweepCenter;
      uniform vec3 uFadeColor;
      varying float vMeters;
      varying float vCavity;
      varying vec3 vNormalW;
      varying vec3 vLocal;
      varying vec3 vWorld;

      float aaIso(float v, float step, float w) {
        float c = v / step;
        float fw = fwidth(c);
        return (1.0 - smoothstep(w * fw, (w + 1.0) * fw, abs(fract(c + 0.5) - 0.5))) * (1.0 - smoothstep(0.35, 0.7, fw));
      }

      void main() {
        vec3 N = normalize(vNormalW);
        vec3 V = normalize(cameraPosition - vWorld);
        float m = vMeters;

        // Hypsometric tint: abyssal channel → cold shoal | wet ledge → granite heights
        float dt = clamp(-m / 26.0, 0.0, 1.0);
        vec3 water = mix(vec3(0.052, 0.092, 0.110), vec3(0.013, 0.032, 0.048), smoothstep(0.0, 0.4, dt));
        water = mix(water, vec3(0.0035, 0.011, 0.022), smoothstep(0.4, 1.0, dt));
        float lt = clamp(m / 28.0, 0.0, 1.0);
        vec3 land = mix(vec3(0.040, 0.050, 0.056), vec3(0.165, 0.180, 0.188), pow(lt, 0.75));
        float isLand = smoothstep(-0.2, 0.4, m);
        vec3 albedo = mix(water, land, isLand);

        // Cartographic NW key + cool sky fill + cavity occlusion
        vec3 L = normalize(vec3(-0.5, 0.78, -0.38));
        float ndl = max(dot(N, L), 0.0);
        float wrap = max(dot(N, L) * 0.5 + 0.5, 0.0);
        float ao = clamp(1.0 - vCavity * 1.6, 0.35, 1.0);
        vec3 col = albedo * (0.30 * wrap + 1.05 * ndl) * ao;
        col += albedo * vec3(0.30, 0.40, 0.50) * 0.35 * (N.y * 0.5 + 0.5);
        float rim = pow(1.0 - max(dot(N, V), 0.0), 4.0);
        col += vec3(0.05, 0.09, 0.11) * rim * isLand;

        // Isobaths every 5 m (majors at 10 m); faint land contours every 10 m
        float iso = aaIso(m, 5.0, 0.6) * (1.0 - isLand);
        float isoMaj = aaIso(m, 10.0, 0.9) * (1.0 - isLand);
        float topo = aaIso(m, 10.0, 0.5) * isLand;
        vec3 tide = vec3(0.21, 0.31, 0.37);
        col = mix(col, tide, iso * 0.13 + isoMaj * 0.22);
        col = mix(col, vec3(0.30, 0.34, 0.36), topo * 0.16);

        // Mean-sea-level shoreline: a single restrained brass hairline
        float sl = abs(m) / max(fwidth(m), 1e-4);
        float shore = 1.0 - smoothstep(0.5, 1.6, sl);
        col = mix(col, vec3(0.80, 0.62, 0.34), shore * 0.55);

        // Slow sounding sweep radiating from Wood Island
        float d = length(vLocal.xz - uSweepCenter);
        float sr = mod(uTime * 5.0, 70.0);
        float sweep = exp(-pow((d - sr) * 0.45, 2.0)) * (1.0 - sr / 70.0);
        col += tide * sweep * (iso + isoMaj + 0.15) * 0.55;

        // Soft chart-edge vignette into the abyss
        vec2 e = abs(vLocal.xz) / uHalf;
        float edge = 1.0 - smoothstep(0.80, 0.985, max(e.x, e.y));
        if (edge <= 0.002) discard;
        col = mix(uFadeColor, col, edge * uReveal);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const terrain = new THREE.Mesh(geo, terrainMat);
  terrain.renderOrder = 0;
  bathymetryGroup.add(terrain);

  function gpsVec(lat, lon, lift = 0.6) {
    const { x, z } = latLonToHarborXZ(lat, lon);
    const base = Math.max(metersToSceneY(sampleNoaaMeters(lat, lon)), 0.05);
    return new THREE.Vector3(x, base + lift, z);
  }

  // Flowing corridor material: light pulses travelling along the tube
  function corridorMaterial(color, { dashes = 7, speed = 0.35, base = 0.28, layer }) {
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uOpacity: { value: 0 }, uTime: shared.uTime, uColor: { value: color }, uDashes: { value: dashes }, uSpeed: { value: speed }, uBase: { value: base } },
      vertexShader: `
        varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }
      `,
      fragmentShader: `
        uniform float uOpacity; uniform float uTime; uniform vec3 uColor; uniform float uDashes; uniform float uSpeed; uniform float uBase;
        varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main(){
          float f = fract(vUv.x * uDashes - uTime * uSpeed);
          float pulse = smoothstep(0.0, 0.06, f) * (1.0 - smoothstep(0.06, 0.55, f));
          float core = pow(abs(dot(normalize(vN), normalize(vV))), 1.4);
          float ends = smoothstep(0.0, 0.04, vUv.x) * smoothstep(1.0, 0.96, vUv.x);
          float a = (uBase + pulse * 1.4) * core * ends * uOpacity;
          gl_FragColor = vec4(uColor * a, a);
        }
      `,
    });
    corridorMats.push(mat);
    fadeables.push({ mat, base: 1, group: 'bathy', layer, uniform: true });
    return mat;
  }

  // Layer 1 — Kittery Point staged rescue corridor (USV on the water, drone above)
  const usvCurve = new THREE.CatmullRomCurve3([
    gpsVec(43.0641, -70.6975, 0.35), gpsVec(43.0678, -70.7018, 0.35), gpsVec(43.0725, -70.7012, 0.35), gpsVec(43.0768, -70.6955, 0.35),
  ]);
  const usv = new THREE.Mesh(new THREE.TubeGeometry(usvCurve, 96, 0.16, 10, false), corridorMaterial(new THREE.Color(1.5, 0.48, 0.16), { dashes: 6, speed: 0.42, layer: 'youth' }));
  usv.renderOrder = 6;
  bathymetryGroup.add(usv);
  const droneCurve = new THREE.CatmullRomCurve3([gpsVec(43.0641, -70.6975, 0.9), gpsVec(43.0708, -70.6982, 4.6), gpsVec(43.0768, -70.6955, 1.1)]);
  const drone = new THREE.Mesh(new THREE.TubeGeometry(droneCurve, 72, 0.06, 6, false), corridorMaterial(new THREE.Color(1.25, 1.0, 0.62), { dashes: 10, speed: 0.6, base: 0.18, layer: 'youth' }));
  drone.renderOrder = 6;
  bathymetryGroup.add(drone);

  // Layer 3 — Offshore MOB loop
  const mobLoop = new THREE.CatmullRomCurve3(
    [gpsVec(43.0641, -70.6975, 0.35), gpsVec(43.0575, -70.689, 0.35), gpsVec(43.0475, -70.6805, 0.35), gpsVec(43.0455, -70.696, 0.35), gpsVec(43.055, -70.703, 0.35)],
    true
  );
  const loop = new THREE.Mesh(new THREE.TubeGeometry(mobLoop, 140, 0.11, 8, true), corridorMaterial(new THREE.Color(0.20, 0.36, 0.45), { dashes: 9, speed: 0.22, base: 0.14, layer: 'solver' }));
  loop.renderOrder = 6;
  bathymetryGroup.add(loop);

  // Drift sector fan at the MOB datum
  const mob = gpsVec(43.0475, -70.6805, 0.32);
  const fanShape = new THREE.Shape();
  fanShape.moveTo(0, 0);
  fanShape.absarc(0, 0, 6.5, -0.35, 0.35, false);
  fanShape.closePath();
  const fanMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uOpacity: { value: 0 }, uTime: shared.uTime },
    vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform float uOpacity; uniform float uTime; varying vec2 vP;
      void main(){
        float r = length(vP);
        float bands = 0.5 + 0.5 * sin(r * 3.0 - uTime * 2.0);
        float a = (0.10 + 0.10 * bands) * (1.0 - smoothstep(4.5, 6.5, r)) * uOpacity;
        gl_FragColor = vec4(vec3(0.42, 0.70, 0.82) * a, a);
      }
    `,
  });
  const fan = new THREE.Mesh(new THREE.ShapeGeometry(fanShape, 24), fanMat);
  fan.rotation.x = -Math.PI / 2;
  fan.rotation.z = 0.55;
  fan.position.copy(mob);
  fan.renderOrder = 5;
  bathymetryGroup.add(fan);
  fadeables.push({ mat: fanMat, base: 1, group: 'bathy', layer: 'solver', uniform: true });

  // Site markers: stem + emissive gem; selection scales and brightens
  SITES.forEach((s) => {
    const top = gpsVec(s.lat, s.lon, s.id === 'wood-island' ? 1.6 : 1.9);
    const base = gpsVec(s.lat, s.lon, 0.02);
    const col = s.tone === 'signal' ? new THREE.Color(1.7, 0.52, 0.18) : s.tone === 'tide' ? new THREE.Color(0.55, 0.95, 1.15) : new THREE.Color(1.45, 1.15, 0.66);
    const stemMat = new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0, depthWrite: false });
    const stem = new THREE.Line(new THREE.BufferGeometry().setFromPoints([base, top]), stemMat);
    stem.renderOrder = 6;
    const gemMat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0, depthWrite: false });
    const gem = new THREE.Mesh(s.id === 'wood-island' ? new THREE.ConeGeometry(0.34, 0.9, 4) : new THREE.OctahedronGeometry(0.3, 0), gemMat);
    gem.position.copy(top);
    gem.renderOrder = 7;
    const ringMat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 40), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(base);
    ring.renderOrder = 6;
    bathymetryGroup.add(stem, gem, ring);
    const layer = s.layer === 'all' ? null : s.layer;
    fadeables.push({ mat: stemMat, base: 0.7, group: 'bathy', layer });
    fadeables.push({ mat: gemMat, base: 1, group: 'bathy', layer });
    fadeables.push({ mat: ringMat, base: 0.55, group: 'bathy', layer });
    harborMarkers3D[s.id] = { gem, ring, top: top.clone(), base: base.clone(), site: s, scale: 1 };
  });

  scene.add(bathymetryGroup);
  if (selectedSiteId) renderReadout(siteById(selectedSiteId));
}

// ---------------------------------------------------------------------------
// 13. Camera choreography — keyframes bound to real section offsets, centripetal
//     Catmull-Rom spline, critically damped scroll, weighted orbit blending.
// ---------------------------------------------------------------------------
let camPosCurve, camLookCurve;
const PASS_KEYS = new Set([1]);
const LOOK_SHAPE = {
  0: (f) => f * f,
  1: (f) => f,
  5: (f) => 1 - Math.pow(1 - f, 2.6),
};
let keyScroll = [];
const scrollState = { value: 0, vel: 0 };

function sectionTop(sel) {
  const el = document.querySelector(sel);
  return el ? el.getBoundingClientRect().top + window.scrollY : 0;
}

function buildCameraRig() {
  const portrait = window.innerWidth / window.innerHeight < 0.8;
  const H = HARBOR_CENTER;
  const P = (x, y, z) => new THREE.Vector3(x, y, z);
  const frames = [
    // 0 Hero — water level, station planted right of frame, moon glitter between
    portrait ? { pos: P(0, 3.2, 36), look: P(3.9, 21.3, -3.8) } : { pos: P(-9, 3.0, 37), look: P(-4.4, 3.3, -3.8) },
    // 1 Departure — a crane up and back; the station stays in view as it recedes
    portrait ? { pos: P(-1, 15, 58), look: P(1, 9, 8) } : { pos: P(-6, 16, 58), look: P(-11, 4.5, 10) },
    // 2 Why it matters — the search datum, set just off Wood Island, station at frame edge
    portrait ? { pos: P(-6, 60, 62), look: P(-12, 0, 27) } : { pos: P(-3, 34, 70), look: P(-26, 0, 33) },
    portrait ? { pos: P(-5.5, 61, 61.5), look: P(-11.5, 0, 26.5) } : { pos: P(-2, 35, 69), look: P(-25, 0, 32) },
    // 4 How it works — oblique three-quarter over the real harbor relief
    portrait ? { pos: P(H.x - 1, 96, H.z + 34), look: P(H.x + 1, -2, H.z + 3) } : { pos: P(H.x - 6, 56, H.z + 62), look: P(H.x + 1, -2, H.z + 5) },
    portrait ? { pos: P(H.x, 94, H.z + 33), look: P(H.x + 1.5, -2, H.z + 2.5) } : { pos: P(H.x - 4, 54, H.z + 60), look: P(H.x + 1.5, -2, H.z + 4.5) },
    // 6 The standard — back down to the bridge-window horizon facing the dawn
    // (same bearing to the dawn break as before, moved beneath the harbor shot for a short descent)
    { pos: P(-12, 3.1, 46), look: P(-8.5, 4.1, 0) },
    { pos: P(-11, 3.3, 50), look: P(-7, 4.0, 0) },
    // 8 Step onto the watch / footer — wide quiet dawn swell
    { pos: P(-8, 4.4, 58), look: P(-2, 3.4, 0) },
  ];
  camPosCurve = new THREE.CatmullRomCurve3(frames.map((f) => f.pos), false, 'centripetal');
  camLookCurve = new THREE.CatmullRomCurve3(frames.map((f) => f.look), false, 'centripetal');

  const vh = window.innerHeight;
  const maxScroll = Math.max(1, document.documentElement.scrollHeight - vh);
  const why = sectionTop('#why-it-matters');
  const how = sectionTop('#how-it-works');
  const ap = document.getElementById('harbor-aperture');
  const apTop = ap ? ap.getBoundingClientRect().top + window.scrollY : how + vh * 0.5;
  const apH = ap ? ap.offsetHeight : vh * 0.5;
  const std = sectionTop('#the-standard');
  const aud = sectionTop('#step-onto-watch');
  const raw = [
    0,
    why * 0.42,
    why + vh * 0.05,
    how - vh * 1.0,
    apTop + apH * 0.5 - vh * 0.62,
    apTop + apH * 0.5 - vh * 0.38,
    std - vh * 0.02,
    aud - vh * 0.55,
    maxScroll,
  ];
  keyScroll = raw.map((v) => clamp(v, 0, maxScroll));
  for (let i = 1; i < keyScroll.length; i++) keyScroll[i] = Math.max(keyScroll[i], keyScroll[i - 1] + 1);
}

// Scroll px → spline parameter in keyframe units (0..8), gently eased within segments
function scrollToKey(px) {
  const k = keyScroll;
  if (px <= k[0]) return 0;
  for (let i = 0; i < k.length - 1; i++) {
    if (px <= k[i + 1]) {
      // Cubic Hermite: soft ease (slope 0.45) where the camera holds, full speed (1.0)
      // through pass-through keys so the crane never hesitates mid-move.
      const f = (px - k[i]) / (k[i + 1] - k[i]);
      const m0 = PASS_KEYS.has(i) ? 1 : 0.45;
      const m1 = PASS_KEYS.has(i + 1) ? 1 : 0.45;
      const f2 = f * f, f3 = f2 * f;
      return i + (f3 - 2 * f2 + f) * m0 + (-2 * f3 + 3 * f2) + (f3 - f2) * m1;
    }
  }
  return k.length - 1;
}

// ---------------------------------------------------------------------------
// 14. Init
// ---------------------------------------------------------------------------
// Adaptive quality: tier 2 (desktop) → 1 → 0. Measured after warm-up; only ever steps
// down, so it can't oscillate. `?quality=high|low` pins it for QA.
const QUALITY = [
  { dpr: 1.0, prepass: 0, shadow: 1024 },
  { dpr: 1.2, prepass: 0.4, shadow: 1024 },
  { dpr: 1.5, prepass: 0.5, shadow: 2048 },
];
const quality = {
  tier: urlParams.get('quality') === 'low' ? 0 : urlParams.get('quality') === 'high' ? 2 : window.innerWidth < 780 ? 1 : 2,
  locked: urlParams.has('quality') || FROZEN,
  acc: 0,
  frames: 0,
  warm: 0,
};
function currentDpr() {
  return Math.min(window.devicePixelRatio || 1, QUALITY[quality.tier].dpr);
}
function applyQuality() {
  if (!renderer) return;
  const q = QUALITY[quality.tier];
  prepassScale = q.prepass;
  onResize();
}
function sampleQuality(dt) {
  if (quality.locked || prefersReducedMotion || quality.tier === 0) return;
  quality.warm += dt;
  if (quality.warm < 2.5) return;
  quality.acc += dt;
  quality.frames++;
  if (quality.frames >= 120) {
    const avg = quality.acc / quality.frames;
    quality.acc = 0;
    quality.frames = 0;
    if (avg > 0.026) {
      quality.tier--;
      quality.warm = 0;
      applyQuality();
    }
  }
}

let stagePromise = null;
let startTime = performance.now();
let lastFrame = performance.now();
let isMobileView = window.innerWidth < 780;

function requestStage() {
  if (!stagePromise) {
    stagePromise = new Promise((resolve) => {
      const go = () => initThree().then(resolve, () => resolve());
      if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 250 });
      else setTimeout(go, 30);
    });
  }
  return stagePromise;
}

async function initThree() {
  if (!canvas || stageReady) return;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch (err) {
    rootEl.classList.add('no-webgl');
    return;
  }
  const w = window.innerWidth;
  const h = window.innerHeight;
  isMobileView = w < 780;
  prepassScale = QUALITY[quality.tier].prepass;
  const dpr = currentDpr();
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x0b1824, 0.0085);
  camera = new THREE.PerspectiveCamera(isMobileView ? 50 : 40, w / h, 0.3, 2400);

  const rt = new THREE.WebGLRenderTarget(Math.round(w * dpr), Math.round(h * dpr), { type: THREE.HalfFloatType, samples: 4 });
  composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(dpr);
  composer.setSize(w, h);
  composer.addPass(new RenderPass(scene, camera));
  bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.42, 0.55, 0.92);
  composer.addPass(bloomPass);
  gradePass = new ShaderPass(MaritimeGradeShader);
  composer.addPass(gradePass);
  composer.addPass(new OutputPass());

  buildSky();
  refreshEnvironment(0);
  scene.environmentIntensity = 1.0;

  moonLight = new THREE.DirectionalLight(0xb9cfe0, 1.35);
  moonLight.castShadow = true;
  moonLight.shadow.mapSize.set(QUALITY[quality.tier].shadow, QUALITY[quality.tier].shadow);
  moonLight.shadow.camera.left = -20;
  moonLight.shadow.camera.right = 20;
  moonLight.shadow.camera.top = 18;
  moonLight.shadow.camera.bottom = -14;
  moonLight.shadow.camera.near = 1;
  moonLight.shadow.camera.far = 90;
  moonLight.shadow.bias = -0.0006;
  moonLight.shadow.normalBias = 0.03;
  moonLight.shadow.radius = 3;
  moonLight.position.copy(STATION_POS).addScaledVector(MOON_DIR, 50);
  moonLight.target.position.copy(STATION_POS);
  scene.add(moonLight, moonLight.target);
  hemiLight = new THREE.HemisphereLight(0x5f7f96, 0x05090d, 0.32);
  scene.add(hemiLight);
  const seaFill = new THREE.DirectionalLight(0x7e9db4, 0.42);
  seaFill.position.set(STATION_POS.x - 30, 14, STATION_POS.z + 40);
  seaFill.target.position.copy(STATION_POS);
  scene.add(seaFill, seaFill.target);

  buildOcean(isMobileView);
  buildStation();
  buildSearchDatum();
  buildMist();
  camera.layers.enable(FX_LAYER);
  [skyMesh, oceanMesh, datumGroup, whaleback && whaleback.halo, ...mistMeshes].forEach(toFx);
  renderer.shadowMap.autoUpdate = false;
  makePrepass();
  bakeIslandMask();

  try {
    const res = await fetch('./assets/portsmouth-bathymetry.json');
    if (res.ok) {
      buildRealNoaaBathymetry(await res.json());
      bathymetryGroup.children.forEach((c) => {
        if (!(c.material && c.material.uniforms && c.material.uniforms.uReveal)) toFx(c);
      });
    }
  } catch (err) {
    // Offline or missing DEM: the rest of the watch still renders.
  }

  buildCameraRig();
  scrollState.value = window.scrollY;
  scrollState.vel = 0;

  const glbUrl = new URLSearchParams(window.location.search).get('stationModel');
  if (glbUrl) loadStationGLB(glbUrl).catch(() => {});

  stageReady = true;
  canvas.classList.add('is-ready');
  window.addEventListener('resize', onResize, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopLoop();
    else if (currentMode === '3d') startLoop();
  });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => buildCameraRig());
  window.addEventListener('load', () => buildCameraRig());

  startTime = lastFrame = performance.now();
  renderFrame(startTime);
  if (currentMode === '3d') startLoop();
}

// One-time bake of the waterline: only geometry between y = −0.65 and +0.65 is drawn
// (ortho near/far clip), seen from above, white on black, mipmapped for soft falloff.
function bakeIslandMask() {
  const size = 512;
  const half = 27;
  const rt = new THREE.WebGLRenderTarget(size, size, {
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  });
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, 0.0, 0.85);
  cam.position.set(STATION_POS.x, 0.65, STATION_POS.z);
  const hiddenWb = whaleback && whaleback.group.visible;
  if (whaleback) whaleback.group.visible = false;
  cam.up.set(0, 0, -1);
  cam.lookAt(STATION_POS.x, -10, STATION_POS.z);
  cam.layers.set(0);
  const hidden = bathymetryGroup && bathymetryGroup.visible;
  if (bathymetryGroup) bathymetryGroup.visible = false;
  scene.overrideMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 1);
  renderer.clear();
  renderer.render(scene, cam);
  renderer.setRenderTarget(null);
  scene.overrideMaterial.dispose();
  scene.overrideMaterial = null;
  if (bathymetryGroup) bathymetryGroup.visible = hidden;
  if (whaleback) whaleback.group.visible = hiddenWb;
  oceanUniforms.tIslandMask.value = rt.texture;
  islandMaskRT = rt;
  oceanUniforms.uMaskRect.value.set(STATION_POS.x - half, STATION_POS.z + half, half * 2, 1);
}

function makePrepass() {
  if (prepassRT) {
    prepassRT.dispose();
    prepassRT = null;
  }
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  oceanUniforms.uDrawSize.value.copy(size);
  if (prepassScale <= 0) {
    oceanUniforms.uHasScene.value = 0;
    return;
  }
  const pw = Math.max(2, Math.round(size.x * prepassScale));
  const ph = Math.max(2, Math.round(size.y * prepassScale));
  prepassRT = new THREE.WebGLRenderTarget(pw, ph, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(pw, ph) });
  oceanUniforms.tSceneColor.value = prepassRT.texture;
  oceanUniforms.tSceneDepth.value = prepassRT.depthTexture;
}

// Opaque world only (layer 0) → colour + depth the water can refract and foam against
function renderPrepass(active) {
  renderer.shadowMap.needsUpdate = true;
  oceanUniforms.uHasScene.value = 0;
  if (!prepassRT || !active) return;
  oceanUniforms.uCamNear.value = camera.near;
  oceanUniforms.uCamFar.value = camera.far;
  camera.layers.set(0);
  renderer.setRenderTarget(prepassRT);
  renderer.setClearColor(0x000000, 1);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  camera.layers.enable(FX_LAYER);
  oceanUniforms.uHasScene.value = 1;
}

function onResize() {
  if (!renderer) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  isMobileView = w < 780;
  const dpr = currentDpr();
  camera.aspect = w / h;
  camera.fov = isMobileView ? 50 : 40;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  composer.setPixelRatio(dpr);
  composer.setSize(w, h);
  makePrepass();
  buildCameraRig();
  if (prefersReducedMotion && currentMode === '3d') renderFrame(performance.now());
}

// ---------------------------------------------------------------------------
// 15. Frame
// ---------------------------------------------------------------------------
const tmpPos = new THREE.Vector3();
const tmpLook = new THREE.Vector3();
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const spherical = new THREE.Spherical();
const orbitPos = new THREE.Vector3();
const focusPoint = new THREE.Vector3();
const focusTarget = new THREE.Vector3();
const beamWorldDir = new THREE.Vector3();
const lanternWorld = new THREE.Vector3();
const fadeColorTmp = new THREE.Color();
const tmpColor = new THREE.Color();
let compassX = 0;
let debugCam = null;
let frameState = {}; // QA-only camera override via LSL_STAGE.__debug.setCamera

function layerMult(layer) {
  if (!layer) return 1;
  return activeHarborLayer === 'all' || activeHarborLayer === layer ? 1 : 0.16;
}

function renderFrame(now) {
  const t = FROZEN ? FREEZE_T : prefersReducedMotion ? 6.0 : Math.max(0, (now - startTime) * 0.001);
  const dt = clamp((now - lastFrame) * 0.001, 0.0, 0.05) || 0.016;
  lastFrame = now;
  sampleQuality(dt);

  // Scroll inertia (critically damped) and pointer parallax
  if (prefersReducedMotion) {
    scrollState.value = window.scrollY;
  } else {
    smoothDamp(scrollState, window.scrollY, 0.42, dt);
  }
  pointer.x = damp(pointer.x, pointer.targetX, 2.2, dt);
  pointer.y = damp(pointer.y, pointer.targetY, 2.2, dt);
  const u = scrollToKey(scrollState.value);

  // Act weights in keyframe space
  const departure = smooth(u, 0.0, 2.0);
  const datumVis = smooth(u, 1.15, 2.0) * (1 - smooth(u, 3.05, 3.7));
  const bathyVis = smooth(u, 2.65, 3.6) * (1 - smooth(u, 5.05, 5.85));
  const dawn = smooth(u, 5.0, 6.4);
  const stationGone = smooth(u, 3.15, 3.85);
  frameState = { u, datumVis, bathyVis, dawn, stationGone, scroll: scrollState.value };

  // Ease toward the target condition (snaps under reduced motion / frozen QA time)
  const target = CONDITIONS[conditionName];
  const condRate = prefersReducedMotion || FROZEN ? 1 : 1 - Math.exp(-0.9 * dt);
  for (const k of ['cloud', 'fog', 'overcast', 'sea', 'period']) light[k] += (target[k] - light[k]) * condRate;
  shared.uCloud.value = light.cloud;
  shared.uFog.value = light.fog;
  shared.uOvercast.value = light.overcast;
  shared.uSea.value = light.sea;

  shared.uTime.value = t;
  shared.uDawn.value = dawn;
  refreshEnvironment(dawn, light);

  // Camera on spline
  const s = clamp(u / (keyScroll.length - 1), 0, 1);
  camPosCurve.getPoint(s, tmpPos);
  // The gaze leads or lags the body per transition: hold the station while craning up,
  // lift to the brightening horizon early while descending from the harbor.
  const nSeg = keyScroll.length - 1;
  const seg = Math.min(Math.floor(u), nSeg - 1);
  const segF = u - seg;
  const lookF = LOOK_SHAPE[seg] ? LOOK_SHAPE[seg](segF) : segF;
  camLookCurve.getPoint(clamp((seg + lookF) / nSeg, 0, 1), tmpLook);
  if (debugCam) {
    tmpPos.fromArray(debugCam.pos);
    tmpLook.fromArray(debugCam.look);
  }

  // Band 3 orbit: inertia after release, gentle idle drift, damped fly-to on selection
  if (!orbit.dragging && !prefersReducedMotion) {
    orbit.velYaw *= Math.exp(-4.0 * dt);
    orbit.velPitch *= Math.exp(-4.0 * dt);
    orbit.targetYaw = clamp(orbit.targetYaw + orbit.velYaw * 0.9, -1.05, 1.05);
    orbit.targetPitch = clamp(orbit.targetPitch + orbit.velPitch * 0.9, -0.32, 0.36);
  }
  orbit.idle = prefersReducedMotion ? 0 : Math.sin(t * 0.07) * 0.06;
  orbit.yaw = prefersReducedMotion ? orbit.targetYaw : damp(orbit.yaw, orbit.targetYaw, 5.5, dt);
  orbit.pitch = prefersReducedMotion ? orbit.targetPitch : damp(orbit.pitch, orbit.targetPitch, 5.5, dt);
  const focusSite = orbit.focus && harborMarkers3D[orbit.focus];
  orbit.focusWeight = damp(orbit.focusWeight, focusSite ? 1 : 0, 3.2, dt);
  if (focusSite && bathymetryGroup) {
    focusTarget.copy(focusSite.base).add(bathymetryGroup.position);
    focusPoint.lerp(focusTarget, prefersReducedMotion ? 1 : 1 - Math.exp(-3.2 * dt));
  }
  if (bathyVis > 0.001) {
    // Orbit at full strength, then blend by the harbor weight. The tilt clamp never
    // pushes past the spline's own tilt, so fading the orbit out can't snap the view.
    const wB = bathyVis;
    const look = tmpV2.copy(tmpLook);
    if (orbit.focusWeight > 0.001) look.lerp(focusPoint, orbit.focusWeight * 0.7);
    tmpV.copy(tmpPos).sub(tmpLook);
    spherical.setFromVector3(tmpV);
    const phi0 = spherical.phi;
    spherical.theta += orbit.yaw + orbit.idle;
    spherical.phi = clamp(phi0 + orbit.pitch, Math.min(0.25, phi0), Math.max(1.35, phi0));
    spherical.radius *= 1 - 0.3 * orbit.focusWeight;
    orbitPos.copy(look).add(tmpV.setFromSpherical(spherical));
    tmpPos.lerp(orbitPos, wB);
    tmpLook.lerp(look, wB);
  }

  // Sea-state rocking near the water; pointer parallax everywhere but Band 3 drag
  const nearWater = 1 - smooth(u, 0.3, 1.4) + smooth(u, 5.4, 6.2);
  const bob = prefersReducedMotion ? 0 : Math.sin(t * 0.55) * 0.07 * nearWater;
  const par = 1 - bathyVis * 0.8;
  camera.position.set(tmpPos.x + pointer.x * 0.7 * par, tmpPos.y + bob - pointer.y * 0.3 * par, tmpPos.z);
  camera.lookAt(tmpLook.x + pointer.x * 0.25 * par, tmpLook.y + bob * 0.6, tmpLook.z);
  if (!prefersReducedMotion) camera.rotateZ(Math.sin(t * 0.42 + 1.3) * 0.0045 * nearWater);

  if (skyMesh) skyMesh.position.copy(camera.position);
  if (oceanMesh) oceanMesh.position.set(camera.position.x, 0, camera.position.z);

  // Light / atmosphere state
  const nightK = 1 - smooth(dawn, 0.2, 1.0);
  moonLight.color.setRGB(0.70 + 0.30 * dawn, 0.80 + 0.04 * dawn, 0.88 - 0.25 * dawn);
  const diffuseSky = Math.max(light.overcast, light.fog);
  moonLight.intensity = (1.35 * nightK * (0.35 + 0.65 * MOON_ILLUM) + 1.6 * dawn) * (1 - 0.78 * diffuseSky);
  tmpV.copy(MOON_DIR).lerp(SUN_DIR.clone().setY(0.12).normalize(), dawn).normalize();
  moonLight.position.copy(STATION_POS).addScaledVector(tmpV, 50);
  hemiLight.intensity = 0.32 + 0.6 * dawn + 0.25 * diffuseSky;
  const fogC = fadeColorTmp.setRGB(0.0175 + 0.15 * dawn, 0.0345 + 0.17 * dawn, 0.052 + 0.18 * dawn);
  fogC.lerp(tmpColor.setRGB(0.050 + 0.065 * dawn, 0.064 + 0.056 * dawn, 0.074 + 0.05 * dawn), light.fog * 0.9);
  scene.fog.density = 0.0085 + 0.03 * light.fog + 0.004 * light.overcast;
  scene.fog.color.copy(fogC);
  stationFadeColor.value.copy(fogC);

  // Station: fixed in the world; only atmospheric dissolve once far astern
  stationFade.value = stationGone;
  rockTime.value = t;
  if (stationRoot) stationRoot.visible = stationGone < 0.999;
  const lanternOn = 1 - smooth(u, 3.2, 3.85);
  if (lampLight) lampLight.intensity = (3 + Math.sin(t * 1.3) * 0.12) * lanternOn;
  if (beaconRig) beaconRig.getWorldPosition(lanternWorld);
  const flash = whalebackFlash(t) * lanternOn;
  if (whaleback) {
    const k = 0.35 + 9 * flash;
    whaleback.lampMat.color.setRGB(0.4 * k, 0.39 * k, 0.34 * k);
    whaleback.halo.material.opacity = Math.min(1, (0.08 + 0.92 * flash) * (1 + 0.6 * light.fog)) * lanternOn;
    whaleback.halo.scale.setScalar((7 + 16 * flash) * (1 + 1.5 * light.fog));
  }
  const flagMesh = stationRoot && stationRoot.userData.site && stationRoot.userData.site.userData.flag;
  if (flagMesh && !prefersReducedMotion) {
    const fp = flagMesh.geometry.attributes.position;
    const b = flagMesh.userData.base;
    for (let i = 0; i < fp.count; i++) {
      const x = b[i * 3];
      fp.setZ(i, Math.sin(x * 3.2 - t * 5.5) * 0.09 * x + Math.sin(x * 7 - t * 9) * 0.02 * x);
    }
    fp.needsUpdate = true;
  }

  // Ocean
  oceanUniforms.uSwellScale.value = THREE.MathUtils.lerp(0.82, 0.4, Math.max(bathyVis, datumVis * 0.55, dawn * 0.4)) * light.sea;
  oceanUniforms.uContour.value = 0.12 + datumVis * 0.5;
  oceanUniforms.uLampPos.value.copy(lanternWorld);
  oceanUniforms.uLampStrength.value = lanternOn * 0.45;
  oceanUniforms.uFlash.value = flash * (1 - 0.7 * light.fog);
  oceanUniforms.uIslandFoam.value = 1 - stationGone;
  oceanUniforms.uFogDensity.value = (0.0062 + 0.002 * dawn + 0.024 * light.fog + 0.003 * light.overcast) * (1 - 0.6 * bathyVis);
  if (mistUniforms) {
    mistUniforms.uMist.value = (0.10 + 0.62 * light.fog + 0.08 * light.overcast) * (1 - bathyVis);
    mistUniforms.uLampPos.value.copy(lanternWorld);
    mistUniforms.uLamp.value = lanternOn;
    mistMeshes.forEach((m) => m.position.set(camera.position.x, m.userData.y, camera.position.z));
  }
  oceanUniforms.uGlass.value = bathyVis;
  if (bathymetryGroup) {
    oceanUniforms.uGlassRect.value.set(HARBOR_CENTER.x, HARBOR_CENTER.z, HARBOR_WORLD_SIZE * 0.5, HARBOR_WORLD_SIZE * 0.5);
  }

  // Band 2 datum
  if (datumGroup) {
    datumGroup.visible = datumVis > 0.003;
    datumUniforms.uOpacity.value = datumVis;
    if (piwMesh) {
      const k = (t % 16) / 16;
      piwMesh.position.set(6.5 * k * 0.92, 0.05, -4.2 * k * 0.92);
      piwRing.position.copy(piwMesh.position);
      const rr = 1 + ((t * 0.8) % 1) * 2.2;
      piwRing.scale.setScalar(rr);
      const edgeFade = smooth(k, 0.0, 0.08) * (1 - smooth(k, 0.86, 1.0));
      piwMesh.material.opacity = datumVis * edgeFade;
      piwRing.material.opacity = datumVis * edgeFade * (1 - (rr - 1) / 2.2) * 0.7;
      updateSurfboat(t, k, datumVis);
    }
  }

  // Band 3 relief rises as the water turns to glass
  if (bathymetryGroup) {
    bathymetryGroup.visible = bathyVis > 0.003;
    bathymetryGroup.position.y = THREE.MathUtils.lerp(-6.5, 0.0, smooth(bathyVis, 0.0, 1.0));
    terrainUniforms.uReveal.value = bathyVis;
    Object.values(harborMarkers3D).forEach((mk) => {
      const active = mk.site.id === selectedSiteId || mk.site.id === hoveredSiteId;
      mk.scale = damp(mk.scale, active ? 1.7 : 1, 8, dt);
      mk.gem.scale.setScalar(mk.scale);
      mk.gem.rotation.y = t * 0.8;
      const pulse = prefersReducedMotion ? 1 : 1 + ((t * 0.6 + mk.top.x * 0.1) % 1) * 1.6;
      mk.ring.scale.setScalar(active ? pulse * 1.3 : pulse);
    });
  }

  // Fade-driven overlays
  for (const f of fadeables) {
    let v = 0;
    if (f.group === 'datum') v = datumVis;
    else if (f.group === 'bathy') v = bathyVis * layerMult(f.layer);
    else if (f.group === 'station') v = 1 - stationGone;
    if (f.uniform) f.mat.uniforms.uOpacity.value = v * f.base;
    else f.mat.opacity = v * f.base;
  }

  projectHarborMarkers(bathyVis);

  // Compass ruler follows the real camera heading (damped), plus a whisper of parallax
  if (compassTrackEl) {
    camera.getWorldDirection(tmpV);
    const heading = THREE.MathUtils.radToDeg(Math.atan2(tmpV.x, -tmpV.z));
    const target = prefersReducedMotion ? 0 : clamp(-heading * 1.6 - pointer.x * 10, -48, 48);
    compassX = prefersReducedMotion ? 0 : damp(compassX, target, 3, dt);
    compassTrackEl.style.transform = `translate3d(${compassX.toFixed(2)}px, 0, 0)`;
  }

  if (gradePass) {
    gradePass.uniforms.uTime.value = t;
    gradePass.uniforms.uDawn.value = dawn;
    gradePass.uniforms.uAspect.value = window.innerWidth / window.innerHeight;
  }
  if (bloomPass) bloomPass.strength = 0.42 - 0.12 * bathyVis;

  drawBarograph(t);
  lanternOnU.value = lanternOn;
  renderPrepass(stationGone < 0.999 && (stationRoot ? stationRoot.visible : false));
  composer.render();
}

function projectHarborMarkers(bathyVis) {
  if (!apertureEl || !markerLayerEl) return;
  const visible = bathyVis > 0.35 && currentMode === '3d' && bathymetryGroup;
  markerLayerEl.classList.toggle('is-live', Boolean(visible));
  if (!visible) return;
  const rect = apertureEl.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const op = smooth(bathyVis, 0.35, 0.8);
  Object.values(harborMarkers3D).forEach((mk) => {
    const el = markerEls[mk.site.id];
    if (!el) return;
    tmpV.copy(mk.top).add(bathymetryGroup.position);
    tmpV.y += 0.35 * mk.scale;
    tmpV.project(camera);
    const sx = (tmpV.x * 0.5 + 0.5) * vw - rect.left;
    const sy = (-tmpV.y * 0.5 + 0.5) * vh - rect.top;
    const inside = tmpV.z < 1 && sx > 8 && sx < rect.width - 8 && sy > 8 && sy < rect.height - 8;
    const lm = layerMult(mk.site.layer === 'all' ? null : mk.site.layer);
    el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
    el.style.opacity = inside ? (op * (lm < 1 ? 0.3 : 1)).toFixed(3) : '0';
    el.style.pointerEvents = inside && op > 0.5 ? 'auto' : 'none';
    el.classList.toggle('is-dim', lm < 1);
    // Label placement: right by default; flip left only if it fits there; else show on demand
    if (!el._labelW) el._labelW = el.querySelector('.marker-label').offsetWidth || 160;
    const fitsRight = sx + el._labelW + 18 < rect.width;
    const fitsLeft = sx - el._labelW - 18 > 0;
    el.classList.toggle('is-flip', !fitsRight && fitsLeft);
    el.classList.toggle('is-tight', !fitsRight && !fitsLeft);
    el.classList.toggle('is-crowded', !isMobileView && sx > rect.width - 380 && sy > rect.height * 0.3);
  });
}

function tick(now) {
  if (!renderActive) return;
  renderFrame(now);
  rafId = requestAnimationFrame(tick);
}
function startLoop() {
  if (renderActive || !stageReady || currentMode !== '3d') return;
  if (prefersReducedMotion) {
    renderFrame(performance.now());
    return;
  }
  renderActive = true;
  lastFrame = performance.now();
  rafId = requestAnimationFrame(tick);
}
function stopLoop() {
  renderActive = false;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

if (prefersReducedMotion) {
  const redraw = () => {
    if (stageReady && currentMode === '3d') renderFrame(performance.now());
  };
  window.addEventListener('scroll', redraw, { passive: true });
  ['click', 'keydown', 'pointerup'].forEach((ev) => window.addEventListener(ev, () => requestAnimationFrame(redraw)));
}

// Public runtime API (available immediately; 3D calls lazily boot the stage)
window.LSL_STAGE = {
  loadStationGLB,
  useProceduralStation,
  useDepthPlate: useProceduralStation, // v1 compatibility alias
  setLayer: setHarborLayer,
  setMode: applyMode,
  setConditions: (name) => setConditions(name, { snap: prefersReducedMotion || FROZEN }),
  conditions: () => Object.keys(CONDITIONS),
  selectSite: (id) => selectSite(id, { fromIndex: true }),
  // Inspection hook for visual QA (read-only use)
  get __debug() {
    return {
      scene, camera, oceanMesh, stationRoot,
      frameState: () => frameState,
      surfboat: () => surfboat && { visible: surfboat.group.visible, world: surfboat.group.getWorldPosition(new THREE.Vector3()).toArray().map((v) => +v.toFixed(2)), op: surfboat.mats[0].opacity, layer: surfboat.boat.children[0].layers.mask },
      keyScroll: () => keyScroll.slice(),
      renderFrame: () => renderFrame(performance.now()),
      setCamera: (pos, look) => { debugCam = pos ? { pos, look } : null; },
      maskCoverage: () => {
        if (!islandMaskRT) return -1;
        const px = new Uint8Array(256 * 256 * 4);
        renderer.readRenderTargetPixels(islandMaskRT, 0, 0, 256, 256, px);
        let n = 0;
        for (let i = 0; i < px.length; i += 4) if (px[i] > 127) n++;
        return n / (256 * 256);
      },
    };
  },
  getTelemetry: () => ({
    stageReady,
    noaaLoaded: Boolean(noaaGrid),
    noaaSource: noaaGrid ? noaaGrid.source : null,
    activeLayer: activeHarborLayer,
    selectedSite: selectedSiteId,
    mode: currentMode,
    conditions: conditionName,
    moonPhase: Number(MOON_PHASE.toFixed(3)),
    moonIllum: Number(MOON_ILLUM.toFixed(3)),
    webgl: Boolean(renderer),
    qualityTier: quality.tier,
    station: glbStationModel ? 'glb' : 'procedural',
  }),
};

setConditions(conditionName, { snap: true });
applyMode(currentMode);
