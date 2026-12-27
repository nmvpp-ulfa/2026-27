// Project block at the top of the student page, the same for every student: final point cloud, final generalised
// model, print model with supports in its own window, dimensioned drawings. Content: content/projects.json.
// Each window loads when it comes near the screen and stops drawing when it leaves it.
import projectsData from '../../content/projects.json';
import alignData from '../../content/alignments.json';
import { cloudDetail, cloudsOf, rich, url, type Student } from './data';
import { int, lang, num, t } from './i18n';
import { lightbox } from './lightbox';
import { Viewer } from '../three/viewer';

interface PrintModel {
  key: string; label_sl: string; label_en: string; file: string; scale: number; size: number[]; volume_cm3: number;
  support_cm3: number; columns: number; spacing: number; text_sl: string; text_en: string;
}
interface Sheets { images: { file: string; caption: string }[]; pdf: string }
interface Project {
  title_sl: string; title_en: string; cloud?: string;
  model: { file: string; text_sl: string; text_en: string };
  print: PrintModel[]; drawings: { sl: Sheets; en: Sheets; own: boolean };
}
const projects = projectsData as unknown as Record<string, Project>;
export const projectOf = (s: Student): Project | null => (s.consent_location_publication ? projects[s.id] ?? null : null);

const L = (o: any, k: string): string => o[`${k}_${lang()}`] ?? o[`${k}_sl`];
const day = (iso?: string) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return lang() === 'sl' ? `${d}. ${m}. ${y}` : new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

type Win = 'cloud' | 'model' | 'print';
const views: Partial<Record<Win, Viewer>> = {};
const ready = new Set<Win>();

// Final cloud and final model often come in different coordinate systems. content/alignments.json holds the move that
// takes the cloud into the frame of the model. An entry counts only for the exact pair of files it was computed from;
// without it the two windows stay independent instead of turning together in different directions.
interface Alignment { cloud: string; model: string; rz_deg: number; t: number[] }
const aligns = (alignData as unknown as { students: Record<string, Alignment> }).students;
const alignOf = (s: Student, p: Project): Alignment | null => {
  const a = aligns[s.id];
  return a && a.cloud === cloudRef(s, p)?.file && a.model === p.model.file ? a : null;
};
const ui = { rgb: true, ceiling: true, supports: true, print: 0 };

const cloudRef = (s: Student, p: Project) => { const all = cloudsOf(s); return all.find((c) => c.file === p.cloud) ?? all[0] ?? null; };
const chip = (key: string, text: string, on: boolean) => `<button type="button" class="chip" data-pj="${key}" aria-pressed="${on}">${text}</button>`;
const win = (k: Win) => `<div class="viewer pj-view" data-win="${k}"><div class="viewer-poster">${t('pj.loading')}</div></div>`;

function printFacts(m: PrintModel) {
  const rows: [string, string][] = [
    [t('pj.scale'), `1:${m.scale}`],
    [t('pj.size'), `${m.size.map((v) => num(v)).join(' × ')}&nbsp;mm`],
    [t('pj.volume'), `${num(m.volume_cm3)}&nbsp;cm³`],
    [t('pj.supports'), m.columns ? `${int(m.columns)} ${t('pj.columns')}, ${t('pj.spacing')} ${m.spacing} mm, ${num(m.support_cm3)}&nbsp;cm³` : t('pj.noSupports')],
  ];
  return `<dl class="kv">${rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl><p>${rich(L(m, 'text'))}</p>`;
}

// one shared camera for the cloud and the model: same direction, same scale, turning either one turns both
let touched: Viewer | null = null;
function linkPair() {
  const a = views.cloud, b = views.model;
  if (!a || !b || !ready.has('cloud') || !ready.has('model')) return;
  a.bounds.union(b.bounds);
  b.bounds.copy(a.bounds);
  a.frame(); b.frame();
  if (touched) (touched === a ? b : a).copyCameraFrom(touched);
  a.onCamera = () => b.copyCameraFrom(a);
  b.onCamera = () => a.copyCameraFrom(b);
}

export function projectHtml(s: Student, nav = ''): string {
  const p = projectOf(s);
  if (!p) return '';
  const c = cloudRef(s, p), d = c && cloudDetail(s, c.file);
  const meta = c ? [day(d?.date), lang() === 'sl' ? d?.device_sl : d?.device_en, d?.points ? `${int(d.points)} ${t('pj.points')}` : ''].filter(Boolean).join(', ') : '';
  const dr = p.drawings[lang() as 'sl' | 'en'] ?? p.drawings.sl;
  const m = p.print[ui.print] ?? p.print[0];
  return `<section class="pj" aria-labelledby="pjTitle">
    <div class="sec-head"><span class="label">${t('pj.label')}</span><div class="pj-title"><h2 id="pjTitle">${rich(L(p, 'title'))}</h2>${nav}</div></div>
    <div class="pj-pair">
      ${c ? `<div class="pj-item">
        <div class="pj-bar"><h3>${t('pj.cloud')}</h3>${c.rgb ? chip('rgb', t('layer.rgb'), ui.rgb) : ''}</div>
        ${win('cloud')}
        <p>${rich(c.caption)}.${meta ? ` ${rich(meta)}.` : ''}</p>
      </div>` : ''}
      <div class="pj-item">
        <div class="pj-bar"><h3>${t('pj.model')}</h3><span data-ceiling hidden>${chip('ceiling', t('pj.ceiling'), ui.ceiling)}</span></div>
        ${win('model')}
        <p>${rich(L(p.model, 'text'))}</p>
      </div>
    </div>
    <div class="pj-item pj-print">
      <div class="pj-bar"><h3>${t('pj.print')}</h3>
        ${p.print.length > 1 ? `<span class="pj-chips" role="group" aria-label="${t('pj.variant')}">${p.print.map((x, k) => `<button type="button" class="chip" data-print="${k}" aria-pressed="${k === ui.print}">${rich(L(x, 'label'))}</button>`).join('')}</span>` : ''}
        ${chip('supports', t('pj.supports'), ui.supports)}
      </div>
      <div class="pj-split">
        ${win('print')}
        <div class="pj-facts"><div id="pjFacts">${printFacts(m)}</div><p class="pj-note">${t('pj.supportNote')}</p></div>
      </div>
    </div>
    <div class="pj-item">
      <div class="pj-bar"><h3>${t('pj.drawings')}</h3><a class="btn btn--sm btn--ghost" href="${url(dr.pdf)}" target="_blank" rel="noopener">PDF ↗</a></div>
      <div class="pj-pair">${dr.images.map((im, k) => `<button type="button" class="pj-sheet" data-sheet="${k}"><img src="${url(im.file)}" alt="${t('pj.drawings')}: ${im.caption}" width="2400" height="1698" loading="lazy"></button>`).join('')}</div>
      <p>${t(p.drawings.own ? 'pj.drawOwn' : 'pj.drawNote')}</p>
    </div>
  </section>`;
}

const modelLook = (v: Viewer) => v.setModelVisible(true, 0.5);
async function load(s: Student, p: Project, k: Win, el: HTMLElement) {
  const v = new Viewer(el);
  views[k] = v;
  if (k !== 'print') v.onStart = () => { touched = v; };
  // the page keeps scrolling over these windows: the wheel zooms only after a click into the window,
  // and on touch screens a vertical swipe scrolls the page (pinch and horizontal drag work in 3D)
  const cv = v.renderer.domElement;
  if (matchMedia('(pointer: coarse)').matches) cv.style.touchAction = 'pan-y';
  else {
    v.controls.enableZoom = false;
    cv.addEventListener('pointerdown', () => { v.controls.enableZoom = true; });
    cv.addEventListener('pointerleave', () => { v.controls.enableZoom = false; });
  }
  try {
    if (k === 'cloud') {
      const c = cloudRef(s, p)!;
      await v.loadCloud(url(c.file), c.count);
      const al = alignOf(s, p);
      if (al) v.placeCloud(al.rz_deg, al.t);
      v.setColor(ui.rgb && v.hasRgb() ? 'rgb' : 'height');
    } else if (k === 'model') {
      await v.loadModel(url(p.model.file));
      modelLook(v);
      v.setLayerVisible('03_CEILING', ui.ceiling);
      showCeilingChip();
    } else {
      await v.loadPrint(url(p.print[ui.print].file));
      v.setSupportsVisible(ui.supports);
    }
    const paired = k !== 'print' && !!alignOf(s, p);
    if (!paired || touched !== v) v.frame();
    ready.add(k);
    if (paired) linkPair();
    v.el.querySelector('.viewer-poster')?.remove();
  } catch (e) {
    console.error(e);
    const poster = v.el.querySelector('.viewer-poster');
    if (poster) poster.textContent = t('pj.failed');
  }
}
function showCeilingChip() {
  const el = document.querySelector<HTMLElement>('[data-ceiling]');
  if (el) el.hidden = !views.model?.hasLayer('03_CEILING');
}

let io: IntersectionObserver | null = null;
export function bindProject(s: Student) {
  const p = projectOf(s);
  if (!p) return;
  io?.disconnect();
  io = new IntersectionObserver((es) => {
    for (const e of es) {
      const k = (e.target as HTMLElement).dataset.win as Win;
      if (views[k]) views[k]!.setActive(e.isIntersecting);
      else if (e.isIntersecting) load(s, p, k, e.target as HTMLElement);
    }
  }, { rootMargin: '200px 0px' });
  document.querySelectorAll<HTMLElement>('[data-win]').forEach((el) => {
    const v = views[el.dataset.win as Win];
    if (v) { // rendered again after a language switch or a cloud change: keep the window as it is
      if (v.bounds.isEmpty()) v.el = el; else el.innerHTML = '';
      v.attach(el);
    }
    io!.observe(el);
  });
  showCeilingChip();
  const toggle = (key: 'rgb' | 'ceiling' | 'supports', apply: () => void) => {
    const b = document.querySelector<HTMLButtonElement>(`[data-pj="${key}"]`);
    b?.addEventListener('click', () => { ui[key] = !ui[key]; b.setAttribute('aria-pressed', String(ui[key])); apply(); });
  };
  toggle('rgb', () => views.cloud?.setColor(ui.rgb ? 'rgb' : 'height'));
  toggle('ceiling', () => views.model?.setLayerVisible('03_CEILING', ui.ceiling));
  toggle('supports', () => views.print?.setSupportsVisible(ui.supports));
  document.querySelectorAll<HTMLButtonElement>('[data-print]').forEach((b) => b.addEventListener('click', async () => {
    const k = Number(b.dataset.print);
    if (k === ui.print) return;
    ui.print = k;
    document.querySelectorAll<HTMLButtonElement>('[data-print]').forEach((x) => x.setAttribute('aria-pressed', String(Number(x.dataset.print) === k)));
    document.getElementById('pjFacts')!.innerHTML = printFacts(p.print[k]);
    if (!views.print) return;
    try { await views.print.loadPrint(url(p.print[k].file)); views.print.setSupportsVisible(ui.supports); views.print.frame(); } catch (e) { console.error(e); }
  }));
  const dr = p.drawings[lang() as 'sl' | 'en'] ?? p.drawings.sl;
  document.querySelectorAll<HTMLButtonElement>('[data-sheet]').forEach((b) => b.addEventListener('click', () => lightbox(dr.images, t('pj.drawings'), Number(b.dataset.sheet))));
}
