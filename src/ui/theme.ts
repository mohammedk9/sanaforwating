/**
 * مبدّل الوضع الليلي/النهاري — زر الشمس/القمر في الترويسة.
 * يحفظ الاختيار في الجهاز، ويطبّقه فوراً على الصفحة الحالية،
 * ولا ينقل المستخدم لأي صفحة (كان مربوطاً خطأً بلوحة الإدارة سابقاً).
 */
import { $ } from './dom.ts';
import { icon } from './icons.ts';

const KEY = 'sana.theme';
const MOON = '<svg class="ico" viewBox="0 0 24 24"><path fill="currentColor" d="M12 2.5a9.5 9.5 0 1 0 9.5 9.5c0-.8-.6-1.4-1.4-1.4-.3 0-.6.1-.9.2-.7.3-1.5.1-2-.5s-.6-1.4-.2-2.1c.3-.5.4-1 .4-1.6A4.6 4.6 0 0 0 12 2.5z"/></svg>';
const SUN = '<svg class="ico" viewBox="0 0 24 24"><path fill="currentColor" d="M12 7.2A4.8 4.8 0 1 1 7.2 12 4.8 4.8 0 0 1 12 7.2z"/><path fill="currentColor" d="M11 2.2a1 1 0 0 1 2 0v2a1 1 0 0 1-2 0zm0 17.6a1 1 0 0 1 2 0v2a1 1 0 0 1-2 0zM2.2 11a1 1 0 0 1 0 2h2a1 1 0 0 1 0-2zm17.6 0a1 1 0 0 1 0 2h2a1 1 0 0 1 0-2zM4.6 4.6a1 1 0 0 1 1.4 0l1.4 1.4a1 1 0 0 1-1.4 1.4L4.6 6a1 1 0 0 1 0-1.4zm12 12a1 1 0 0 1 1.4 0l1.4 1.4a1 1 0 0 1-1.4 1.4L16.6 18a1 1 0 0 1 0-1.4zM18 4.6a1 1 0 0 1 0 1.4l-1.4 1.4a1 1 0 0 1-1.4-1.4L16.6 4.6a1 1 0 0 1 1.4 0zM7.4 16.6a1 1 0 0 1 0 1.4l-1.4 1.4a1 1 0 0 1-1.4-1.4L6 16.6a1 1 0 0 1 1.4 0z"/></svg>';

function current(): 'dark' | 'light' {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'dark' || v === 'light') return v;
  } catch { /* ignore */ }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function apply(mode: 'dark' | 'light'): void {
  document.documentElement.dataset.theme = mode;
  const btn = $<HTMLButtonElement>('#themeToggle');
  if (!btn) return;
  btn.innerHTML = mode === 'dark' ? SUN : MOON;
  btn.setAttribute('aria-pressed', String(mode === 'dark'));
  btn.setAttribute('aria-label', mode === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي');
  btn.title = mode === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي';
}

/** تهيئة زر الوضع الليلي (يستدعى مرة واحدة من نقطة الدخول). */
export function initThemeToggle(): void {
  apply(current());
  const btn = $<HTMLButtonElement>('#themeToggle');
  btn?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch { /* ignore */ }
    apply(next);
  });
}

export { icon };
