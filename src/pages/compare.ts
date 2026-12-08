// "/compare/?a=..&b=.." two viewers with synced cameras, plus a single-stage swipe mode.
import '../styles/base.css';
import '../styles/pages.css';
import { mountChrome } from '../lib/chrome';
import { num, int, onLang, t } from '../lib/i18n';
import { byId, cloudsOf, label, students, url, type Student, locName } from '../lib/data';
import { appLabel, deviceLabel } from '../lib/cards';
import { Viewer } from '../three/viewer';
import { motionOn, onMotion } from '../lib/motion';

mountChrome('compare');
const main = document.getElementById('main')!;
const q = new URLSearchParams(location.search);
const phase1 = students.filter((s) => s.phase === 1);
const p1a = phase1.find((s) => s.lidar) || students[0];
const p1b = phase1.find((s) => !s.lidar && s.id !== p1a?.id) || students[1] || students[0];
let A: Student = byId(q.get('a')) || p1a;
let B: Student = byId(q.get('b')) || p1b;
let mode: 'side' | 'swipe' = q.get('mode') === 'swipe' ? 'swipe' : 'side';
// which of the student's clouds is shown on each side (0 = latest result) and whether the models are drawn
let ca = Number(q.get('ca')) || 0, cb = Number(q.get('cb')) || 0;
let showModel = q.get('model') === '1';
let colour: 'height' | 'ab' | 'rgb' | 'dev' = 'rgb';
let split = 50;
let section = 100; // shared cutaway, % of the combined height range; 100 = off (default: whole clouds)
let zRange: [number, number] = [0, 1];
let va: Viewer | null = null, vb: Viewer | null = null;

main.innerHTML = `<div class="wrap">
  <div class="page-title"><span class="label"><b class="label--signal">03</b></span><h1 id="ttl"></h1><p id="lead"></p></div>
  <div class="cmp-controls" id="controls"></div>
  <p class="notice" id="noCloud" style="display:none;margin-bottom:12px"></p>
  <div class="cmp-stage" id="stage">
    <div class="viewer" id="va"></div>
    <div class="viewer" id="vb"></div>
    <div class="swipe-handle" id="handle" role="slider" aria-valuemin="0" aria-valuemax="100" tabindex="0"></div>
  </div>
  <section class="sec"><div class="sec-head"><span class="label"><b>01</b><span id="mt"></span></span></div><div id="metrics"></div></section>
  <section class="sec" id="ovSec"><div class="sec-head"><span class="label"><b>02</b><span id="ovT"></span></span></div>
    <div class="ov-tools" id="ovTools"></div><p class="ov-note" id="ovNote"></p><div class="ov-grid" id="ovGrid"></div></section>
</div>`;

// ---- overview grids: every published cloud of every student side by side (images made by private/overview.py)
interface OvTile { sid: string; k: number; file: string; size: [number, number]; plan?: string; rgb?: string; dev?: string; model?: string }
type OvMode = 'plan' | 'rgb' | 'dev' | 'model';
let ovTiles: OvTile[] = [];
let ovMode: OvMode = 'plan';
let ovLatest = true; // default: the latest result of every student side by side
function renderOverview() {
  const sec = document.getElementById('ovSec')!;
  if (!ovTiles.length) { sec.style.display = 'none'; return; }
  sec.style.display = '';
  document.getElementById('ovT')!.textContent = t('ov.title');
  document.getElementById('ovTools')!.innerHTML = `<div class="group">${(['plan', 'rgb', 'dev', 'model'] as OvMode[]).map((m) => `<button type="button" class="chip" data-ov="${m}" aria-pressed="${ovMode === m}">${t('ov.' + m)}</button>`).join('')}</div>
    <button type="button" class="chip" id="ovLatest" aria-pressed="${ovLatest}">${t('ov.latest')}</button>`;
  document.getElementById('ovNote')!.textContent = t('ov.note.' + ovMode);
  const rows = students.map((s) => {
    const clouds = cloudsOf(s);
    const tiles = ovTiles.filter((o) => o.sid === s.id && o[ovMode] && (!ovLatest || o.k === 0) && clouds[o.k]);
    const cells = tiles.map((o) => {
      const c = clouds[o.k];
      return `<a class="ov-tile" href="${url(`student/?id=${s.id}${o.k ? '&cloud=' + o.k : ''}`)}" title="${c.caption}">
        <img src="${url(o[ovMode]!)}" alt="${c.caption}" loading="lazy">
        <span class="ov-cap">${o.k === 0 ? `<b>${t('st.final')}</b>` : ''}${c.caption}</span></a>`;
    }).join('');
    return `<div class="ov-row"><a class="ov-name" href="${url('student/?id=' + s.id)}">${label(s)}</a>
      <div class="ov-tiles">${cells || `<p class="cl-none">${t(ovMode === 'dev' || ovMode === 'model' ? 'ov.noModel' : 'ov.none')}</p>`}</div></div>`;
  }).join('');
  // latest results only: one grid across all students, so the results compare directly
  const flat = students.map((s) => {
    const o = ovTiles.find((x) => x.sid === s.id && x.k === 0);
    if (!o) return '';
    const c = cloudsOf(s)[0];
    return o[ovMode] ? `<a class="ov-tile" href="${url('student/?id=' + s.id)}" title="${c?.caption ?? ''}">
        <img src="${url(o[ovMode]!)}" alt="${label(s)}" loading="lazy">
        <span class="ov-cap"><b>${label(s)}</b>${c?.caption ?? ''}</span></a>`
      : `<div class="ov-tile ov-tile--empty"><div class="ov-blank">${t('ov.noModel')}</div><span class="ov-cap"><b>${label(s)}</b>${c?.caption ?? ''}</span></div>`;
  }).join('');
  document.getElementById('ovGrid')!.innerHTML = ovLatest ? `<div class="ov-tiles ov-tiles--flat">${flat}</div>` : rows;
  document.querySelectorAll<HTMLButtonElement>('[data-ov]').forEach((b) => b.addEventListener('click', () => { ovMode = b.dataset.ov as OvMode; renderOverview(); }));
  document.getElementById('ovLatest')!.addEventListener('click', () => { ovLatest = !ovLatest; renderOverview(); });
}
fetch(url('data/overview/overview.json')).then((r) => (r.ok ? r.json() : { tiles: [] })).then((j) => { ovTiles = j.tiles || []; renderOverview(); }).catch(() => renderOverview());

const stage = document.getElementById('stage')!;

function opt(sel: Student) {
  return students.map((s) => `<option value="${s.id}"${s.id === sel.id ? ' selected' : ''}>${s.id.toUpperCase()} · ${label(s)} · ${t('phase.' + s.phase).split(':')[0]}</option>`).join('');
}
function cloudOpt(s: Student, k: number) {
  return cloudsOf(s).map((c, i) => `<option value="${i}"${i === k ? ' selected' : ''}>${c.caption}${c.model ? ' + ' + t('layer.model').toLowerCase() : ''}</option>`).join('');
}
const cloudA = () => cloudsOf(A)[ca] ?? null, cloudB = () => cloudsOf(B)[cb] ?? null;
function renderControls() {
  document.getElementById('ttl')!.textContent = t('cmp.title');
  document.getElementById('lead')!.textContent = t('cmp.lead');
  document.getElementById('mt')!.textContent = t('st.data');
  document.getElementById('controls')!.innerHTML = `
    <label><span class="label">${t('cmp.a')}</span><select class="select" id="selA">${opt(A)}</select></label>
    ${cloudsOf(A).length > 1 ? `<label><span class="label">${t('st.cloud')} A</span><select class="select" id="cloudA">${cloudOpt(A, ca)}</select></label>` : ''}
    <label><span class="label">${t('cmp.b')}</span><select class="select" id="selB">${opt(B)}</select></label>
    ${cloudsOf(B).length > 1 ? `<label><span class="label">${t('st.cloud')} B</span><select class="select" id="cloudB">${cloudOpt(B, cb)}</select></label>` : ''}
    <button type="button" class="btn" id="p1">${t('cmp.phase1')}</button>
    <div class="group" style="display:flex;gap:6px;align-items:center">
      <button type="button" class="chip" data-mode="side" aria-pressed="${mode === 'side'}">${t('cmp.side')}</button>
      <button type="button" class="chip" data-mode="swipe" aria-pressed="${mode === 'swipe'}">${t('cmp.swipe')}</button>
    </div>
    <div class="group" style="display:flex;gap:6px;align-items:center"><span class="label">${t('cmp.colour')}</span>
      <button type="button" class="chip" data-col="rgb" aria-pressed="${colour === 'rgb'}">${t('layer.rgb')}</button>
      <button type="button" class="chip" data-col="ab" aria-pressed="${colour === 'ab'}">${t('cmp.ab')}</button>
      <button type="button" class="chip" data-col="height" aria-pressed="${colour === 'height'}">${t('cmp.height')}</button>
      <button type="button" class="chip" data-col="dev" aria-pressed="${colour === 'dev'}"${anyModel() ? '' : ' disabled'}>${t('layer.deviation')}</button>
    </div>
    <div class="group" style="display:flex;gap:6px;align-items:center">
      <button type="button" class="chip" id="modelTg" aria-pressed="${showModel && anyModel()}"${anyModel() ? '' : ' disabled'}>${t('layer.model')}${anyModel() ? '' : ` <span class="chip-note">${t('nodata')}</span>`}</button>
    </div>
    <div class="range"><span class="label">${t('st.section')}</span>
      <input type="range" min="0" max="100" value="${section}" id="section" aria-label="${t('st.section')}">
      <span class="data" id="sectionVal">${sectionText()}</span>
    </div>`;
  const range = document.getElementById('section') as HTMLInputElement;
  range.addEventListener('input', () => { section = Number(range.value); applySection(); document.getElementById('sectionVal')!.textContent = sectionText(); });
  (document.getElementById('selA') as HTMLSelectElement).addEventListener('change', (e) => { A = byId((e.target as HTMLSelectElement).value)!; ca = 0; reload(); });
  (document.getElementById('selB') as HTMLSelectElement).addEventListener('change', (e) => { B = byId((e.target as HTMLSelectElement).value)!; cb = 0; reload(); });
  document.getElementById('cloudA')?.addEventListener('change', (e) => { ca = Number((e.target as HTMLSelectElement).value); reload(); });
  document.getElementById('cloudB')?.addEventListener('change', (e) => { cb = Number((e.target as HTMLSelectElement).value); reload(); });
  document.getElementById('modelTg')!.addEventListener('click', () => { showModel = !showModel; applyModels(); renderControls(); syncUrl(); });
  document.getElementById('p1')!.addEventListener('click', () => { A = p1a; B = p1b; ca = 0; cb = 0; reload(); });
  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.addEventListener('click', () => { mode = b.dataset.mode as typeof mode; applyMode(); renderControls(); syncUrl(); }));
  document.querySelectorAll<HTMLButtonElement>('[data-col]').forEach((b) => b.addEventListener('click', () => { colour = b.dataset.col as typeof colour; applyColour(); renderControls(); }));
}

function tag(s: Student, letter: string, col: string) {
  const c = cloudsOf(s)[letter === 'A' ? ca : cb];
  return `<div class="cmp-tag"><i style="background:${col}"></i>${letter} · ${label(s)}${c ? ' · ' + c.caption : ' · ' + deviceLabel(s)}</div>`;
}
const anyModel = () => !!(cloudA()?.model || cloudB()?.model);
function applyModels() {
  // model drawn over its cloud when switched on (and always when a side has no cloud)
  va?.setModelVisible(showModel || !cloudA(), cloudA() ? 0.25 : 0.55);
  vb?.setModelVisible(showModel || !cloudB(), cloudB() ? 0.25 : 0.55);
}

// No published point cloud on either side: say so instead of showing two empty viewers.
function noCloudNotice() {
  const pub = (s: Student) => !!s.files.pointcloud && s.consent_location_publication;
  const el = document.getElementById('noCloud')!;
  const none = !pub(A) && !pub(B);
  el.style.display = none ? '' : 'none';
  el.textContent = t('cmp.noCloud');
  stage.style.display = none ? 'none' : '';
  document.getElementById('handle')!.style.display = none ? 'none' : '';
}

function renderMetrics() {
  noCloudNotice();
  const row = (k: string, a: string, b: string, d = '') => `<tr><td>${k}</td><td class="num">${a}</td><td class="num">${b}</td><td class="num">${d}</td></tr>`;
  const dn = (x: number | null, y: number | null, digits = 1, unit = '') => (x === null || y === null ? '—' : `${y - x >= 0 ? '+' : ''}${num(y - x, digits)}${unit}`);
  const v = (x: number | null, unit: string, digits = 1) => (x === null ? '—' : `${num(x, digits)}${unit}`);
  const iv = (x: number | null) => (x === null ? '—' : int(x));
  const ma = A.metrics, mb = B.metrics;
  document.getElementById('metrics')!.innerHTML = `
    <div style="display:flex;gap:8px;margin-bottom:10px">${A.demo || B.demo ? `<span class="badge badge--demo">${t('demo.tag')}</span>` : ''}</div>
    <table class="tbl"><thead><tr><th>${t('cmp.metric')}</th><th class="num">A · ${label(A)}</th><th class="num">B · ${label(B)}</th><th class="num">B − A</th></tr></thead><tbody>
      ${row(t('m.points'), iv(ma.points), iv(mb.points), ma.points === null || mb.points === null ? '—' : `${mb.points - ma.points >= 0 ? '+' : ''}${int(mb.points - ma.points)}`)}
      ${row(t('m.median'), v(ma.median_dev_cm, ' cm', 2), v(mb.median_dev_cm, ' cm', 2), dn(ma.median_dev_cm, mb.median_dev_cm, 2, ' cm'))}
      ${row(t('m.within'), v(ma.within_5cm_pct, ' %'), v(mb.within_5cm_pct, ' %'), dn(ma.within_5cm_pct, mb.within_5cm_pct, 1, ' %'))}
      ${row(t('m.scale'), v(ma.scale_err_cm, ' cm'), v(mb.scale_err_cm, ' cm'), dn(ma.scale_err_cm, mb.scale_err_cm, 1, ' cm'))}
      ${row(t('m.step'), String(A.reached_step).padStart(2, '0') + ' / 09', String(B.reached_step).padStart(2, '0') + ' / 09')}
      ${row(t('m.device'), deviceLabel(A), deviceLabel(B))}
      ${row(t('m.app'), appLabel(A), appLabel(B))}
      ${row(t('m.phase'), t('phase.' + A.phase), t('phase.' + B.phase))}
      ${row(t('m.location'), locName(A), locName(B))}
    </tbody></table>
    <p style="margin-top:14px;display:flex;gap:12px;flex-wrap:wrap">
      <a class="btn btn--ghost" href="${url('student/?id=' + A.id)}">A · ${label(A)} →</a>
      <a class="btn btn--ghost" href="${url('student/?id=' + B.id)}">B · ${label(B)} →</a>
    </p>`;
}

function sectionZ() { return section >= 100 ? null : zRange[0] + (section / 100) * (zRange[1] - zRange[0]); }
function sectionText() { const z = sectionZ(); return z === null ? t('st.off') : `+${num(z, 2)} m`; }
function applySection() { const z = sectionZ(); va?.setSectionZ(z); vb?.setSectionZ(z); }

function applyMode() {
  stage.classList.toggle('swipe', mode === 'swipe');
  stage.style.setProperty('--split', `${split}%`);
  requestAnimationFrame(() => { va?.resize(); vb?.resize(); });
}
function applyColour() {
  if (colour === 'dev') {  // deviation from the side's own generalised model; a side without a model keeps captured colours
    va?.setColor(cloudA()?.model ? 'deviation' : va.hasRgb() ? 'rgb' : 'height');
    vb?.setColor(cloudB()?.model ? 'deviation' : vb.hasRgb() ? 'rgb' : 'height');
  } else if (colour === 'ab') { va?.setColor('flat', '#FF5A1F'); vb?.setColor('flat', '#E4E6E1'); }
  else if (colour === 'rgb') { va?.setColor(va.hasRgb() ? 'rgb' : 'height'); vb?.setColor(vb.hasRgb() ? 'rgb' : 'height'); }
  else { va?.setColor('height'); vb?.setColor('height'); }
}
function syncUrl() {
  const p = new URLSearchParams({ a: A.id, b: B.id });
  if (ca) p.set('ca', String(ca));
  if (cb) p.set('cb', String(cb));
  if (showModel) p.set('model', '1');
  if (mode === 'swipe') p.set('mode', 'swipe');
  history.replaceState(null, '', `?${p}`);
}

async function load(v: Viewer, s: Student, k: number) {
  const c = cloudsOf(s)[k];
  if (c) {
    await v.loadCloud(url(c.file), c.count);
    if (c.model) await v.loadModel(url(c.model));
  } else if (s.files.model_json) await v.loadModel(url(s.files.model_json));
}

async function reload() {
  va?.dispose(); vb?.dispose();
  const ea = document.getElementById('va')!, eb = document.getElementById('vb')!;
  ea.innerHTML = tag(A, 'A', '#FF5A1F');
  eb.innerHTML = tag(B, 'B', '#E4E6E1');
  va = new Viewer(ea); vb = new Viewer(eb);
  const a = va, b = vb;
  a.onCamera = () => b.copyCameraFrom(a);
  b.onCamera = () => a.copyCameraFrom(b);
  a.onStart = b.onStart = () => { a.pauseAuto(); b.pauseAuto(); };
  renderControls();
  renderMetrics();
  syncUrl();
  if (ca >= cloudsOf(A).length) ca = 0;
  if (cb >= cloudsOf(B).length) cb = 0;
  try { await Promise.all([load(a, A, ca), load(b, B, cb)]); } catch (e) { console.error(e); }
  // both captures centred on the origin, so the shared camera looks at the middle of each model
  a.centreXY(); b.centreXY();
  if (colour === 'dev' && !anyModel()) colour = 'rgb';
  applyModels();
  applyColour();
  a.bounds.union(b.bounds);
  if (!a.bounds.isEmpty()) zRange = [a.bounds.min.z, a.bounds.max.z];
  a.fit();
  b.copyCameraFrom(a);
  applySection();
  if (motionOn()) { const z = sectionZ(); a.sweepZ(z); b.sweepZ(z); }
  a.setAutoRotate(motionOn());
  const sv = document.getElementById('sectionVal');
  if (sv) sv.textContent = sectionText();
  applyColour();
  applyMode();
}

// swipe handle
const handle = document.getElementById('handle')!;
let dragging = false;
const setSplit = (clientX: number) => {
  const r = stage.getBoundingClientRect();
  split = Math.min(98, Math.max(2, ((clientX - r.left) / r.width) * 100));
  stage.style.setProperty('--split', `${split}%`);
  handle.setAttribute('aria-valuenow', String(Math.round(split)));
};
handle.addEventListener('pointerdown', (e) => { dragging = true; handle.setPointerCapture(e.pointerId); });
handle.addEventListener('pointermove', (e) => { if (dragging) setSplit(e.clientX); });
handle.addEventListener('pointerup', () => { dragging = false; });
handle.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    split = Math.min(98, Math.max(2, split + (e.key === 'ArrowLeft' ? -5 : 5)));
    stage.style.setProperty('--split', `${split}%`);
  }
});

onMotion((on) => va?.setAutoRotate(on));
reload();
onLang(() => {
  renderControls();
  renderMetrics();
  renderOverview();
  document.getElementById('va')!.querySelector('.cmp-tag')!.outerHTML = tag(A, 'A', '#FF5A1F');
  document.getElementById('vb')!.querySelector('.cmp-tag')!.outerHTML = tag(B, 'B', '#E4E6E1');
});
