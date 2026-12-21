import './hero.css';

/**
 * The page over the pond: what the scene has to know about it, and the few things it does.
 *
 *  - `insets()`: how much of the view the text column needs for itself, so that the koi and
 *    the lilies keep to the rest (wide windows only; elsewhere the pond has the whole view).
 *  - the `.film` button takes the page away and gives the pond the whole view; Escape, or the
 *    button that appears, brings the page back.
 *  - the menu of narrow windows.
 *
 * Every part of the page is optional: with no `.hero` in the document (the pond alone) the koi
 * simply have the whole view.
 */
export interface Hero {
  /** Shares of the view to keep clear of koi and plants: left, right, top, bottom. */
  insets(): number[];
  /** Called when those change without the window changing (the film starting or ending). */
  onStage: () => void;
  /** The pond is on screen: let the words arrive. */
  ready(): void;
}

const WIDE = '(min-aspect-ratio: 16/10) and (min-width: 1000px)';
const MIN_STAGE_ASPECT = 1.12;   // three large koi need at least this much water, whatever the text would like
const CUT_MS = 330;              // matches the canvas' fade in hero.css

export function initHero(): Hero {
  const root = document.documentElement;
  const q = <T extends Element>(sel: string) => document.querySelector(sel) as T | null;
  const text = q<HTMLElement>('.hero');
  const features = q<HTMLElement>('.features');
  const filmBtn = q<HTMLButtonElement>('.film'), filmExit = q<HTMLButtonElement>('.film-exit');
  const menuBtn = q<HTMLButtonElement>('.menu-toggle'), menu = q<HTMLElement>('.menu');
  const off = new URLSearchParams(location.search).get('ui') === '0';   // ?ui=0: the pond alone
  if (off) root.classList.add('no-ui');
  let film = false;

  const hero: Hero = {
    insets() {
      const parts = off || film || !text ? [] : [...text.children];
      if (!parts.length) return [0, 0, 0, 0];
      const w = window.innerWidth, h = window.innerHeight, aspect = w / h;
      if (!window.matchMedia(WIDE).matches) {
        // stacked: the pond has the whole view; the lilies of its bottom left corner come up
        // this high, and if the last row of the text would lie on them it steps aside
        const k = Math.min(1, Math.max(0.74, (0.9 * Math.max(1, aspect)) / 1.55));
        const liliesTop = h - 0.66 * k * (Math.min(w, h) / 1.8);
        features?.classList.remove('is-tucked');
        const bottom = Math.max(...parts.map(el => el.getBoundingClientRect().bottom));
        features?.classList.toggle('is-tucked', features.getBoundingClientRect().bottom > liliesTop);
        root.style.setProperty('--text-bottom', `${Math.round(bottom)}px`);   // how deep the shade behind the text reaches
        return [0, 0, 0, 0];
      }
      features?.classList.remove('is-tucked');
      // the column ends where its widest part ends: the headline, the lead, the buttons ...
      const column = Math.max(...parts.map(el => el.getBoundingClientRect().right)) + 0.02 * w;
      return [Math.max(0, Math.min(column / w, 1 - MIN_STAGE_ASPECT / aspect)), 0, 0, 0];
    },
    onStage() {},
    ready() { root.classList.add('is-ready'); },
  };
  if (off) return hero;

  // ---- the film: a cut to the pond alone, and back
  let cutting = 0;
  const setFilm = (on: boolean) => {
    if (on === film || cutting) return;
    root.classList.add('is-cut');
    cutting = window.setTimeout(() => {
      film = on;
      root.classList.toggle('is-film', on);
      if (filmExit) filmExit.hidden = !on;
      hero.onStage();
      // two frames for the pond to be drawn in its new layout, then let it show
      requestAnimationFrame(() => requestAnimationFrame(() => { root.classList.remove('is-cut'); cutting = 0; }));
      (on ? filmExit : filmBtn)?.focus({ preventScroll: true });
    }, CUT_MS);
  };
  filmBtn?.addEventListener('click', () => setFilm(true));
  filmExit?.addEventListener('click', () => setFilm(false));

  // ---- the menu of narrow windows (its button says what the markup says; data-close while open)
  const menuWord = menuBtn?.lastChild?.textContent ?? '';
  const setMenu = (open: boolean) => {
    if (!menu || !menuBtn) return;
    menu.hidden = !open;
    menuBtn.setAttribute('aria-expanded', String(open));
    menuBtn.lastChild!.textContent = open ? ` ${menuBtn.dataset.close ?? 'Close'}` : menuWord;
    root.classList.toggle('menu-open', open);
  };
  menuBtn?.addEventListener('click', () => setMenu(menu?.hidden ?? true));
  menu?.addEventListener('click', e => { if ((e.target as Element).closest('a')) setMenu(false); });
  window.matchMedia('(min-width: 900px)').addEventListener('change', e => { if (e.matches) setMenu(false); });

  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (film) setFilm(false);
    else if (menu && !menu.hidden) { setMenu(false); menuBtn?.focus(); }
  });
  return hero;
}
