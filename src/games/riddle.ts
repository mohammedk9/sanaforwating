/**
 * «لغز سريع» — لعبة خفيفة مستقلة.
 * ثلاثة ألغاز متعاقبة مع تلميحات متدرجة. النقاط حسب الأداء:
 * إجابة أولى بلا تلميح 120، ثم تنقص مع المحاولات والتلميحات (حد أدنى 40).
 * تُسجَّل مرة واحدة في نهاية الجولة (حتى 360 نقطة).
 */
import { $ } from '../ui/dom.ts';
import { recordCasualScore } from '../net/scores.ts';
import { mountBrainRank } from '../ui/gamesRank.ts';
import { mountGameZoom } from '../ui/gameZoom.ts';

interface Riddle { question: string; answers: RegExp; solution: string; hints: string[] }

const RIDDLES: Riddle[] = [
  {
    question: 'شيء كلما أخذت منه كبر، ما هو؟',
    answers: /حفر|حفرة|الحفرة/,
    solution: 'الحفرة',
    hints: ['قد تجده في الأرض.', 'أنت تحفره بيديك أو بآلة.'],
  },
  {
    question: 'ما الذي يمشي بلا قدمين ويدخل الأذن؟',
    answers: /صوت|الصوت/,
    solution: 'الصوت',
    hints: ['لا يُرى بالعين.', 'تسمعه بأذنك كل يوم.'],
  },
  {
    question: 'له أسنان ولا يعض، ما هو؟',
    answers: /مشط|المشط/,
    solution: 'المشط',
    hints: ['تستخدمه كل صباح على شعرك.', 'له أسنان صغيرة مرتبة في صف.'],
  },
];

export function startRiddle(): void {
  const title = $('#gameTitle');
  const content = $('#gameContent');
  if (title) title.textContent = 'لغز سريع';
  if (!content) return;

  content.innerHTML = `
    <div class="riddle-meta"><span id="riddleProgress">اللغز ١ من ٣</span><span id="riddleScore">النقاط: ٠</span></div>
    <div class="question" id="riddleQuestion"></div>
    <div class="field">
      <label for="riddleAnswer">إجابتك</label>
      <input id="riddleAnswer" placeholder="اكتب إجابتك هنا" autocomplete="off">
    </div>
    <div class="game-feedback" id="riddleFeedback" aria-live="polite"></div>
    <div class="game-actions riddle-actions">
      <button type="button" class="btn light game-icon-btn" id="riddleHint">تلميح</button>
      <button type="button" class="btn game-icon-btn" id="checkRiddle">✓ تحقق من الإجابة</button>
      <button type="button" class="btn light game-icon-btn" id="riddleNext" hidden>اللغز التالي ←</button>
    </div>`;

  let index = 0;
  let hintLevel = 0;
  let attempts = 0;
  let solvedCount = 0;
  let roundPoints = 0;
  let recorded = false;

  const feedback = $<HTMLElement>('#riddleFeedback');
  const input = $<HTMLInputElement>('#riddleAnswer');
  const checkBtn = $<HTMLButtonElement>('#checkRiddle');
  const nextBtn = $<HTMLButtonElement>('#riddleNext');
  const hintBtn = $<HTMLButtonElement>('#riddleHint');

  const paint = (): void => {
    const riddle = RIDDLES[index];
    const progress = $('#riddleProgress');
    const score = $('#riddleScore');
    const question = $('#riddleQuestion');
    if (progress) progress.textContent = `اللغز ${index + 1} من ${RIDDLES.length}`;
    if (score) score.textContent = `النقاط: ${roundPoints}`;
    if (question) question.textContent = riddle.question;
    if (input) { input.value = ''; input.disabled = false; }
    if (checkBtn) checkBtn.disabled = false;
    if (hintBtn) { hintBtn.disabled = false; hintBtn.textContent = 'تلميح'; }
    if (nextBtn) nextBtn.hidden = true;
    if (feedback) feedback.textContent = '';
    input?.focus();
  };

  hintBtn?.addEventListener('click', () => {
    const riddle = RIDDLES[index];
    if (!feedback || hintLevel >= riddle.hints.length) {
      if (feedback) feedback.textContent = 'هذا كل ما لدي من تلميحات — ركّز!';
      return;
    }
    feedback.textContent = `تلميح: ${riddle.hints[hintLevel]}`;
    hintLevel++;
    if (hintLevel >= riddle.hints.length && hintBtn) hintBtn.textContent = 'لا تلميحات أخرى';
  });

  const check = (): void => {
    const riddle = RIDDLES[index];
    const value = (input?.value ?? '').trim();
    if (!feedback || !value) {
      if (feedback) feedback.textContent = 'اكتب إجابتك أولاً.';
      input?.focus();
      return;
    }
    attempts++;
    if (riddle.answers.test(value)) {
      solvedCount++;
      const gained = Math.max(40, 120 - (attempts - 1) * 20 - hintLevel * 20);
      roundPoints += gained;
      feedback.textContent = `صحيح! الإجابة هي ${riddle.solution} (+${gained} نقطة)`;
      if (input) input.disabled = true;
      if (checkBtn) checkBtn.disabled = true;
      if (hintBtn) hintBtn.disabled = true;
      if (nextBtn) {
        nextBtn.hidden = false;
        nextBtn.textContent = index === RIDDLES.length - 1 ? 'إنهاء والعب مرة أخرى' : 'اللغز التالي';
      }
      const score = $('#riddleScore');
      if (score) score.textContent = `النقاط: ${roundPoints}`;
      // تسجيل النقاط مرة واحدة في نهاية الجولة (الخادم يضع السقف)
      if (index === RIDDLES.length - 1 && !recorded) {
        recorded = true;
        void recordCasualScore('riddle', roundPoints);
      }
      return;
    }
    feedback.textContent = attempts >= 2
      ? 'قريب؟ جرّب تلميحاً إن علقت.'
      : 'ليست الإجابة — حاول مرة أخرى.';
  };

  checkBtn?.addEventListener('click', check);
  input?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); check(); }
  });
  nextBtn?.addEventListener('click', () => {
    if (index >= RIDDLES.length - 1) {
      index = 0;
      solvedCount = 0;
      roundPoints = 0;
      recorded = false;
    } else {
      index++;
    }
    hintLevel = 0;
    attempts = 0;
    paint();
  });

  mountGameZoom(content as HTMLElement, content as HTMLElement);
  paint();
  mountBrainRank('riddle');
}

export function stopRiddle(): void {
  // اللعبة بلا مؤقّتات — التنظيف يحدث عند تبديل المحتوى.
}
