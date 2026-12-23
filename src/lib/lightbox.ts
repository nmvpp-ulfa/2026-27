// Simple lightbox over a list of images (arrow keys, Esc). `head` is the label in front of "2 / 5 · caption".
import { rich, url } from './data';
import { t } from './i18n';

export interface LightboxImage { file: string; caption: string }

export function lightbox(images: LightboxImage[], head: string, k = 0) {
  if (!images.length) return;
  let i = k;
  const back = document.activeElement as HTMLElement | null;
  const box = document.createElement('div');
  box.className = 'lightbox';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  const step = (d: number) => { i = (i + d + images.length) % images.length; draw(); };
  const draw = () => {
    const im = images[i];
    box.innerHTML = `<figure><img src="${url(im.file)}" alt="${rich(im.caption)}"><figcaption class="label">${head} · ${i + 1} / ${images.length}${im.caption ? ' · ' + rich(im.caption) : ''}</figcaption></figure>
      <button type="button" class="lb-prev" aria-label="${t('lb.prev')}">←</button><button type="button" class="lb-next" aria-label="${t('lb.next')}">→</button>
      <button type="button" class="lb-close">${t('st.close')} ✕</button>`;
    box.querySelector('.lb-prev')!.addEventListener('click', (ev) => { ev.stopPropagation(); step(-1); });
    box.querySelector('.lb-next')!.addEventListener('click', (ev) => { ev.stopPropagation(); step(1); });
    box.querySelector('.lb-close')!.addEventListener('click', close);
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') close();
    if (ev.key === 'ArrowRight') step(1);
    if (ev.key === 'ArrowLeft') step(-1);
  };
  function close() { box.remove(); document.removeEventListener('keydown', key); back?.focus?.({ preventScroll: true }); }
  box.addEventListener('click', (ev) => { if (ev.target === box) close(); });
  document.addEventListener('keydown', key);
  draw();
  document.body.appendChild(box);
  (box.querySelector('.lb-close') as HTMLElement).focus({ preventScroll: true });
}
