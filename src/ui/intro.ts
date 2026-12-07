/**
 * مقدمة الموقع — شعار سَنا المتحرك عند فتح الصفحة.
 * مشهد SVG يُرسم لحظياً (scene(t, W, H)) مع زر تخطي ومؤشر تقدم،
 * ويُزال تلقائياً عند انتهائه أو عند تخطيه أو تقليل الحركة.
 */
import { $ } from './dom.ts';

const ONCE_PER_SESSION = true; // تُعرض مرة واحدة لكل جلسة (sessionStorage) حتى لا تتكرر عند التنقل بين الصفحات
const KEY = 'sanaIntroSeen';
const HOLD = 6.7;
const END = 8.0;
const PI2 = Math.PI * 2;
const BLUE = '#6aafd1';
const DARK = '#301b14';
const CREAM = '#fffcf6';

function clamp(x: number, a: number, b: number): number { return Math.max(a, Math.min(b, x)); }
function ease(x: number): number { x = clamp(x, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
function back(x: number): number { x = clamp(x, 0, 1); const c = 1.70158; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); }
function pos(x: number): number { return Math.max(0, x); }
function f(n: number): number { return Math.round(n * 100) / 100; }
function tr(cx: number, cy: number, tx: number, ty: number, rot: number, sx: number, sy: number): string {
  return 'translate(' + f(cx + tx) + ' ' + f(cy + ty) + ') rotate(' + f(rot) + ') scale(' + f(sx) + ' ' + f(sy) + ') translate(' + f(-cx) + ' ' + f(-cy) + ')';
}

/* الكاميرا */
interface Cam { cam: string; cx: number; cy: number; px: number; overlay: number }
function camera(t: number, W: number, H: number): Cam {
  const f0 = Math.min(W / 1000, H / 771) * 0.9;
  const zf = (0.5 * Math.min(W, H)) / 168 / f0;
  const u = ease((t - 2.4) / 1.2);
  const z = Math.exp(Math.log(zf) * u);
  const cx = 500 + (206.5 - 500) * u;
  const cy = 385.5 + (667 - 385.5) * u;
  const px = f0 * z;
  const cam = 'translate(' + f(W / 2) + ' ' + f(H / 2) + ') scale(' + f(px * 1000) / 1000 + ') translate(' + f(-cx) + ' ' + f(-cy) + ')';
  return { cam, cx, cy, px, overlay: ease((t - 2.9) / 1.0) };
}

/* ظهور الخلايا */
const delays: Record<string, number> = { A: 0, B: 0.12, C: 0.24, D: 0.36, E: 0.48, F: 0.6 };
function popAt(t: number, k: string, cxx: number, cyy: number): { o: number; tf: string } {
  const p = back((t - delays[k]) / 0.7);
  const o = clamp((t - delays[k]) / 0.25, 0, 1);
  return { o, tf: 'translate(' + String(cxx) + ' ' + String(cyy) + ') scale(' + Math.max(p, 0.0001).toFixed(4) + ') translate(' + String(-cxx) + ' ' + String(-cyy) + ')' };
}
function cell(t: number, cam: Cam, W: number, H: number, k: string, x: number, y: number, w: number, h: number, inner: string): string {
  const c = popAt(t, k, x + w / 2, y + h / 2);
  if (c.o <= 0) return '';
  const x0 = W / 2 + (x - cam.cx) * cam.px;
  const x1 = W / 2 + (x + w - cam.cx) * cam.px;
  const y0 = H / 2 + (y - cam.cy) * cam.px;
  const y1 = H / 2 + (y + h - cam.cy) * cam.px;
  if (x1 < 0 || x0 > W || y1 < 0 || y0 > H) return '';
  return '<g transform="' + c.tf + '" opacity="' + f(c.o) + '"><g clip-path="url(#cl' + k + ')"><rect x="' + String(x) + '" y="' + String(y) + '" width="' + String(w) + '" height="' + String(h) + '" fill="' + CREAM + '"/>' + inner + '</g></g>';
}
function pillars(t: number, list: Array<[number, number, number, number, number?]>): string {
  return list.map((p, i) => {
    const wave = 0.75 + 0.45 * Math.sin((PI2 * (t - i * 0.25)) / 2.4);
    return '<rect transform="' + tr(p[0] + p[2] / 2, p[1] + p[3], 0, 0, 0, 1, wave) + '" x="' + String(p[0]) + '" y="' + String(p[1]) + '" width="' + String(p[2]) + '" height="' + String(p[3]) + '" rx="' + String(p[4] ?? 10) + '" fill="' + DARK + '"/>';
  }).join('');
}

/** مشهد المقدمة: يعيد محتوى SVG للحظة t بالثواني. */
function scene(t: number, W: number, H: number): string {
  const cam = camera(t, W, H);

  let cells = '';
  if (cam.overlay < 1) {
    /* A */
    cells += cell(t, cam, W, H, 'A', 0, 8, 413, 489, '<g transform="translate(' + f(95 * Math.sin((PI2 * t) / 5)) + ' 0)" fill="' + DARK + '"><rect x="125" y="262" width="159" height="49" rx="12"/>' + pillars(t, [[125, 192, 39, 100, 12], [185, 192, 39, 100, 12], [245, 192, 39, 100, 12]]) + '</g>');
    /* B */
    cells += cell(t, cam, W, H, 'B', 462, 8, 538, 214, '<g transform="translate(' + f(100 * Math.sin((PI2 * t) / 5 + 0.8)) + ' 0)" fill="' + DARK + '"><rect x="583" y="140" width="295" height="38" rx="8"/>' + pillars(t, [[583, 47, 30, 110, 9], [663, 82, 28, 70, 9], [780, 78, 30, 70, 9], [848, 78, 30, 70, 9]]) + '<circle cx="637" cy="' + f(65 - 32 * pos(Math.sin((PI2 * t) / 2.8))) + '" r="17"/></g>');
    /* C */
    const L: Array<[string, number]> = [['M636 347H597V382H628V433H590', 613], ['M666 440V347H704V440M666 392H704', 685], ['M742 440V347H775V440', 758], ['M832 440V347H868V440M832 392H868', 850]];
    cells += cell(t, cam, W, H, 'C', 462, 282, 538, 215, '<g fill="none" stroke="' + DARK + '" stroke-width="22" stroke-linejoin="round" stroke-linecap="round">' + L.map((l, i) => { const s = pos(Math.sin((PI2 * (t - 0.2 * i)) / 2.8)); return '<path transform="' + tr(l[1], 440, 0, -22 * s, -4 * s, 1, 1) + '" d="' + l[0] + '"/>'; }).join('') + '</g>');
    /* D */
    cells += cell(t, cam, W, H, 'D', 0, 558, 413, 213, '');
    /* E */
    const q = (t % 3.6) / 3.6;
    const off = q < 0.45 ? 115 - 115 * ease(q / 0.45) : q < 0.7 ? 0 : -115 * ease((q - 0.7) / 0.3);
    const sw = Math.sin((PI2 * t) / 7.2);
    cells += cell(t, cam, W, H, 'E', 462, 558, 251, 213, '<g transform="' + tr(570, 668, 18 * sw, 0, 7 * sw, 1, 1) + '"><path d="M503 658L580 612Q588 608 596 611L632 628Q640 632 640 640V690Q640 700 632 705L530 725Q512 728 505 715Z" fill="' + DARK + '"/><path d="M518 705Q540 700 560 690T612 685" fill="none" stroke="' + CREAM + '" stroke-width="11" stroke-linecap="round" stroke-dasharray="115 115" stroke-dashoffset="' + f(off) + '"/></g><circle cx="657" cy="' + f(683 - 30 * pos(Math.sin((PI2 * t) / 2.2))) + '" r="13" fill="' + BLUE + '"/>');
    /* F */
    cells += cell(t, cam, W, H, 'F', 749, 558, 251, 213, '<g transform="' + tr(872, 740, 0, 0, 14 * Math.sin((PI2 * t) / 6), 1, 1) + '"><path d="M842 595Q838 600 840 625Q842 645 850 650L862 655Q855 690 865 740H880Q890 690 882 655L893 650Q902 645 903 625Q905 600 900 595H889V600H881L880 595H864L862 600H853V595Z" fill="' + DARK + '"/><path d="M849 610V640M894 610V640" stroke="' + CREAM + '" stroke-width="5" stroke-linecap="round"/></g><circle cx="' + f(916 - 65 + 65 * Math.sin((PI2 * t) / 5)) + '" cy="' + f(726 - 30 * pos(Math.sin((PI2 * t) / 1.6))) + '" r="13" fill="' + BLUE + '"/>');
  }

  /* الوجه */
  const A = t < 4.3 ? 1 : t >= 5.3 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * (t - 4.3));
  const amp = Math.min(110, Math.max(0, (0.44 * W) / cam.px - 84 * 1.12));
  const fx = A * amp * Math.sin((PI2 * t) / 3.6);
  const fr = A * 10 * Math.sin((PI2 * t) / 3.6);
  const fy = -A * 14 * pos(Math.sin((PI2 * t) / 2.7));
  const lk = A * 22 * Math.sin((PI2 * t) / 2.2 + 1);
  const sc = 1 + 0.08 * ease((t - 5.2) / 0.6);
  const fp = popAt(t, 'D', 206.5, 667);
  const closed = t >= 5.55 && t < 6.35;
  let so = 0;
  let ss = 0.2;
  if (t >= 5.5 && t < 6.6) {
    if (t < 5.75) { const a = ease((t - 5.5) / 0.25); so = a; ss = 0.2 + 1.15 * a; }
    else if (t < 6.1) { so = 1; ss = 1.35 - 0.35 * ease((t - 5.75) / 0.35); }
    else { const b = ease((t - 6.1) / 0.5); so = 1 - b; ss = 1 - 0.8 * b; }
  }
  let face = '';
  if (fp.o > 0) {
    face = '<g transform="' + fp.tf + '"><g transform="' + tr(206.5, 667, fx, fy, fr, sc, sc) + '">'
      + '<rect x="123" y="583" width="167" height="168" rx="14" fill="' + BLUE + '"/>'
      + '<g clip-path="url(#fc)"><g transform="translate(' + f(lk) + ' 0)"><path d="M232 583H276Q290 583 290 597V737Q290 751 276 751H203V705L165 685Q163 680 167 675L215 595Q222 583 232 583Z" fill="' + DARK + '"/>'
      + '<g stroke="' + BLUE + '" stroke-width="4" stroke-linecap="round" fill="none"><path d="M221 641V657"/>' + (closed ? '<path d="M235 652Q243 642 251 652"/>' : '<path d="M243 641V657"/>') + '<path stroke-width="4.5" d="M193 702.1C213 712.6 243 722 257 702"/></g>'
      + (so > 0.001 ? '<path fill="' + BLUE + '" opacity="' + f(so) + '" transform="translate(266 635.5) scale(' + f(ss) + ') translate(-266 -635.5)" d="M266 626l2.5 7 7 2.5-7 2.5-2.5 7-2.5-7-7-2.5 7-2.5z"/>' : '')
      + '</g></g></g></g>';
  }

  /* موجة الانتقال الزرقاء */
  const R = (Math.hypot(W, H) / 2) * 1.05;
  const fl = ease((t - 6.7) / 0.7);
  const flood = fl > 0 ? '<circle cx="' + f(W / 2) + '" cy="' + f(H / 2) + '" r="' + f(R * fl) + '" fill="' + BLUE + '"/>' : '';

  const defs = '<defs><clipPath id="clA"><rect x="0" y="8" width="413" height="489"/></clipPath><clipPath id="clB"><rect x="462" y="8" width="538" height="214"/></clipPath><clipPath id="clC"><rect x="462" y="282" width="538" height="215"/></clipPath><clipPath id="clD"><rect x="0" y="558" width="413" height="213"/></clipPath><clipPath id="clE"><rect x="462" y="558" width="251" height="213"/></clipPath><clipPath id="clF"><rect x="749" y="558" width="251" height="213"/></clipPath><clipPath id="fc"><rect x="123" y="583" width="167" height="168" rx="14"/></clipPath></defs>';
  return defs + '<g transform="' + cam.cam + '">' + cells + '</g>'
    + (cam.overlay > 0 ? '<rect width="' + String(W) + '" height="' + String(H) + '" fill="' + CREAM + '" opacity="' + f(cam.overlay) + '"/>' : '')
    + '<g transform="' + cam.cam + '">' + face + '</g>' + flood;
}

/** يبدأ مقدمة الموقع إن وُجدت عناصرها، ويزيلها عند انتهائها/تخطيها. */
export function initIntro(): void {
  const root = document.documentElement;
  const intro = $<HTMLElement>('#sanaIntro');
  const stage = $<SVGSVGElement>('#sanaStage');
  const bar = $<HTMLElement>('#sanaBar');
  const skipBtn = $<HTMLButtonElement>('#sanaSkip');
  if (!intro || !stage || !bar || !skipBtn) {
    root.classList.remove('intro-on');
    return;
  }

  let W = 0;
  let H = 0;
  let loaded = document.readyState === 'complete';
  let waited = 0;
  let vt = 0;
  let last: number | null = null;
  let skipping = false;
  let skipT = 0;
  let over = false;
  let rafId = 0;

  const seen = (): boolean => { try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; } };
  const mark = (): void => { try { sessionStorage.setItem(KEY, '1'); } catch { /* ignore */ } };
  const finish = (): void => {
    if (over) return;
    over = true;
    mark();
    cancelAnimationFrame(rafId);
    intro.classList.add('gone');
    root.classList.remove('intro-on');
    root.classList.add('site-in');
  };

  const forced = /[?&]intro/.test(location.search);
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  // مرة واحدة لكل جلسة: عند الانتقال من «اطلب» (menu.html) إلى «ألعابنا» (index.html)
  // لا تُعاد المقدمة أبداً — sessionStorage يبقى في نفس التبويب عبر الصفحات.
  if (reduce || (ONCE_PER_SESSION && seen() && !forced)) { finish(); return; }

  const size = (): void => {
    W = window.innerWidth;
    H = window.innerHeight;
    stage.setAttribute('viewBox', '0 0 ' + String(W) + ' ' + String(H));
  };
  size();
  window.addEventListener('resize', size);
  if (!loaded) window.addEventListener('load', () => { loaded = true; });

  skipBtn.addEventListener('click', () => { skipping = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') skipping = true; });

  const tick = (now: number): void => {
    if (over) return;
    if (last === null) last = now;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (skipping) {
      skipT += dt;
      intro.style.opacity = String(Math.max(0, 1 - skipT / 0.45));
      if (skipT >= 0.45) { finish(); return; }
    } else {
      if (vt >= HOLD && !loaded && waited < 5) { vt = HOLD; waited += dt; }
      else vt += dt;
      if (vt > 7.4) intro.style.opacity = String(Math.max(0, 1 - (vt - 7.4) / (END - 7.4)));
      if (vt >= END) { finish(); return; }
    }
    stage.innerHTML = scene(vt, W, H);
    bar.style.width = String(Math.min(100, (vt / HOLD) * 100)) + '%';
    skipBtn.className = vt > 3.6 && vt < 7.4 ? 'dark' : '';
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
}
