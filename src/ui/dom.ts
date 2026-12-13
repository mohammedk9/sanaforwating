/**
 * أدوات DOM صغيرة مشتركة.
 * في الملف الأصلي كانت الدالة $ و دالة toast معرّفتين مرة واحدة على مستوى الصفحة،
 * وهنا نحفظ ذلك مع تعريفهما في مكان واحد يستورده كل من يحتاجه.
 * أسماء المعرّفات (#id) لم تتغير، لذلك سلوك الواجهة مطابق للملف الأصلي.
 */

/** يعيد أول عنصر مطابق للمحدد، أو null إن لم يوجد. */
export function $<T extends Element = Element>(selector: string): T | null {
  return document.querySelector<T>(selector);
}

/** يعيد كل العناصر المطابقة كمصفوفة عادية. */
export function $$<T extends Element = Element>(selector: string): T[] {
  return Array.from(document.querySelectorAll<T>(selector));
}

/** تعقيم نص قبل إدخاله في innerHTML (أسماء اللاعبين والعناوين القادمة من المستخدمين). */
export function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

let toastTimer: number | undefined;

/** رسالة قصيرة أسفل الشاشة (نفس مدة النسخة الأصلية: 2.6 ثانية). */
export function toast(message: string): void {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 2600);
}

/** تأخير قابل للإلغاء للألعاب الخفيفة: يعيد دالة إلغاء، ويتجاهل النداء بعد الإلغاء. */
export function safeDelay(ms: number, fn: () => void): () => void {
  let cancelled = false;
  const id = window.setTimeout(() => { if (!cancelled) fn(); }, ms);
  return () => { cancelled = true; window.clearTimeout(id); };
}

/** يمرّر الشاشة بهدوء حتى يُصبح العنصر مرئيًا (مثل نموذج تعديل يُفتح أعلى القائمة). */
export function scrollToElement(el: Element | null): void {
  if (!el) return;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
}

/** قراءة/كتابة رقم من localStorage بأمان (لأفضل النتائج المحلية). */
export function readNumber(key: string): number {
  try {
    const value = Number(localStorage.getItem(key) ?? '');
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch { return 0; }
}

export function writeNumberBest(key: string, value: number): boolean {
  try {
    const current = readNumber(key);
    if (value <= current) return false;
    localStorage.setItem(key, String(Math.round(value)));
    return true;
  } catch { return false; }
}

/** هل يعمل داخل تطبيق مثبت (standalone)؟ */
export function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (window.navigator as unknown as { standalone?: boolean }).standalone === true;
}
