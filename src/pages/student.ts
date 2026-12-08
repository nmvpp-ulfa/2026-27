// "/student/?id=..&cloud=k" one page per student: latest result and other attempts in the viewer, per-cloud details,
// measurements, exercises, outputs and the 3D print.
import '../styles/base.css';
import '../styles/pages.css';
import { mountChrome } from '../lib/chrome';
import { lang, num, int, onLang, t } from '../lib/i18n';
import { byId, cloudDetail, label, locName, print3dOf, rich, students, textOf, url, type CloudDetail, type Exercise, type Measurement, type Student } from '../lib/data';
import { avatarSvg } from '../lib/avatar';
import { appLabel, deviceLabel, stepsBar } from '../lib/cards';
import { Viewer, type MeasureResult } from '../three/viewer';
import { motionOn, onMotion } from '../lib/motion';

mountChrome('student');
const main = document.getElementById('main')!;
const id = new URLSearchParams(location.search).get('id') || students[0]?.id || null;
const st = byId(id);
const fmtM = (m: number) => `${num(m, 2)} m`;

let viewer: Viewer | null = null;
const layers = { cloud: true, rgb: true, model: false, deviation: false, mesh: false };
let measuring = false;
let section = 100; // default: whole cloud, no cutaway (100 = off); the slider cuts from the far end of each axis
// index into cloudList(): 0 = latest result (main cloud with its generalised model); ?cloud=k opens another one
let activeCloud = Math.max(0, Number(new URLSearchParams(location.search).get('cloud')) || 0);
const axes = { x: false, y: false, z: false }; // axes the one section slider moves (any combination, none = no section)
const anyAxis = () => axes.x || axes.y || axes.z;
const myMeasures: number[] = [];

// Textured meshes, photos and videos show the place itself: only with consent for the location.
const media = (s: Student) => s.consent_location_publication;
const meshOf = (s: Student) => (media(s) ? s.files.mesh || [...(s.exercises ?? [])].reverse().find((e) => e.mesh)?.mesh || null : null);
const L = (o: any, k: string) => (lang() === 'sl' ? o?.[k + '_sl'] : o?.[k + '_en']) ?? o?.[k + '_sl'];
const fmtDate = (iso?: string | null) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return lang() === 'sl' ? `${d}. ${m}. ${y}` : new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};
const cmv = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${num(v)} cm`);
const pad2 = (n: number) => String(n).padStart(2, '0');

function exerciseCard(s: Student, e: Exercise) {
  const steps = Array.from({ length: 9 }, (_, k) => `<i class="${e.steps.includes(k + 1) ? 'on' : ''}" title="${pad2(k + 1)}"></i>`).join('');
  const sum = (L(e, 'summary') as string[] | undefined) ?? [];
  const imgs = media(s) ? e.images : [];
  const vids = media(s) ? [...(e.videos ?? []), ...(e.video ? [{ file: e.video }] : [])] : [];
  return `<article class="ex" id="ex${e.n}">
    <header class="ex-head">
      <span class="ex-n">${pad2(e.n)}</span>
      <div class="ex-meta">
        <span class="label">${t('st.ex')} ${pad2(e.n)}${e.date ? ' · ' + e.date : ''}</span>
        ${L(e, 'title') ? `<b>${rich(L(e, 'title'))}</b>` : ''}
      </div>
      <div class="ex-steps"><span class="label">${t('st.steps')}</span><div class="steps-bar">${steps}</div></div>
    </header>
    ${sum.length ? `<ul class="ex-sum">${sum.map((x) => `<li>${rich(x)}</li>`).join('')}</ul>` : ''}
    ${vids.length ? `<div class="ex-videos${vids.length === 1 ? ' one' : ''}">${vids.map((v: any) => `<figure class="ex-vid"><video controls preload="none" playsinline${v.poster ? ` poster="${url(v.poster)}"` : ''} src="${url(v.file)}"></video>${L(v, 'caption') ? `<figcaption class="label">${rich(L(v, 'caption'))}</figcaption>` : ''}</figure>`).join('')}</div>` : ''}
    ${imgs.length ? `<div class="ex-gallery">${imgs.map((im, k) => `<button type="button" class="ex-img" data-ex="${e.n}" data-k="${k}" title="${rich(L(im, 'caption') || '')}"><img src="${url(im.file)}" alt="${rich(L(im, 'caption') || t('st.ex') + ' ' + e.n)}" loading="lazy">${L(im, 'caption') ? `<span class="ex-cap">${rich(L(im, 'caption'))}</span>` : ''}</button>`).join('')}</div>` : ''}
    <div class="ex-actions">
      ${media(s) && e.mesh ? `<button type="button" class="btn btn--sm" data-mesh="${e.mesh}">${t('st.open3d')}</button>` : ''}
      ${e.sheet ? `<a class="btn btn--sm btn--ghost" href="${url(e.sheet)}" target="_blank" rel="noopener">${t('st.workmap')} ↗</a>` : ''}
    </div>
  </article>`;
}

function demoBadge(s: Student) { return s.demo ? `<span class="badge badge--demo">${t('demo.tag')}</span>` : ''; }

function chip(key: string, pressed: boolean, disabled = false) {
  return `<button type="button" class="chip" data-layer="${key}" aria-pressed="${pressed}"${disabled ? ' disabled' : ''}>${t('layer.' + key)}${disabled ? ` <span class="chip-note">${t('nodata')}</span>` : ''}</button>`;
}

interface CloudRef { file: string; count: number; rgb: boolean; caption: string; model: string | null }
function cloudList(s: Student): CloudRef[] {
  if (!s.files.pointcloud) return [];
  const main = { file: s.files.pointcloud, count: s.files.pointcloud_count, rgb: !!s.files.pointcloud_rgb, caption: L(s.files, 'pointcloud_caption') || t('layer.cloud'), model: s.files.model_json };
  return [main, ...(s.files.clouds_extra || []).map((c) => ({ file: c.file, count: c.count, rgb: c.rgb !== false, caption: L(c, 'caption'), model: c.model_json ?? null }))];
}

function measTable(ms: Measurement[]) {
  const rows = ms.map((m) => {
    const ref = m.tape_cm ?? m.model_cm ?? null;
    const d = ref === null || m.cloud_cm === null || m.cloud_cm === undefined ? null : Math.round((m.cloud_cm - ref) * 10) / 10;
    return `<tr><td>${t('el.' + m.element)}</td><td class="num">${cmv(m.tape_cm)}</td><td class="num">${cmv(m.cloud_cm)}</td><td class="num">${cmv(m.model_cm)}</td><td class="num${d !== null && Math.abs(d) > 3 ? ' warn' : ''}">${d === null ? '—' : (d >= 0 ? '+' : '') + num(d) + ' cm'}</td></tr>`;
  }).join('');
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('el.element')}</th><th class="num">${t('el.tape')}</th><th class="num">${t('el.cloud')}</th><th class="num">${t('el.model')}</th><th class="num">${t('el.diff')}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

const attemptBadge = (k: number) => (k === 0 ? `<span class="badge badge--final">${t('st.final')}</span>` : `<span class="badge">${t('st.attempt')} ${pad2(k)}</span>`);

// first row: the latest result (main cloud with its generalised model); the other attempts below it
function cloudPicker(s: Student, clouds: CloudRef[]) {
  if (!clouds.length) return '';
  const fin = clouds[0];
  const d = cloudDetail(s, fin.file);
  const meta = [fmtDate(d?.date), L(d, 'device') || ''].filter(Boolean).join(' · ');
  return `<div class="cloud-pick">
    <div class="cp-row">
      <span class="label label--signal">${t('st.final')}</span>
      <button type="button" class="cp-final" data-cloud="0" aria-pressed="${activeCloud === 0}">
        <b>${rich(fin.caption)}</b>
        <span class="cp-meta">${fin.model ? `<span class="cp-tag">+ ${t('layer.model')}</span>` : ''}${meta ? `<span>${rich(meta)}</span>` : ''}</span>
      </button>
    </div>
    ${clouds.length > 1 ? `<div class="cp-row">
      <span class="label">${t('st.others')}</span>
      <div class="cp-chips">${clouds.slice(1).map((c, i) => `<button type="button" class="chip" data-cloud="${i + 1}" aria-pressed="${activeCloud === i + 1}">${rich(c.caption)}${c.model ? ` <span class="chip-note">+ ${t('st.modelShort')}</span>` : ''}</button>`).join('')}</div>
    </div>` : ''}
  </div>`;
}

// section 03: what the logs and the submitted files say about one cloud and its generalised model
function cloudCard(s: Student, c: CloudRef, k: number) {
  const shown = k === activeCloud;
  return `<article class="cl${k === 0 ? ' cl--final' : ''}" id="cloud${k}">
    <header class="cl-head">
      ${attemptBadge(k)}
      <b>${rich(c.caption)}</b>
      <button type="button" class="btn btn--sm${shown ? '' : ' btn--ghost'}" data-show-cloud="${k}"${shown ? ' aria-current="true"' : ''}>${shown ? t('st.shown') : t('st.showInViewer')}</button>
    </header>
    ${cloudBody(s, c, k)}
  </article>`;
}

// section 01: always describes what is shown in the main viewer; the other sections are the process
function selectedDesc(s: Student, c: CloudRef, k: number) {
  return `<div class="sel-desc${k === 0 ? ' sel-desc--final' : ''}">
    <header class="cl-head">${attemptBadge(k)}<b>${rich(c.caption)}</b><span class="label label--signal">${t('st.inViewerNow')}</span></header>
    ${cloudBody(s, c, k)}
    <p class="sel-project"><span class="label">${t('st.project')}</span> ${rich(textOf(s))}</p>
  </div>`;
}

function cloudBody(s: Student, c: CloudRef, k: number) {
  const d: CloudDetail = cloudDetail(s, c.file) || {};
  const isMain = k === 0;
  const met = isMain ? { median_dev_cm: s.metrics.median_dev_cm, within_5cm_pct: s.metrics.within_5cm_pct } : d.metrics;
  const pts = d.points ?? (isMain ? s.metrics.points : null);
  const rows = ([
    [t('ci.date'), fmtDate(d.date)],
    [t('ci.processed'), fmtDate(d.processed)],
    [t('m.device'), L(d, 'device') || ''],
    [t('m.app'), d.app || ''],
    [t('ci.points'), pts ? int(pts) : ''],
    [t('ci.web'), int(c.count)],
    [t('ci.spacing'), d.spacing_cm ? `≈ ${num(d.spacing_cm)} cm` : ''],
  ] as [string, string][]).filter((r) => r[1]);
  const list = (a: string[]) => `<ul class="ex-sum">${a.map((x) => `<li>${rich(x)}</li>`).join('')}</ul>`;
  const desc = (L(d, 'desc') as string[] | undefined) ?? [];
  const model = (L(d, 'model') as string[] | undefined) ?? [];
  const issues = (L(d, 'issues') as string[] | undefined) ?? [];
  const hasMet = !!met && (met.median_dev_cm !== null || met.within_5cm_pct !== null);
  const note = L(met, 'note');
  return `<div class="cl-body">
      <div class="cl-side">
        ${rows.length ? `<dl class="kv">${rows.map(([a, b]) => `<dt>${a}</dt><dd>${rich(b)}</dd>`).join('')}</dl>` : ''}
        ${hasMet ? `<div class="metrics cl-metrics">
          <div class="metric"><span class="label">${t('m.median')}</span><span class="v">${met!.median_dev_cm === null ? '—' : num(met!.median_dev_cm, 2) + '<small>cm</small>'}</span></div>
          <div class="metric"><span class="label">${t('m.within')}</span><span class="v">${met!.within_5cm_pct === null ? '—' : num(met!.within_5cm_pct) + '<small>%</small>'}</span></div>
        </div><p class="label cl-note">${t('ci.fromLog')}${note ? ', ' + rich(note) : ''}</p>` : ''}
      </div>
      <div class="cl-text">
        ${desc.length ? `<div class="label">${t('ci.process')}</div>${list(desc)}` : ''}
        <div class="label">${t('ci.model')}${c.model ? ` <span class="cp-tag">${t('ci.inViewer')}</span>` : ''}</div>
        ${model.length ? list(model) : `<p class="cl-none">${c.model ? t('ci.modelNoText') : t('ci.noModel')}</p>`}
        ${issues.length ? `<div class="label">${t('ci.issues')}</div>${list(issues)}` : ''}
      </div>
    </div>`;
}

// section 09: the model for the 3D print (state, scale and size from the student's files; photos of the print later)
function print3dSection(s: Student) {
  const p = print3dOf(s);
  const status = p?.status ?? 'none';
  const text = (L(p, 'text') as string[] | undefined) ?? [];
  const imgs = p?.images ?? [];
  return `<section class="sec wide">
    <div class="sec-head"><span class="label"><b>09</b>${t('st.print3d')}</span></div>
    <div class="p3">
      <div class="p3-state"><span class="badge badge--p3-${status}">${t('p3.' + status)}</span>${p?.date ? `<span class="label">${fmtDate(p.date)}</span>` : ''}</div>
      ${text.length ? `<ul class="ex-sum">${text.map((x) => `<li>${rich(x)}</li>`).join('')}</ul>` : `<p class="cl-none">${t('p3.noneText')}</p>`}
      ${imgs.length ? `<div class="p3-gallery">${imgs.map((im) => `<figure class="p3-img"><img src="${url(im.file)}" alt="${rich(L(im, 'caption') || t('st.print3d'))}" loading="lazy">${L(im, 'caption') ? `<figcaption class="label">${rich(L(im, 'caption'))}</figcaption>` : ''}</figure>`).join('')}</div>` : ''}
      <p class="p3-plan">${t('p3.plan')}</p>
    </div>
  </section>`;
}

function renderPage(s: Student) {
  const hasCloud = !!s.files.pointcloud && s.consent_location_publication;
  const clouds = hasCloud ? cloudList(s) : [];
  if (activeCloud >= clouds.length) activeCloud = 0;
  const noModel = clouds.length ? !clouds[activeCloud]?.model : !s.files.model_json; // model and deviation belong to the shown cloud
  const i = students.indexOf(s);
  const prev = students[(i - 1 + students.length) % students.length];
  const next = students[(i + 1) % students.length];
  const other = students.find((o) => o.id !== s.id && o.phase === s.phase && o.lidar !== s.lidar) || next;
  // measurements per cloud: the latest result first, then every attempt whose log gives a table
  const measBlocks: { c: CloudRef; k: number; ms: Measurement[]; earlier?: string }[] = clouds.map((c, k) => ({ c, k, ms: k === 0 ? s.measurements : (cloudDetail(s, c.file)?.measurements ?? []) }));
  const measShown = measBlocks.filter((b) => b.k === 0 || b.ms.length);
  const measSkipped = measBlocks.length - measShown.length;
  // an earlier table of the latest result (replaced by a newer log) stays on the page right below the current one
  const d0 = clouds.length ? cloudDetail(s, clouds[0].file) : null;
  if (d0?.measurements_earlier?.length) measShown.splice(1, 0, { c: clouds[0], k: 0, ms: d0.measurements_earlier, earlier: L(d0, 'measurements_earlier_note') || '' });

  main.innerHTML = `<div class="wrap">
    <div class="st-head">
      ${avatarSvg(s.avatar_seed, 'avatar avatar--lg')}
      <div>
        <a class="backlink" href="${url('explore/')}">← ${t('nav.atlas')}</a>
        <h1>${label(s)}</h1>
        <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><span class="label">${s.id.toUpperCase()}</span>${demoBadge(s)}</div>
      </div>
      <dl class="kv">
        <dt>${t('m.phase')}</dt><dd>${t('phase.' + s.phase)}</dd>
        <dt>${t('m.location')}</dt><dd>${locName(s)}</dd>
        <dt>${t('m.device')}</dt><dd>${deviceLabel(s)}</dd>
        <dt>${t('m.app')}</dt><dd>${appLabel(s)}</dd>
        <dt>${t('m.status')}</dt><dd class="live">${t('status.' + s.status)}</dd>
        <dt>${t('m.step')}</dt><dd>${pad2(s.reached_step)} / 09</dd>
      </dl>
    </div>

    ${cloudPicker(s, clouds)}
    <div class="viewer-tools">
      <div class="group"><span class="label">${t('st.layers')}</span>
        ${chip('cloud', hasCloud && layers.cloud, !hasCloud)}
        ${chip('rgb', hasCloud && layers.rgb, !hasCloud || !clouds[activeCloud]?.rgb)}
        ${chip('splat', false, !s.files.splat)}
        ${chip('mesh', layers.mesh, !meshOf(s))}
        ${chip('model', !hasCloud || layers.model, noModel)}
        ${chip('deviation', hasCloud && layers.deviation, !hasCloud || noModel)}
      </div>
      <div class="group range"><span class="label">${t('st.section')}</span>
        <span class="axis-chips" role="group" aria-label="${t('st.axes')}">${(['x', 'y', 'z'] as const).map((a) => `<button type="button" class="chip chip--axis" data-axis="${a}" aria-pressed="${axes[a]}" title="${t('st.axis')} ${a.toUpperCase()}">${a.toUpperCase()}</button>`).join('')}</span>
        <input type="range" min="0" max="100" value="${section}" id="section" aria-label="${t('st.section')}"${anyAxis() ? '' : ' disabled'}>
        <span class="data section-val" id="sectionVal"></span>
      </div>
      <div class="group">
        <button type="button" class="chip" id="measure" aria-pressed="${measuring}">${t('st.measure')}</button>
        <button type="button" class="chip" id="clear">${t('st.clear')}</button>
        <span class="label" id="mhint">${measuring ? t('st.measureHint') : ''}</span>
      </div>
      <div class="group legend dev-legend" id="devLegend" style="display:${layers.deviation ? 'flex' : 'none'}">
        <span class="label">${t('dev.legend')}</span><span class="data">0</span><span class="bar"></span><span class="data">5 cm</span>
      </div>
    </div>
    <div class="viewer-wrap">
      <div class="viewer st-viewer" id="viewer"><div class="viewer-poster">${lang() === 'sl' ? 'Nalaganje' : 'Loading'}</div></div>
      <nav class="viewer-nav" aria-label="${t('st.prev')} / ${t('st.next')}">
        <a href="${url('student/?id=' + prev.id)}" title="${t('st.prev')}: ${label(prev)}">← <span>${label(prev)}</span></a>
        <a href="${url('student/?id=' + next.id)}" title="${t('st.next')}: ${label(next)}"><span>${label(next)}</span> →</a>
      </nav>
    </div>
    ${hasCloud ? '' : `<p class="notice" style="margin-top:12px">${t('st.noConsentLoc')}</p>`}

    <div class="st-grid">
      <section class="sec${clouds.length ? ' wide' : ''}">
        <div class="sec-head"><span class="label"><b>01</b>${t('st.desc')}</span></div>
        ${clouds.length ? selectedDesc(s, clouds[activeCloud], activeCloud) : `<p>${rich(textOf(s))}</p>`}
      </section>
      <section class="sec wide">
        <div class="sec-head"><span class="label"><b>02</b>${t('st.exercises')}</span></div>
        ${s.exercises?.length ? `<div class="ex-list">${s.exercises.map((e) => exerciseCard(s, e)).join('')}</div>` : `<p class="notice">${t('st.noEx')}</p>`}
      </section>
      ${clouds.length ? `<section class="sec wide">
        <div class="sec-head"><span class="label"><b>03</b>${t('st.clouds')} ${demoBadge(s)}</span></div>
        <div class="cl-list">${clouds.map((c, k) => cloudCard(s, c, k)).join('')}</div>
      </section>` : `<section class="sec">
        <div class="sec-head"><span class="label"><b>03</b>${t('st.data')} ${demoBadge(s)}</span></div>
        <div class="metrics">
          <div class="metric"><span class="label">${t('m.points')}</span><span class="v">${s.metrics.points === null ? '—' : int(s.metrics.points)}</span></div>
          <div class="metric"><span class="label">${t('m.median')}</span><span class="v">${s.metrics.median_dev_cm === null ? '—' : num(s.metrics.median_dev_cm, 2) + '<small>cm</small>'}</span></div>
          <div class="metric"><span class="label">${t('m.within')}</span><span class="v">${s.metrics.within_5cm_pct === null ? '—' : num(s.metrics.within_5cm_pct) + '<small>%</small>'}</span></div>
          <div class="metric"><span class="label">${t('m.scale')}</span><span class="v">${s.metrics.scale_err_cm === null ? '—' : (s.metrics.scale_err_cm >= 0 ? '+' : '') + num(s.metrics.scale_err_cm) + '<small>cm</small>'}</span></div>
        </div>
      </section>`}
      <section class="sec${clouds.length ? ' wide' : ''}">
        <div class="sec-head"><span class="label"><b>04</b>${t('st.measurements')} ${demoBadge(s)}</span></div>
        ${clouds.length ? `<div class="meas-list">${measShown.map(({ c, k, ms, earlier }) => `<div class="meas-block${k === 0 && earlier === undefined ? ' meas-block--final' : ''}">
          <div class="meas-head">${earlier !== undefined ? `<span class="badge">${t('st.measEarlier')}</span>` : attemptBadge(k)}<b>${rich(c.caption)}${earlier ? ` <span class="label">${rich(earlier)}</span>` : ''}</b></div>
          ${ms.length ? measTable(ms) : `<p class="cl-none">${t('st.noMeas')}</p>`}
        </div>`).join('')}</div>
        ${measSkipped ? `<p class="label" style="margin-top:10px">${t('st.measSkipped')}</p>` : ''}`
        : (s.measurements.length ? measTable(s.measurements) : `<p class="notice">${t('notStated')}</p>`)}
        <p class="label" style="margin-top:8px">${t('el.diffNote')}</p>
        <div style="margin-top:16px"><span class="label">${t('st.yourMeas')}</span><ol class="data" id="myMeas" style="margin:6px 0 0;padding-left:20px"></ol></div>
      </section>
      <section class="sec">
        <div class="sec-head"><span class="label"><b>05</b>${t('st.attempts')}</span></div>
        <div class="label" style="margin-bottom:6px">${t('st.ai')}</div>
        ${s.ai_models.length ? s.ai_models.map((m) => `<div class="ai-row"><span>${m.name}</span>${stepsBar(m.reached_step)}<span class="label">${t('st.upto')} ${pad2(m.reached_step)}</span></div>`).join('') : `<p class="data" style="color:var(--fg-3)">${t('notStated')}</p>`}
        ${s.worklog.length ? `<div class="label" style="margin:18px 0 6px">${t('st.worklog')}</div>
        <dl class="kv">${s.worklog.map((w) => `<dt>${rich(w.date)}</dt><dd>${rich(lang() === 'sl' ? w.text_sl : w.text_en)}</dd>`).join('')}</dl>` : ''}
      </section>
      <section class="sec wide">
        <div class="sec-head"><span class="label"><b>06</b>${t('st.sheets')}</span></div>
        ${s.files.sheets.length ? '' : `<p class="notice">${t('st.notPublished')}</p>`}<div class="sheets">${s.files.sheets.map((sh) => `<div class="sheet"><span class="label">${t('st.week')} ${pad2(sh.week)}</span><div class="bar"></div><span class="badge badge--missing">${sh.file ? 'PDF' : t('st.missing')}</span></div>`).join('')}</div>
      </section>
      <section class="sec">
        <div class="sec-head"><span class="label"><b>07</b>${t('st.outputs')}</span></div>
        ${s.files.downloads.length ? '' : `<p class="notice">${t('st.notPublished')}</p>`}<div class="downloads">${s.files.downloads.map((d) => d.file
          ? `<a class="dl-row" href="${url(d.file)}" download><span>${d.type}</span><span class="label label--signal">↓</span></a>`
          : `<div class="dl-row"><span>${d.type}</span><span class="badge badge--missing">${t('st.missing')}</span></div>`).join('')}</div>
      </section>
      <section class="sec">
        <div class="sec-head"><span class="label"><b>08</b>${t('st.exhibition')}</span></div>
        <dl class="kv">
          <dt>${t('st.selected')}</dt><dd>${s.exhibition.selected === null ? rich('[vnesi]') : s.exhibition.selected ? 'DA' : 'NE'}</dd>
          <dt>${t('st.print')}</dt><dd>${rich(s.exhibition.print ?? '[vnesi]')}</dd>
        </dl>
      </section>
      ${print3dSection(s)}
    </div>

    <nav class="st-nav">
      <a class="btn btn--ghost" href="${url('student/?id=' + prev.id)}">← ${t('st.prev')}: ${label(prev)}</a>
      <a class="btn" href="${url(`compare/?a=${s.id}&b=${other.id}`)}">${t('st.compareWith')}: ${label(s)} / ${label(other)}</a>
      <a class="btn btn--ghost" href="${url('student/?id=' + next.id)}">${t('st.next')}: ${label(next)} →</a>
    </nav>
  </div>`;
  document.title = `NMVPP · ${label(s)}`;
  bindTools(s, hasCloud);
  renderMyMeasures();
}

function sectionText() {
  const i = viewer?.sectionInfo();
  if (!i) return t('st.off');
  const parts = (['x', 'y', 'z'] as const).filter((k) => i[k] !== null).map((k) => `${k} ${num(i[k]!, 2)}`);
  return parts.length ? `${parts.join(' · ')} m` : t('st.off');
}
const sectionT = () => (section >= 100 ? null : section / 100);

function applyLayers(hasCloud: boolean) {
  if (!viewer) return;
  viewer.setCloudVisible(hasCloud && layers.cloud);
  viewer.setModelVisible(!hasCloud || layers.model, hasCloud && layers.cloud ? 0.25 : 0.55);
  viewer.setColor(layers.deviation ? 'deviation' : layers.rgb && viewer.hasRgb() ? 'rgb' : 'height');
  viewer.setMeshVisible(layers.mesh);
}

// load another cloud of the student (with its model) into the viewer; the page keeps its scroll position
async function selectCloud(s: Student, k: number, toViewer = false) {
  const c = cloudList(s)[k];
  if (!viewer || !c) return;
  if (toViewer) document.getElementById('viewer')!.scrollIntoView({ behavior: motionOn() ? 'smooth' : 'auto', block: 'center' });
  if (k === activeCloud) return;
  document.querySelectorAll<HTMLButtonElement>('[data-cloud], [data-show-cloud]').forEach((x) => { x.disabled = true; });
  try {
    await viewer.replaceCloud(url(c.file), c.count, c.model ? url(c.model) : null);
    activeCloud = k;
    layers.cloud = true;
    if (!c.model) { layers.model = false; layers.deviation = false; }
    layers.rgb = c.rgb && !layers.deviation; // captured colours whenever the cloud has them
  } catch (e) { console.error(e); }
  const q = new URLSearchParams(location.search);
  if (activeCloud) q.set('cloud', String(activeCloud)); else q.delete('cloud');
  history.replaceState(null, '', `${location.pathname}?${q}`);
  myMeasures.length = 0;
  const y = window.scrollY;
  renderPage(s); // refresh chip and card states; the viewer itself is kept
  window.scrollTo(0, y);
  applyLayers(!!s.files.pointcloud && s.consent_location_publication);
  viewer.setSection(sectionT());
  const sv = document.getElementById('sectionVal');
  if (sv) sv.textContent = sectionText();
}

function bindTools(s: Student, hasCloud: boolean) {
  const vEl = document.getElementById('viewer')!;
  if (viewer) {
    // re-render after a language switch or a cloud change: keep the 3D viewer, move it into the new container
    vEl.innerHTML = '';
    vEl.appendChild(viewer.renderer.domElement);
    viewer.el = vEl;
    viewer.refreshLabels(fmtM);
  }
  document.querySelectorAll<HTMLButtonElement>('[data-layer]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.layer as keyof typeof layers;
    if (!(k in layers)) return;
    layers[k] = !layers[k];
    if (k === 'deviation' && layers.deviation) { layers.cloud = true; layers.rgb = false; }
    if (k === 'rgb' && layers.rgb) { layers.cloud = true; layers.deviation = false; }
    if (k === 'cloud' && !layers.cloud) layers.deviation = false;
    document.querySelectorAll<HTMLButtonElement>('[data-layer]').forEach((c) => {
      const kk = c.dataset.layer as keyof typeof layers;
      if (kk in layers && !c.disabled) c.setAttribute('aria-pressed', String(layers[kk]));
    });
    document.getElementById('devLegend')!.style.display = layers.deviation ? 'flex' : 'none';
    applyLayers(hasCloud);
  }));
  document.querySelectorAll<HTMLButtonElement>('[data-cloud]').forEach((b) => b.addEventListener('click', () => selectCloud(s, Number(b.dataset.cloud))));
  document.querySelectorAll<HTMLButtonElement>('[data-show-cloud]').forEach((b) => b.addEventListener('click', () => selectCloud(s, Number(b.dataset.showCloud), true)));
  const range = document.getElementById('section') as HTMLInputElement;
  const val = document.getElementById('sectionVal')!;
  range.addEventListener('input', () => {
    section = Number(range.value);
    viewer?.setSection(sectionT());
    val.textContent = sectionText();
  });
  // section axes: X, Y and Z in any combination, all moved by the one slider
  document.querySelectorAll<HTMLButtonElement>('[data-axis]').forEach((b) => b.addEventListener('click', () => {
    const a = b.dataset.axis as keyof typeof axes;
    const nextAxes = { ...axes, [a]: !axes[a] };
    Object.assign(axes, nextAxes);
    document.querySelectorAll<HTMLButtonElement>('[data-axis]').forEach((c) => c.setAttribute('aria-pressed', String(axes[c.dataset.axis as keyof typeof axes])));
    if (nextAxes[a] && section >= 100) { section = 50; range.value = '50'; } // a newly chosen axis shows a cut right away
    if (!anyAxis()) { section = 100; range.value = '100'; } // no axis: no section, the whole cloud
    range.disabled = !anyAxis();
    viewer?.setSectionAxes(axes);
    viewer?.setSection(sectionT());
    val.textContent = sectionText();
  }));
  val.textContent = sectionText();
  const mBtn = document.getElementById('measure')!;
  mBtn.addEventListener('click', () => {
    measuring = !measuring;
    mBtn.setAttribute('aria-pressed', String(measuring));
    document.getElementById('mhint')!.textContent = measuring ? t('st.measureHint') : '';
    viewer?.setMeasure(measuring, onMeasure, fmtM);
  });
  document.getElementById('clear')!.addEventListener('click', () => { viewer?.clearMeasures(); myMeasures.length = 0; renderMyMeasures(); });
  document.querySelectorAll<HTMLButtonElement>('[data-mesh]').forEach((b) => b.addEventListener('click', () => openMesh(s, b.dataset.mesh!, b)));
  document.querySelectorAll<HTMLButtonElement>('.ex-img').forEach((b) => b.addEventListener('click', () => openLightbox(s, Number(b.dataset.ex), Number(b.dataset.k))));
}

let meshLoaded: string | null = null;
async function openMesh(s: Student, file: string, btn?: HTMLButtonElement) {
  if (!viewer) return;
  document.getElementById('viewer')!.scrollIntoView({ behavior: motionOn() ? 'smooth' : 'auto', block: 'center' });
  if (meshLoaded !== file) {
    const label0 = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = t('st.loading3d'); }
    try {
      await viewer.loadMesh(url(file), (f) => { if (btn) btn.textContent = `${t('st.loading3d')} ${Math.round(f * 100)} %`; });
      meshLoaded = file;
      document.getElementById('viewer')!.querySelector('.viewer-poster')?.remove();
      if (!s.files.pointcloud && !s.files.model_json) viewer.fit();
    } catch (e) { console.error(e); }
    if (btn) { btn.disabled = false; btn.textContent = label0 ?? t('st.open3d'); }
  }
  layers.mesh = true;
  document.querySelectorAll<HTMLButtonElement>('[data-layer="mesh"]').forEach((c) => { c.disabled = false; c.setAttribute('aria-pressed', 'true'); });
  applyLayers(!!s.files.pointcloud && s.consent_location_publication);
}

// simple lightbox over the exercise images (arrow keys, Esc)
function openLightbox(s: Student, n: number, k: number) {
  const e = s.exercises?.find((x) => x.n === n);
  if (!e || !e.images.length) return;
  let i = k;
  const box = document.createElement('div');
  box.className = 'lightbox';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  const draw = () => {
    const im = e.images[i];
    box.innerHTML = `<figure><img src="${url(im.file)}" alt=""><figcaption class="label">${t('st.ex')} ${pad2(n)} · ${i + 1} / ${e.images.length}${L(im, 'caption') ? ' · ' + rich(L(im, 'caption')) : ''}</figcaption></figure>
      <button type="button" class="lb-prev" aria-label="prev">←</button><button type="button" class="lb-next" aria-label="next">→</button>
      <button type="button" class="lb-close">${t('st.close')} ✕</button>`;
    box.querySelector('.lb-prev')!.addEventListener('click', (ev) => { ev.stopPropagation(); i = (i - 1 + e.images.length) % e.images.length; draw(); });
    box.querySelector('.lb-next')!.addEventListener('click', (ev) => { ev.stopPropagation(); i = (i + 1) % e.images.length; draw(); });
    box.querySelector('.lb-close')!.addEventListener('click', close);
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') close();
    if (ev.key === 'ArrowRight') { i = (i + 1) % e.images.length; draw(); }
    if (ev.key === 'ArrowLeft') { i = (i - 1 + e.images.length) % e.images.length; draw(); }
  };
  function close() { box.remove(); document.removeEventListener('keydown', key); }
  box.addEventListener('click', (ev) => { if (ev.target === box) close(); });
  document.addEventListener('keydown', key);
  draw();
  document.body.appendChild(box);
}

function onMeasure(r: MeasureResult) { myMeasures.push(r.d); renderMyMeasures(); }
function renderMyMeasures() {
  const ol = document.getElementById('myMeas');
  if (ol) ol.innerHTML = myMeasures.map((d) => `<li>${fmtM(d)}</li>`).join('') || `<li style="list-style:none;margin-left:-20px;color:var(--fg-3)">${t('st.measureHint')}</li>`;
}

async function initViewer(s: Student) {
  const hasCloud = !!s.files.pointcloud && s.consent_location_publication;
  const vEl = document.getElementById('viewer')!;
  viewer = new Viewer(vEl);
  const clouds = hasCloud ? cloudList(s) : [];
  const first = clouds[activeCloud] ?? clouds[0];
  try {
    if (first) await viewer.loadCloud(url(first.file), first.count);
    const model = first ? first.model : s.files.model_json;
    if (model) await viewer.loadModel(url(model));
    // no cloud and no generalised model yet: start with the latest scan mesh
    const m = meshOf(s);
    if (!hasCloud && !s.files.model_json && m) { await viewer.loadMesh(url(m)); meshLoaded = m; layers.mesh = true; }
  } catch (e) { console.error(e); }
  if (viewer.bounds.isEmpty()) {
    // nothing to show yet: a short placeholder instead of an empty viewer with tools
    const p = vEl.querySelector('.viewer-poster'); if (p) p.textContent = t('st.no3d');
    vEl.classList.add('is-empty');
    document.querySelector<HTMLElement>('.viewer-tools')?.style.setProperty('display', 'none');
    return;
  }
  vEl.querySelector('.viewer-poster')?.remove();
  if (first) layers.rgb = first.rgb && !layers.deviation;
  applyLayers(hasCloud);
  viewer.fit();
  viewer.setSectionAxes(axes);
  if (motionOn()) viewer.sweepSection(sectionT());
  else viewer.setSection(sectionT());
  viewer.setAutoRotate(motionOn());
  onMotion((on) => viewer?.setAutoRotate(on));
  const val = document.getElementById('sectionVal');
  if (val) val.textContent = sectionText();
  viewer.setMeasure(measuring, onMeasure, fmtM);
}

if (!st) {
  main.innerHTML = `<div class="wrap"><div class="page-title"><h1>404</h1><p>${t('st.notFound')}</p><p><a href="${url('explore/')}">← ${t('nav.atlas')}</a></p></div></div>`;
} else {
  renderPage(st);
  initViewer(st);
  onLang(() => renderPage(st));
}
