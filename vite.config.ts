import { defineConfig } from 'vite';

/**
 * إعداد Vite لواجهة SANA.
 *
 * base: './'
 *   مسارات نسبية ⇒ نفس الحزمة الناتجة تعمل من جذر النطاق أو من مسار فرعي
 *   (Cloudflare Pages أو GitHub Pages) بلا تعديل.
 *
 * server.host: true
 *   يسمح بفتح المعاينة من الهاتف على نفس الشبكة، وهو مفيد لاختبار رحلة QR
 *   الحقيقية (مسح الرمز → صفحة SANA).
 *
 * build.rollupOptions.input
 *   صفحتان: index.html (تطبيق SANA) و menu.html (صفحة المنيو المستقلة بالثيم الجديد).
 *   المسارات نسبية لجذر المشروع (Vite يحلّها تلقائياً).
 */
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    target: 'es2022',
    rollupOptions: {
      input: {
        main: './index.html',
        menu: './menu.html',
      },
    },
    /**
     * تصغير CSS مُعطَّل عن قصد:
     * ملفات الأنماط في SANA منقولة حرفياً من كتلة <style> في الملف الأصلي،
     * وهي مضغوطة سطراً واحداً أصلاً. تعطيل التصغير يجعل CSS الناتج مطابقاً
     * للأصل بلا أي تحويل (مثل دمج القواعد أو تحويل الألوان)، وهذا يحمي
     * الهوية البصرية المعتمدة. الحجم المتأثر لا يُذكر (~12KB، والفرق في gzip مهمل).
     * تصغير JavaScript يبقى مُفعَّلاً بشكل طبيعي.
     */
    cssMinify: false,
  },
  server: {
    host: true,
    port: 5173,
  },
});
