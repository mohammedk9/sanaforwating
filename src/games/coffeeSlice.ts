/**
 * «قطع المحاصيل | سنا» — لعبة تقطيع أكياس المحاصيل والحلويات لكافي سنا (تبويب سادس في ألعاب سَنا).
 * نسخة معدّلة من game.ts الأصلية لتناسب بنية المشروع:
 *  - تُبنى عناصرها (كانفس + HUD + طبقة البداية/النهاية) داخل الحاوية ولا تعتمد على IDs خارجية.
 *  - تُنظَّف المستمعات والمؤقّتات عند إيقافها (تبديل التبويب / إغلاق اللوحة) عبر AbortSignal.
 *  - تُسجَّل النقاط على الخادم عند النهاية عبر recordCasualScore('coffeeSlice', …).
 */
import { $ } from '../ui/dom.ts';
import { recordCasualScore } from '../net/scores.ts';
import { icon } from '../ui/icons.ts';
import { mountGameRank } from '../ui/gamesRank.ts';
import { mountGameZoom } from '../ui/gameZoom.ts';

type Group = 'bean' | 'dessert' | 'sugar' | 'cocoa' | 'x';
type Kind = 'brazil' | 'ethio' | 'yemen' | 'colombia' | 'rwanda' | 'cake' | 'cookie' | 'donut' | 'croissant' | 'sugar' | 'cocoa' | 'gold' | 'ice' | 'burnt' | 'saffron' | 'sana';
interface TypeDef { n: string; i: string; c1: string; c2: string; p: string; g: 'bean' | 'pod' | 'cube' | 'dust'; pts: number; grp: Group; pal?: string[] }
interface Bag { k: Kind; x: number; y: number; vx: number; vy: number; rot: number; vr: number; r: number }
interface Half { k: Kind; r: number; x: number; y: number; vx: number; vy: number; rot: number; vr: number; cut: number; side: number }
interface Part { x: number; y: number; vx: number; vy: number; rot: number; vr: number; col: string; g: string; s: number; life: number; b: number }
interface Pop { x: number; y: number; txt: string; col: string; t: number }
interface CutFx { x: number; y: number; a: number; t: number }
interface TrailPt { x: number; y: number; t: number }
interface Order { g: string; need: number; got: number; t: number; max: number }
interface GameState { score: number; lives: number; level: number; cut: number; spawn: number; slowT: number; goldT: number; rushT: number; nextRush: number; shake: number; banner: { txt: string; col: string; t: number } | null; order: Order | null; orders: number; streak: number }

const TY: Record<Kind, TypeDef> = {
  brazil: { n: 'بن برازيلي', i: '', c1: '#a9774a', c2: '#6b4423', p: '#5a3418', g: 'bean', pts: 10, grp: 'bean' },
  ethio: { n: 'بن إثيوبي', i: '', c1: '#b5835a', c2: '#8a3f2a', p: '#6e3a22', g: 'bean', pts: 10, grp: 'bean' },
  colombia: { n: 'بن كولومبي', i: '', c1: '#b08a5a', c2: '#5d3a1c', p: '#553018', g: 'bean', pts: 12, grp: 'bean' },
  rwanda: { n: 'بن راوندي', i: '', c1: '#a2623f', c2: '#6a2e22', p: '#63301f', g: 'bean', pts: 12, grp: 'bean' },
  cake: { n: 'كيكة', i: '', c1: '#f2b8c6', c2: '#c9788f', p: '#f6d9a8', g: 'dust', pts: 15, grp: 'dessert', pal: ['#dba56b', '#fffaf0', '#ff9fc0', '#e53950'] },
  cookie: { n: 'كوكيز', i: '', c1: '#d9a15f', c2: '#8f5a2a', p: '#8f5a2a', g: 'dust', pts: 12, grp: 'dessert', pal: ['#c98d52', '#a9692c', '#3d1f0f'] },
  donut: { n: 'دونات', i: '', c1: '#f6a9c8', c2: '#c25b8a', p: '#ff8fb8', g: 'cube', pts: 14, grp: 'dessert', pal: ['#ff8fb8', '#d99a55', '#ffd54a', '#7fd1ae', '#fffcf7'] },
  croissant: { n: 'كرواسون', i: '', c1: '#e8b85a', c2: '#b3741f', p: '#e8b85a', g: 'dust', pts: 14, grp: 'dessert', pal: ['#f4c878', '#bf7a28', '#e3a550'] },
  sugar: { n: 'سكر', i: '', c1: '#e7e1d4', c2: '#b9b0a0', p: '#ffffff', g: 'cube', pts: 8, grp: 'sugar' },
  cocoa: { n: 'كاكاو', i: '', c1: '#6a4535', c2: '#3a2218', p: '#4a2a1d', g: 'dust', pts: 12, grp: 'cocoa' },
  gold: { n: 'ذهبي', i: '', c1: '#f6d36a', c2: '#c8961a', p: '#ffd54a', g: 'bean', pts: 25, grp: 'x' },
  ice: { n: 'ثلجي', i: '', c1: '#bfe6f5', c2: '#6fb5d6', p: '#d6f2ff', g: 'dust', pts: 15, grp: 'x' },
  burnt: { n: 'محروق', i: '', c1: '#3a3a3a', c2: '#151515', p: '#333', g: 'dust', pts: 0, grp: 'x' },
  yemen: { n: 'بن يمني', i: '', c1: '#9a6b46', c2: '#4f2c18', p: '#4a2a14', g: 'bean', pts: 14, grp: 'bean' },
  saffron: { n: 'زعفران', i: '', c1: '#e8573d', c2: '#a3281a', p: '#ff6a3d', g: 'pod', pts: 40, grp: 'x' },
  sana: { n: 'سنا', i: '', c1: '#6aafd1', c2: '#3d7fa3', p: '#fffcf7', g: 'cube', pts: 20, grp: 'x' },
};
const BASE: Kind[] = ['brazil', 'ethio', 'yemen', 'colombia', 'rwanda', 'cake', 'cookie', 'donut', 'croissant', 'sugar', 'cocoa'];
const GN: Record<string, string> = { bean: 'البن', dessert: 'الحلويات', sugar: 'السكر', cocoa: 'الكاكاو' };
const GK = Object.keys(GN);
const RANKS = ['متدرّب', 'باريستا', 'باريستا محترف', 'أسطورة سنا'];
const FACE = '<svg class="face" viewBox="123 583 167 168" aria-hidden="true"><rect x="123" y="583" width="167" height="168" rx="14" fill="#6aafd1"/><path d="M232 583H276Q290 583 290 597V737Q290 751 276 751H203V705L165 685Q163 680 167 675L215 595Q222 583 232 583Z" fill="#301b14"/><g stroke="#6aafd1" stroke-width="4" stroke-linecap="round" fill="none"><path d="M221 641V657"/><path class="eo" d="M243 641V657"/><path class="ec" d="M235 652Q243 642 251 652"/><path class="sm" d="M213 712Q238 728 258 704"/><path class="ouch" d="M213 722Q238 708 258 722"/></g><path class="sp" fill="#fffcf7" d="M266 626l2.5 7 7 2.5-7 2.5-2.5 7-2.5-7-7-2.5 7-2.5z"/></svg>';

const STYLE_ID = 'bean-ninja-style';
export function injectCoffeeSliceStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .bean-ninja{position:relative;max-width:340px;margin:0 auto}
    .bean-ninja canvas{display:block;width:100%;aspect-ratio:3/4;border-radius:16px;background:#2A1A12;touch-action:none;cursor:pointer}
    .bn-hud{display:flex;justify-content:space-between;gap:8px;margin-bottom:8px;font-weight:700;font-size:13px}
    .bn-hud span{background:#f7f1e8;border:1px solid var(--line);border-radius:999px;padding:6px 11px}
    .bn-hud .lives i{font-style:normal;color:#8a5a33}
    .bn-hud .lives i.off{color:#d8cfc2}
    .bn-order{margin-bottom:8px}
    .bn-order .ordt{font-size:12px;font-weight:700;color:var(--ink);text-align:center}
    .bn-order .ordbar{height:6px;border-radius:99px;background:var(--line);overflow:hidden;margin-top:5px}
    .bn-order .ordb{height:100%;background:#6aafd1;transform-origin:right center;transition:transform .2s linear}
    .bn-face{position:absolute;top:44px;left:10px;width:44px;height:44px;pointer-events:none;z-index:3}
    .bn-face .face{width:100%;height:100%;display:block}
    .bn-ov{position:absolute;inset:0;z-index:5;display:grid;place-items:center;background:rgba(20,12,8,.72);border-radius:16px;padding:14px}
    .bn-ov.hide{display:none}
    .bn-ov .panel{background:var(--paper);color:var(--ink);border:1px solid var(--line);border-radius:20px;padding:18px 16px;text-align:center;max-width:300px;width:100%;max-height:100%;overflow:auto;box-shadow:var(--shadow)}
    .bn-ov h1{font-size:24px;margin:6px 0 8px}
    .bn-ov p{font-size:12.5px;color:var(--muted);line-height:1.8;margin:0 0 10px}
    .bn-ov .big{font-size:42px;font-weight:800;color:var(--ink);line-height:1.1}
    .bn-ov .lg{text-align:right;font-size:12px;line-height:1.9;color:var(--ink);margin:0 0 12px;padding-right:18px}
    .bn-ov .brand{display:flex;align-items:center;justify-content:center;gap:10px}
    .bn-ov .brand .face{width:52px;height:52px}
    .bn-ov .brand .sana{display:inline-block;width:52px;height:37px;background:#6aafd1;clip-path:path('M16,0H72Q88,0 88,16V140A21,21 0 0 0 130,140V16Q130,0 146,0H200Q216,0 216,16V140A22,22 0 0 0 260,140V16Q260,0 276,0H331Q347,0 347,16V222Q347,244 325,244H22Q0,244 0,222V16Q0,0 16,0Z');transform:scale(.158);transform-origin:top left}
    .bn-ov button{font:inherit;font-weight:700;font-size:13px;min-height:46px;padding:11px 22px;border-radius:999px;border:2px solid var(--solid);background:var(--solid);color:var(--on-solid);cursor:pointer;box-shadow:0 3px 12px rgba(46,27,21,.18)}
    .bn-ov button:active{transform:scale(.96)}
    .bean-ninja .face .ec,.bean-ninja .face .sm,.bean-ninja .face .ouch{display:none}
    .bean-ninja .face.wink .eo,.bean-ninja .face.wink .ec{display:block}
    .bean-ninja .face.wink .eo{display:none}
    .bean-ninja .face.hurt .ouch{display:block}
    .bean-ninja .face.hurt .sm{display:none}
    .bean-ninja .cs-actions{display:flex;gap:8px;justify-content:center;margin-top:10px}
    .bean-ninja .cs-btn{font:inherit;font-weight:700;font-size:13px;min-height:44px;padding:9px 17px;border-radius:999px;border:2px solid var(--line);background:var(--paper);color:var(--ink);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:7px;box-shadow:0 2px 8px rgba(46,27,21,.06)}
    .bean-ninja .cs-btn.primary{background:var(--solid);color:var(--on-solid);border-color:var(--solid)}
    .bean-ninja .cs-btn.icon{width:46px;padding:0;font-size:18px}
    .bean-ninja .cs-btn:disabled{opacity:.55;cursor:default}
    .bean-ninja .cs-hint{text-align:center;color:var(--muted);font-size:13px;margin:10px 0 0;line-height:1.8}
  `;
  document.head.append(style);
}

// شعار سنا كصورة (قناع أبيض للخلفية ورسم داخل الكانفس)
const LOGO_IMG = new Image();
let LW: HTMLCanvasElement | null = null;
let logoTried = false;
function ensureLogo(): void {
  if (logoTried) return;
  logoTried = true;
  LOGO_IMG.onload = (): void => {
    try {
      LW = document.createElement('canvas');
      LW.width = LOGO_IMG.naturalWidth;
      LW.height = LOGO_IMG.naturalHeight;
      const c = LW.getContext('2d');
      if (!c) { LW = null; return; }
      c.drawImage(LOGO_IMG, 0, 0);
      c.globalCompositeOperation = 'source-in';
      c.fillStyle = '#fffcf7';
      c.fillRect(0, 0, LW.width, LW.height);
    } catch { LW = null; }
  };
  LOGO_IMG.onerror = (): void => { LW = null; };
  LOGO_IMG.src = './assets/sana-logo.png';
}

let mute = false;
let AC: AudioContext | null = null;
function snd(f: number, d = 0.09, t: OscillatorType = 'triangle', v = 0.05): void {
  if (mute) return;
  try {
    AC = AC || new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const o = AC.createOscillator();
    const g = AC.createGain();
    const n = AC.currentTime;
    o.type = t;
    o.frequency.value = f;
    g.gain.setValueAtTime(v, n);
    g.gain.exponentialRampToValueAtTime(0.001, n + d);
    o.connect(g);
    g.connect(AC.destination);
    o.start();
    o.stop(n + d);
  } catch { /* ignore */ }
}

let rafId = 0;
let abort: AbortController | null = null;
let running = false;
let faceTimer: number | undefined;

function rrPath(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}
function bagPath(c: CanvasRenderingContext2D, r: number): void {
  c.beginPath();
  c.moveTo(-r * 0.55, -r * 0.55);
  c.quadraticCurveTo(-r * 0.98, 0, -r * 0.82, r * 0.8);
  c.quadraticCurveTo(0, r * 1.02, r * 0.82, r * 0.8);
  c.quadraticCurveTo(r * 0.98, 0, r * 0.55, -r * 0.55);
  c.closePath();
}
function lay(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, a: string, b: string, rad: number): void {
  const g = c.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, a);
  g.addColorStop(1, b);
  c.fillStyle = g;
  c.beginPath();
  c.roundRect(x, y, w, h, rad);
  c.fill();
  c.stroke();
}
function dessert(c: CanvasRenderingContext2D, k: Kind, r: number): void {
  c.lineWidth = 1.6;
  c.strokeStyle = 'rgba(60,25,10,.55)';
  if (k === 'cake') {
    c.fillStyle = 'rgba(0,0,0,.28)';
    c.beginPath(); c.ellipse(0, r * 0.64, r * 0.98, r * 0.14, 0, 0, 6.3); c.fill();
    c.fillStyle = '#fffcf7';
    c.beginPath(); c.ellipse(0, r * 0.57, r * 1.0, r * 0.13, 0, 0, 6.3); c.fill(); c.stroke();
    lay(c, -0.8 * r, 0.14 * r, 1.6 * r, 0.42 * r, '#dba56b', '#a8692f', r * 0.08);
    lay(c, -0.82 * r, 0.02 * r, 1.64 * r, 0.14 * r, '#fffaf0', '#f1dfc3', r * 0.05);
    lay(c, -0.8 * r, -0.22 * r, 1.6 * r, 0.26 * r, '#dba56b', '#b57a3d', r * 0.06);
    lay(c, -0.84 * r, -0.4 * r, 1.68 * r, 0.22 * r, '#ff9fc0', '#e8628f', r * 0.08);
    c.fillStyle = '#ff9fc0';
    for (let i = 0; i < 5; i++) { c.beginPath(); c.arc(-0.64 * r + i * 0.32 * r, -0.2 * r, r * (0.09 + (i % 2) * 0.04), 0, 6.3); c.fill(); }
    c.strokeStyle = '#5a2d17'; c.lineWidth = 2.2;
    c.beginPath(); c.moveTo(-0.7 * r, -0.34 * r);
    for (let i = 0; i < 7; i++) c.lineTo(-0.7 * r + i * 0.23 * r, -0.34 * r + (i % 2 ? 0.08 : -0.02) * r);
    c.stroke();
    c.lineWidth = 1.4; c.strokeStyle = 'rgba(60,25,10,.55)';
    c.fillStyle = '#e53950';
    c.beginPath(); c.ellipse(0, -0.58 * r, r * 0.21, r * 0.23, 0, 0, 6.3); c.fill(); c.stroke();
    c.fillStyle = '#3f9a52';
    c.beginPath(); c.moveTo(-0.14 * r, -0.74 * r); c.lineTo(0, -0.66 * r); c.lineTo(0.14 * r, -0.74 * r); c.lineTo(0.04 * r, -0.8 * r); c.lineTo(-0.04 * r, -0.8 * r); c.fill();
    c.fillStyle = '#ffe28a';
    [[-0.08, -0.58], [0.07, -0.52], [0, -0.66], [0.1, -0.64], [-0.1, -0.5]].forEach((q) => { c.beginPath(); c.arc(q[0] * r, q[1] * r, r * 0.015, 0, 6.3); c.fill(); });
  } else if (k === 'cookie') {
    const g = c.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.1, 0, 0, r * 0.9);
    g.addColorStop(0, '#ecbd78'); g.addColorStop(1, '#a9692c');
    c.fillStyle = g;
    c.beginPath(); c.arc(0, 0, r * 0.84, 0, 6.3); c.fill(); c.stroke();
    c.fillStyle = '#3d1f0f';
    [[-0.3, -0.35, 0.14], [0.35, -0.2, 0.12], [0, 0.15, 0.15], [-0.42, 0.3, 0.11], [0.38, 0.4, 0.13], [0.05, -0.58, 0.1], [0.6, 0.05, 0.08]].forEach((ch) => { c.beginPath(); c.ellipse(ch[0] * r, ch[1] * r, ch[2] * r, ch[2] * r * 0.8, 0.5, 0, 6.3); c.fill(); });
  } else if (k === 'donut') {
    c.fillStyle = '#d99a55';
    c.beginPath(); c.arc(0, 0, r * 0.86, 0, 6.3); c.moveTo(r * 0.27, 0); c.arc(0, 0, r * 0.27, 0, 6.3, true); c.fill('evenodd'); c.stroke();
    const g = c.createLinearGradient(-r, -r, r, r);
    g.addColorStop(0, '#ffb3d1'); g.addColorStop(1, '#e0679a');
    c.fillStyle = g;
    c.beginPath(); c.arc(0, 0, r * 0.78, 0, 6.3); c.moveTo(r * 0.33, 0); c.arc(0, 0, r * 0.33, 0, 6.3, true); c.fill('evenodd');
    const cl = ['#fffcf7', '#ffd54a', '#7fd1ae', '#6aafd1'];
    for (let i = 0; i < 16; i++) {
      const a = i * 2.4;
      const d = (0.5 + (i % 3) * 0.1) * r;
      c.save(); c.translate(Math.cos(a) * d, Math.sin(a) * d); c.rotate(i * 1.3);
      c.fillStyle = cl[i % 4];
      c.fillRect(-r * 0.07, -r * 0.022, r * 0.14, r * 0.044);
      c.restore();
    }
  } else {
    for (const i of [-3, 3, -2, 2, -1, 1, 0]) {
      const a = i * 0.42;
      const s = 1 - Math.abs(i) * 0.11;
      c.save(); c.translate(Math.sin(a) * r * 0.72, r * 0.28 - Math.cos(a) * r * 0.4); c.rotate(a);
      const g = c.createLinearGradient(0, -r * 0.35, 0, r * 0.35);
      g.addColorStop(0, '#f4c878'); g.addColorStop(1, '#bf7a28');
      c.fillStyle = g;
      c.beginPath(); c.ellipse(0, 0, r * 0.3 * s, r * 0.42 * s, 0, 0, 6.3); c.fill(); c.stroke();
      c.restore();
    }
  }
}

function bodyDraw(c: CanvasRenderingContext2D, k: Kind, r: number): void {
  if (TY[k].grp === 'dessert') { dessert(c, k, r); return; }
  const t = TY[k];
  bagPath(c, r);
  const g = c.createLinearGradient(-r, -r, r, r);
  g.addColorStop(0, t.c1); g.addColorStop(1, t.c2);
  c.fillStyle = g; c.fill();
  c.lineWidth = 2; c.strokeStyle = 'rgba(0,0,0,.5)'; c.stroke();
  c.save(); c.clip();
  c.strokeStyle = 'rgba(0,0,0,.12)'; c.lineWidth = 1;
  for (let i = -8; i < 10; i++) { c.beginPath(); c.moveTo(-r, i * r * 0.14); c.lineTo(r, i * r * 0.14 + r * 0.3); c.stroke(); }
  const sh = c.createLinearGradient(-r, 0, r, 0);
  sh.addColorStop(0, 'rgba(255,255,255,.24)'); sh.addColorStop(0.4, 'rgba(255,255,255,0)'); sh.addColorStop(1, 'rgba(0,0,0,.24)');
  c.fillStyle = sh; c.fillRect(-r, -r, 2 * r, 2 * r);
  c.restore();
  c.fillStyle = t.c2; c.fillRect(-r * 0.3, -r * 0.8, r * 0.6, r * 0.28);
  c.fillStyle = '#8c6246'; c.fillRect(-r * 0.36, -r * 0.62, r * 0.72, r * 0.1);
  c.fillStyle = '#fffcf7'; rrPath(c, -r * 0.54, -r * 0.04, r * 1.08, r * 0.54, 6);
  if (LOGO_IMG.complete && LOGO_IMG.naturalWidth) c.drawImage(LOGO_IMG, -r * 0.21, r * 0.02, r * 0.42, r * 0.153);
  c.fillStyle = '#301b14';
  c.font = '800 ' + String(r * 0.26) + 'px Rubik,sans-serif';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(t.n, 0, r * 0.34, r * 0.98);
  c.font = String(r * 0.34) + 'px serif';
  c.fillText(t.i, 0, -r * 0.26);
}
function drawBag(c: CanvasRenderingContext2D, o: Bag): void {
  c.save(); c.translate(o.x, o.y); c.rotate(o.rot);
  bodyDraw(c, o.k, o.r);
  if (o.k === 'gold') {
    c.globalAlpha = 0.35 + 0.25 * Math.sin(performance.now() / 120);
    c.strokeStyle = '#fff'; c.lineWidth = 4;
    bagPath(c, o.r); c.stroke();
  }
  c.restore();
}
function drawHalf(c: CanvasRenderingContext2D, h: Half): void {
  c.save(); c.translate(h.x, h.y); c.rotate(h.rot);
  c.save(); c.rotate(h.cut);
  c.beginPath();
  c.rect(-h.r * 3, h.side > 0 ? 0 : -h.r * 3, h.r * 6, h.r * 3);
  c.clip(); c.rotate(-h.cut);
  bodyDraw(c, h.k, h.r);
  c.restore();
  c.restore();
}
function drawPart(c: CanvasRenderingContext2D, p: Part): void {
  c.save(); c.translate(p.x, p.y); c.rotate(p.rot);
  c.globalAlpha = p.life > 1.9 ? Math.max(0, (2.4 - p.life) / 0.5) : 1;
  c.fillStyle = p.col;
  if (p.g === 'cube') {
    c.fillRect(-p.s * 0.7, -p.s * 0.7, p.s * 1.4, p.s * 1.4);
  } else if (p.g === 'crumb') {
    c.fillRect(-p.s * 0.8, -p.s * 0.5, p.s * 1.6, p.s);
  } else if (p.g === 'dust') {
    c.beginPath(); c.arc(0, 0, p.s * 0.55, 0, 6.3); c.fill();
  } else {
    c.beginPath(); c.ellipse(0, 0, p.s, p.s * (p.g === 'pod' ? 0.5 : 0.68), 0, 0, 6.3); c.fill();
    c.strokeStyle = 'rgba(0,0,0,.45)'; c.lineWidth = 1.2;
    c.beginPath(); c.moveTo(-p.s * 0.8, 0); c.quadraticCurveTo(0, p.s * 0.35, p.s * 0.8, 0); c.stroke();
  }
  c.restore();
}

/** نقطة الدخول: تُستدعى عند فتح تبويب «قطع المحاصيل». */
export function startCoffeeSlice(box: HTMLElement, signal?: AbortSignal): void {
  stopCoffeeSlice();
  injectCoffeeSliceStyles();
  ensureLogo();
  const ac = new AbortController();
  abort = ac;
  if (signal) {
    if (signal.aborted) ac.abort();
    else signal.addEventListener('abort', () => ac.abort(), { once: true });
  }
  const sig = ac.signal;

  box.innerHTML = `<div class="bean-ninja">
    <div class="bn-hud">
      <span>النقاط: <b id="bnSc">٠</b></span>
      <span class="lives" id="bnLives"></span>
      <span>المستوى: <b id="bnLv">١</b></span>
    </div>
    <div class="bn-order">
      <div class="ordt" id="bnOrdt"></div>
      <div class="ordbar"><div class="ordb" id="bnOrdb"></div></div>
    </div>
    <canvas id="bnCv" width="340" height="453" tabindex="0" aria-label="لعبة قطع المحاصيل — مرّر بسرعة لتقطيع الأكياس وتجنّب المحروق"></canvas>
    <div class="bn-face" id="bnFaceH">${FACE}</div>
    <div class="bn-ov" id="bnOv"></div>
    <div class="cs-actions">
      <button type="button" id="bnGo" class="cs-btn primary">▶ ابدأ الخدمة</button>
      <button type="button" id="bnMu" class="cs-btn icon" aria-label="الصوت">${icon('sound')}</button>
    </div>
    <p class="cs-hint">مرّر إصبعك بسرعة لتقطيع أكياس البن والحلويات، نفّذ طلب العميل، واحذر الكيس المحروق.</p>
  </div>`;

  const cv = $<HTMLCanvasElement>('#bnCv');
  const ov = $<HTMLElement>('#bnOv');
  const goBtn = $<HTMLButtonElement>('#bnGo');
  const muBtn = $<HTMLButtonElement>('#bnMu');
  const scEl = $<HTMLElement>('#bnSc');
  const lvEl = $<HTMLElement>('#bnLv');
  const livesEl = $<HTMLElement>('#bnLives');
  const ordtEl = $<HTMLElement>('#bnOrdt');
  const ordbEl = $<HTMLElement>('#bnOrdb');
  const faceEl = $<HTMLElement>('#bnFaceH .face');
  if (!cv || !ov || !goBtn || !muBtn || !scEl || !lvEl || !livesEl || !ordtEl || !ordbEl) return;
  const ctx = cv.getContext('2d');
  if (!ctx) return;

  let W = 340;
  let H = 453;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const resize = (): void => {
    const r = cv.getBoundingClientRect();
    if (r.width > 0) W = r.width;
    if (r.height > 0) H = r.height;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener('resize', resize, { signal: sig });

  let best = 0;
  try { best = Number(localStorage.getItem('sana_coffee_slice.best')) || 0; } catch { /* ignore */ }

  let S: GameState;
  let bags: Bag[] = [];
  let halves: Half[] = [];
  let parts: Part[] = [];
  let pops: Pop[] = [];
  let cuts: CutFx[] = [];
  let trail: TrailPt[] = [];
  let down = false;
  let swipe = 0;
  let last = 0;
  let livesKey = '';
  let overTimer: number | undefined;

  const face = (cls: string): void => {
    const f = faceEl;
    if (!f) return;
    f.classList.remove('wink', 'hurt');
    void f.getBoundingClientRect();
    f.classList.add(cls);
    window.clearTimeout(faceTimer);
    faceTimer = window.setTimeout(() => f.classList.remove(cls), 900);
  };

  const pop = (x: number, y: number, txt: string, col = '#f6e3c4'): void => { pops.push({ x, y, txt, col, t: 0 }); };
  const banner = (txt: string, col = '#f2c14e'): void => { S.banner = { txt, col, t: 2 }; };

  const newOrder = (): void => {
    const g = GK[Math.floor(Math.random() * GK.length)];
    const need = Math.min(3 + Math.floor(S.level / 2), 8);
    S.order = { g, need, got: 0, t: 30, max: 30 };
  };

  const reset = (): void => {
    S = { score: 0, lives: 3, level: 1, cut: 0, spawn: 0.6, slowT: 0, goldT: 0, rushT: 0, nextRush: 24, shake: 0, banner: null, order: null, orders: 0, streak: 0 };
    bags = []; cuts = []; halves = []; parts = []; pops = []; trail = [];
    newOrder();
  };

  const pickType = (): Kind => {
    const p = Math.random();
    const bp = Math.min(0.07 + S.level * 0.012, 0.2);
    if (p < bp) return 'burnt';
    if (p < bp + 0.04) return 'gold';
    if (p < bp + 0.08 && S.slowT <= 0) return 'ice';
    if (p < bp + 0.105) return Math.random() < 0.5 ? 'saffron' : 'sana';
    return BASE[Math.floor(Math.random() * BASE.length)];
  };

  const spawn = (k: Kind): void => {
    const r = Math.max(34, Math.min(W, H) * 0.075);
    const g = H * 1.5;
    const x = W * (0.15 + Math.random() * 0.7);
    const peak = H * (0.5 + Math.random() * 0.32);
    const vy = -Math.sqrt(2 * g * peak);
    const ft = (2 * -vy) / g;
    const vx = ((W / 2 - x) / ft) * (0.2 + Math.random() * 0.9) + (Math.random() - 0.5) * W * 0.1;
    bags.push({ k, x, y: H + r, vx, vy, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 5, r: TY[k].grp === 'dessert' ? r * 1.1 : r });
  };

  const burst = (o: Bag, n: number): void => {
    const t = TY[o.k];
    for (let i = 0; i < n && parts.length < 650; i++) {
      const a = Math.random() * 6.283;
      const sp = 120 + Math.random() * 340;
      parts.push({
        x: o.x, y: o.y,
        vx: Math.cos(a) * sp + o.vx * 0.3,
        vy: Math.sin(a) * sp - 120,
        rot: Math.random() * 6,
        vr: (Math.random() - 0.5) * 14,
        col: t.pal ? t.pal[i % t.pal.length] : t.p,
        g: t.g === 'dust' && t.pal && i % 3 ? 'crumb' : t.g,
        s: 3 + Math.random() * (t.pal ? 6 : 4),
        life: 0, b: 0,
      });
    }
  };

  const completeOrder = (): void => {
    const bonus = 60 + S.level * 10;
    S.score += bonus;
    S.orders++;
    pop(W / 2, H * 0.35, 'تم الطلب! +' + String(bonus), '#6aafd1');
    face('wink');
    snd(880, 0.25, 'sine', 0.07);
    if (S.lives < 3) { S.lives++; pop(W / 2, H * 0.43, 'فنجان إضافي', '#f2c14e'); }
    newOrder();
  };

  const slice = (o: Bag, ang: number): void => {
    const i = bags.indexOf(o);
    if (i < 0) return;
    bags.splice(i, 1);
    const t = TY[o.k];
    const nx = -Math.sin(ang);
    const ny = Math.cos(ang);
    for (const side of [-1, 1]) {
      halves.push({ k: o.k, r: o.r, x: o.x, y: o.y, vx: o.vx + nx * side * 150, vy: o.vy + ny * side * 150 - 70, rot: o.rot, vr: o.vr + side * 3, cut: ang - o.rot, side });
    }
    swipe++;
    cuts.push({ x: o.x, y: o.y, a: ang, t: 0 });
    if (o.k === 'burnt') {
      S.lives--;
      S.shake = 0.5;
      S.streak = 0;
      face('hurt');
      burst(o, 22);
      pop(o.x, o.y, 'كيس محروق!', '#ff7a5c');
      snd(90, 0.35, 'sawtooth', 0.08);
      navigator.vibrate?.(80);
      if (S.lives <= 0) endGame();
      return;
    }
    const mul = (S.goldT > 0 ? 2 : 1) * Math.min(3, 1 + Math.floor(S.streak / 10));
    const pts = t.pts * mul;
    S.score += pts;
    S.cut++;
    S.streak++;
    if (S.streak === 10 || S.streak === 20) banner('تتابع! النقاط ×' + String(1 + S.streak / 10), '#6aafd1');
    burst(o, o.k === 'gold' ? 30 : t.pal ? 30 : 18);
    pop(o.x, o.y, '+' + String(pts), o.k === 'gold' ? '#ffd54a' : '#f6e3c4');
    snd(520 + Math.random() * 260, 0.09);
    if (o.k === 'gold') { S.goldT = 7; banner('نقاط مضاعفة ×2'); face('wink'); }
    if (o.k === 'ice') { S.slowT = 6; banner('الوقت أبطأ', '#bfe6f5'); }
    if (o.k === 'sana') {
      banner('ضربة سنا!', '#6aafd1');
      face('wink');
      for (const b of bags.slice()) if (b.k !== 'burnt') slice(b, Math.random() * 6.283);
    }
    const od = S.order;
    if (od && t.grp === od.g) { od.got++; if (od.got >= od.need) completeOrder(); }
    if (S.cut % 12 === 0) { S.level++; banner('المستوى ' + String(S.level)); }
  };

  const rank = (): string => RANKS[S.score < 300 ? 0 : S.score < 800 ? 1 : S.score < 1500 ? 2 : 3];

  const updateGo = (): void => {
    goBtn.textContent = running ? '…جارٍ الخدمة' : '▶ ابدأ الخدمة';
    goBtn.disabled = running;
  };

  const endGame = (): void => {
    if (!running) return;
    running = false;
    if (S.score > best) {
      best = S.score;
      try { localStorage.setItem('sana_coffee_slice.best', String(best)); } catch { /* ignore */ }
    }
    // تسجيل النقاط على الخادم (مقسومة على ٣ لتوحيد المقياس مع بقية الألعاب)
    void recordCasualScore('coffeeSlice', Math.round(S.score / 3));
    updateGo();
    window.clearTimeout(overTimer);
    overTimer = window.setTimeout(() => showOv('end'), 700);
  };

  const update = (dt: number): void => {
    const k = S.slowT > 0 ? 0.45 : 1;
    const d = dt * k;
    const G = H * 1.5;
    S.slowT = Math.max(0, S.slowT - dt);
    S.goldT = Math.max(0, S.goldT - dt);
    S.rushT = Math.max(0, S.rushT - dt);
    S.shake = Math.max(0, S.shake - dt);
    S.nextRush -= dt;
    if (S.nextRush <= 0) { S.rushT = 6; S.nextRush = 26; banner('ساعة الذروة! ☕', '#ff9d5c'); }
    S.spawn -= d;
    if (S.spawn <= 0) {
      const n = S.rushT > 0 ? 2 + Math.floor(Math.random() * 3) : 1 + Math.floor(Math.random() * (1 + S.level / 3));
      for (let i = 0; i < Math.min(n, 5); i++) spawn(pickType());
      S.spawn = Math.max(0.45, 1.4 - S.level * 0.09) * (S.rushT > 0 ? 0.45 : 1);
    }
    if (S.order) { S.order.t -= dt; if (S.order.t <= 0) { pop(W / 2, H * 0.35, 'انتهى وقت الطلب', '#ff7a5c'); newOrder(); } }
    for (let i = bags.length - 1; i >= 0; i--) {
      const o = bags[i];
      o.vy += G * d;
      o.x += o.vx * d;
      o.y += o.vy * d;
      o.rot += o.vr * d;
      if (o.y > H + o.r * 1.2 && o.vy > 0) {
        bags.splice(i, 1);
        if (BASE.includes(o.k)) {
          S.lives--;
          S.shake = 0.25;
          S.streak = 0;
          face('hurt');
          pop(Math.max(40, Math.min(W - 40, o.x)), H - 40, 'فاتك كيس!', '#ff7a5c');
          snd(150, 0.2, 'sawtooth', 0.05);
          if (S.lives <= 0) { endGame(); return; }
        }
      }
    }
    for (let i = halves.length - 1; i >= 0; i--) {
      const h = halves[i];
      h.vy += G * d;
      h.x += h.vx * d;
      h.y += h.vy * d;
      h.rot += h.vr * d;
      if (h.y > H + h.r * 2) halves.splice(i, 1);
    }
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.vy += G * 0.8 * d;
      p.x += p.vx * d;
      p.y += p.vy * d;
      p.rot += p.vr * d;
      p.life += dt;
      if (p.y > H - 6 && p.vy > 0) {
        if (!p.b) { p.vy *= -0.35; p.vx *= 0.6; p.b = 1; }
        else { p.vy = 0; p.vx *= 0.9; p.y = H - 6; }
      }
      if (p.life > 2.4) parts.splice(i, 1);
    }
    for (let i = cuts.length - 1; i >= 0; i--) { cuts[i].t += dt; if (cuts[i].t > 0.25) cuts.splice(i, 1); }
    for (let i = pops.length - 1; i >= 0; i--) { pops[i].t += dt; if (pops[i].t > 1.1) pops.splice(i, 1); }
    if (S.banner) { S.banner.t -= dt; if (S.banner.t <= 0) S.banner = null; }
    const now = performance.now();
    while (trail.length && now - trail[0].t > 260) trail.shift();
  };

  const bg = (): void => {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#3a2217'); g.addColorStop(1, '#1a0d08');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    if (LW) {
      ctx.globalAlpha = 0.06;
      const lw = Math.min(W * 0.62, 380);
      ctx.drawImage(LW, (W - lw) / 2, H * 0.46 - lw * 0.18, lw, (lw * 204) / 560);
      ctx.globalAlpha = 1;
    }
    const tt = performance.now() / 1000;
    for (let i = 0; i < 9; i++) {
      ctx.fillStyle = 'rgba(255,220,160,' + String(0.035 + 0.02 * Math.sin(tt * 0.6 + i)) + ')';
      ctx.beginPath();
      ctx.arc((((i * 173) % 100) / 100) * W, (((i * 61) % 70) / 100) * H + H * 0.05, 18 + (i % 4) * 10, 0, 6.3);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(255,235,205,.05)';
    ctx.lineWidth = 2;
    for (let y = H * 0.18; y < H; y += H * 0.22) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    const rg = ctx.createRadialGradient(W / 2, H * 0.4, 10, W / 2, H * 0.4, Math.max(W, H) * 0.6);
    rg.addColorStop(0, 'rgba(106,175,209,.12)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);
    if (S && S.slowT > 0) { ctx.fillStyle = 'rgba(120,200,240,.10)'; ctx.fillRect(0, 0, W, H); }
    if (S && S.rushT > 0) { ctx.fillStyle = 'rgba(255,140,60,.07)'; ctx.fillRect(0, 0, W, H); }
    ctx.fillStyle = '#8c6246';
    ctx.fillRect(0, H - 5, W, 5);
  };

  const draw = (): void => {
    ctx.save();
    if (S && S.shake > 0) ctx.translate((Math.random() - 0.5) * 10 * S.shake * 2, (Math.random() - 0.5) * 10 * S.shake * 2);
    bg();
    halves.forEach((h) => drawHalf(ctx, h));
    bags.forEach((b) => drawBag(ctx, b));
    parts.forEach((p) => drawPart(ctx, p));
    cuts.forEach((cu) => {
      const a = 1 - cu.t / 0.25;
      const L = 70 * (1 + cu.t * 3);
      ctx.strokeStyle = 'rgba(255,252,247,' + String(a) + ')';
      ctx.lineWidth = 3 * a + 1;
      ctx.beginPath();
      ctx.moveTo(cu.x - Math.cos(cu.a) * L, cu.y - Math.sin(cu.a) * L);
      ctx.lineTo(cu.x + Math.cos(cu.a) * L, cu.y + Math.sin(cu.a) * L);
      ctx.stroke();
    });
    if (trail.length > 1) {
      const now = performance.now();
      ctx.lineCap = 'round';
      ctx.shadowColor = '#6aafd1';
      ctx.shadowBlur = 12;
      for (let i = 1; i < trail.length; i++) {
        const a = 1 - (now - trail[i].t) / 260;
        if (a <= 0) continue;
        ctx.strokeStyle = 'rgba(255,252,247,' + String(a) + ')';
        ctx.lineWidth = 2 + 7 * a;
        ctx.beginPath();
        ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
        ctx.lineTo(trail[i].x, trail[i].y);
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    pops.forEach((p) => { ctx.globalAlpha = 1 - p.t / 1.1; ctx.fillStyle = p.col; ctx.font = '800 22px Rubik,sans-serif'; ctx.fillText(p.txt, p.x, p.y - p.t * 50); });
    ctx.globalAlpha = 1;
    if (S && S.banner) {
      const b = S.banner;
      ctx.globalAlpha = Math.min(1, b.t);
      ctx.fillStyle = b.col;
      ctx.font = '800 ' + String(Math.min(44, W * 0.09)) + 'px Rubik,sans-serif';
      ctx.fillText(b.txt, W / 2, H * 0.22);
      ctx.globalAlpha = 1;
    }
    if (S) {
      let y = 14;
      ctx.font = '800 14px Rubik,sans-serif';
      ctx.textAlign = 'left';
      if (S.goldT > 0) { ctx.fillStyle = '#ffd54a'; ctx.fillText('×2  ' + S.goldT.toFixed(1), 12, y); y += 20; }
      if (S.slowT > 0) { ctx.fillStyle = '#bfe6f5'; ctx.fillText('تباطؤ ' + S.slowT.toFixed(1), 12, y); y += 20; }
      if (S.rushT > 0) { ctx.fillStyle = '#ff9d5c'; ctx.fillText('ساعة الذروة ' + S.rushT.toFixed(1), 12, y); y += 20; }
      if (S.streak >= 10) { ctx.fillStyle = '#6aafd1'; ctx.fillText('تتابع ' + String(S.streak) + ' (×' + String(Math.min(3, 1 + Math.floor(S.streak / 10))) + ')', 12, y); }
    }
    ctx.restore();
  };

  const hud = (): void => {
    if (!S) return;
    scEl.textContent = String(S.score);
    lvEl.textContent = String(S.level);
    const key = String(S.lives);
    if (key !== livesKey) {
      livesKey = key;
      livesEl.innerHTML = [0, 1, 2].map((i) => '<span class="lives-dot' + (i < S.lives ? '' : ' off') + '">' + icon('coffee') + '</span>').join('');
    }
    const od = S.order;
    if (od) {
      ordtEl.textContent = 'طلب العميل: ' + String(od.need) + ' من ' + (GN[od.g] ?? od.g) + '  (' + String(od.got) + '/' + String(od.need) + ')';
      const f = Math.max(0, od.t / od.max);
      ordbEl.style.transform = 'scaleX(' + String(f) + ')';
      ordbEl.style.background = f < 0.3 ? '#d9534f' : '';
    }
  };

  const loop = (ts: number): void => {
    if (!running && abort?.signal.aborted) return;
    const dt = Math.min(0.033, last ? (ts - last) / 1000 : 0);
    last = ts;
    if (running) update(dt);
    else if (S) {
      S.shake = Math.max(0, S.shake - dt);
      for (const arr of [halves, parts] as Array<Array<{ y: number; vy: number; x: number; vx: number; life?: number }>>) {
        for (let i = arr.length - 1; i >= 0; i--) {
          const p = arr[i];
          p.vy += H * 1.2 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.life = (p.life ?? 0) + dt;
          if (p.y > H + 80 || p.life > 2.4) arr.splice(i, 1);
        }
      }
    }
    draw();
    hud();
    if (!abort?.signal.aborted) rafId = requestAnimationFrame(loop);
  };

  const showOv = (mode: 'start' | 'end'): void => {
    ov.classList.remove('hide');
    if (mode === 'start') {
      ov.innerHTML = '<div class="panel"><div class="brand">' + FACE + '<span class="sana" aria-hidden="true"></span></div><h1>قطع المحاصيل</h1><p>اسحب إصبعك لتقطيع أكياس المحاصيل ودع البُن يتناثر. جهّز طلبات العملاء قبل أن ينتهي الوقت.</p><ul class="lg"><li>الطلب: قطّع العدد المطلوب من نوع واحد لتنال مكافأة وفنجاناً إضافياً</li><li>الكيس الذهبي: نقاط ×2 لمدة 7 ثوانٍ</li><li>الكيس الثلجي: يبطّئ كل شيء</li><li>الكيس المحروق: لا تقطعه، يكلّفك فنجاناً</li><li>لا تترك كيساً عادياً يسقط، فكل كيس يفوتك يكلّفك فنجاناً</li><li>قطّع 3 أكياس أو أكثر بسحبة واحدة لتنال كومبو</li><li>كيس سنا يقطّع كل ما على الشاشة بضربة واحدة، والزعفران يمنحك 40 نقطة</li><li>قطّع 10 أكياس متتالية دون خطأ لترفع مضاعف النقاط حتى ×3</li></ul><button id="bnOvGo">▶ ابدأ الخدمة</button></div>';
    } else {
      const nb = S.score >= best && S.score > 0;
      const faceHtml = nb ? FACE.replace('class="face"', 'class="face wink"') : FACE;
      ov.innerHTML = '<div class="panel"><div class="brand">' + faceHtml + '</div><p>انتهت الوردية. رتبتك: ' + rank() + '</p><div class="big">' + String(S.score) + '</div><p>' + (nb ? 'رقم قياسي جديد!' : 'أفضل نتيجة: ' + String(best)) + '<br>المستوى ' + String(S.level) + '، الطلبات المكتملة ' + String(S.orders) + '</p><button id="bnOvGo">↻ ورديّة جديدة</button></div>';
    }
    const startBtn = $<HTMLButtonElement>('#bnOvGo');
    if (!startBtn) return;
    startBtn.addEventListener('click', () => {
      ov.classList.add('hide');
      window.clearTimeout(overTimer);
      reset();
      livesKey = '';
      running = true;
      updateGo();
      snd(660, 0.12);
    }, { signal: sig });
  };

  const pt = (e: PointerEvent): TrailPt => {
    const r = cv.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, t: performance.now() };
  };

  cv.addEventListener('pointerdown', (e) => {
    down = true;
    swipe = 0;
    trail = [pt(e)];
    try { cv.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  }, { signal: sig });

  cv.addEventListener('pointermove', (e) => {
    if (!down) return;
    const p = pt(e);
    const q = trail[trail.length - 1];
    trail.push(p);
    if (!running || !q) return;
    const dx = p.x - q.x;
    const dy = p.y - q.y;
    const len = Math.hypot(dx, dy);
    if (len < 5) return;
    const ang = Math.atan2(dy, dx);
    for (const o of bags.slice()) {
      const px = o.x - q.x;
      const py = o.y - q.y;
      const u = Math.max(0, Math.min(1, (px * dx + py * dy) / (len * len)));
      if (Math.hypot(px - u * dx, py - u * dy) <= o.r * 0.9) slice(o, ang);
    }
  }, { signal: sig });

  const up = (): void => {
    if (down && running && swipe >= 3) {
      const b = swipe * 10;
      const p = trail[trail.length - 1];
      S.score += b;
      face('wink');
      if (p) pop(p.x, p.y - 30, 'كومبو ×' + String(swipe) + ' +' + String(b), '#f2c14e');
      snd(990, 0.2, 'square', 0.04);
    }
    down = false;
    swipe = 0;
  };
  cv.addEventListener('pointerup', up, { signal: sig });
  cv.addEventListener('pointercancel', up, { signal: sig });

  goBtn.addEventListener('click', () => {
    if (running) return;
    ov.classList.add('hide');
    window.clearTimeout(overTimer);
    reset();
    livesKey = '';
    running = true;
    updateGo();
    snd(660, 0.12);
  }, { signal: sig });

  muBtn.addEventListener('click', () => {
    mute = !mute;
    muBtn.innerHTML = mute ? icon('mute') : icon('sound');
  }, { signal: sig });

  mountGameRank(box, 'coffeeSlice');
  mountGameZoom(box, box.querySelector<HTMLElement>('.bean-ninja') ?? box);
  reset();
  showOv('start');
  updateGo();
  window.setInterval(() => {
    if (abort?.signal.aborted) return;
    const f = box.querySelector<HTMLElement>('#bnOv .face');
    if (f) f.classList.toggle('wink');
  }, 2200);
  rafId = requestAnimationFrame(loop);
}

/** ينظّف اللعبة عند إغلاق التبويب أو تبديله. */
export function stopCoffeeSlice(): void {
  running = false;
  cancelAnimationFrame(rafId);
  rafId = 0;
  abort?.abort();
  abort = null;
}
