/**
 * AI Eval Block Component - Adaptive AI Learning System
 * Updated: 2026-12-27 19:57
 */

/**
 * בלוק 9: שאלה פתוחה עם בדיקת AI מעצימה (ai_eval_qa)
 */
function renderAiEvalBlock(container, block) {
  if (typeof block._isPassed !== 'boolean') {
    block._isPassed = false;
  }

  container.innerHTML = `
    <div class="ai-eval-block-card">
      <div class="ai-eval-header">
        <span class="ai-eval-robot-icon">🤖</span>
        <div>
          <h4 class="ai-eval-title">${block.question_title || 'שאלה למחשבה'}</h4>
          <span class="ai-eval-subtitle">כתוב במילים שלך - המאמן יבדוק וייתן משוב מעצים</span>
        </div>
      </div>
      <div class="ai-eval-body">
        <textarea class="styled-textarea ai-eval-textarea" rows="3" placeholder="${block.placeholder || 'כתוב כאן בנחת...'}"></textarea>
        <div class="ai-eval-actions">
          <button class="primary-btn ai-eval-submit-btn" type="button">
            <span>שלח לבדיקת AI מעצימה ✨</span>
          </button>
        </div>
        <div class="ai-eval-feedback-result" style="display: none;"></div>
      </div>
    </div>
  `;

  const btn = container.querySelector('.ai-eval-submit-btn');
  const textarea = container.querySelector('.ai-eval-textarea');
  const fbResult = container.querySelector('.ai-eval-feedback-result');

  if (btn && textarea && fbResult) {
    btn.onclick = async () => {
      const text = textarea.value.trim();
      if (!text) {
        showToast('אנא כתוב כמה מילים לפני השליחה ✍️');
        return;
      }

      btn.disabled = true;
      btn.innerHTML = '<span>בודק בנחת... ⏳</span>';
      fbResult.style.display = 'block';
      fbResult.className = 'ai-eval-feedback-result loading';
      fbResult.style.cssText = 'display: block;';
      fbResult.innerHTML = '<p>מאמן ה-AI מעבד את התשובה שלך... 🤖</p>';

      const evalPrompt = `You are a warm, accurate adaptive-learning pedagogical coach.
Question asked: "${block.question_title}"
Learner answer: "${text}"
Core concept and expected answer: "${block.rubric_for_ai?.core_concept || ''}"
Evaluation rules: ${JSON.stringify(block.rubric_for_ai?.evaluation_rules || [])}

ACCOUNTING ANCHORS: Where relevant, verify exact Israeli bookkeeping terms: Debit (חובה), Credit (זכות), Journal Entry (פקודת יומן), VAT (מע"מ).
LANGUAGE RULE: All learner-facing output ("opening_quote", "explanation", "next_step_or_recap") MUST be in 100% natural, grammatically correct Israeli Hebrew, addressing the learner in second person with ZERO hardcoded personal names.

Honestly evaluate whether the learner's answer is accurate according to the core concept, or incorrect/partial/imprecise.
Return ONLY a valid JSON object (no markdown, no text outside JSON):
{
  "is_accurate": true,
  "opening_quote": "Warm, respectful opening sentence in Israeli Hebrew quoting words directly from the learner's answer",
  "explanation": "If is_accurate is false: clear, simple explanation of why it is not yet accurate and what was mixed up. If true: focused reinforcement explaining why the logic is accurate.",
  "next_step_or_recap": "If is_accurate is false: guiding hint and short question inviting another try. If true: crisp one-sentence recap of the rule learned."
}`;

      let raw = '';
      try {
        raw = await callMultiTierAI(evalPrompt);
      } catch (e) {
        console.error('[ai_eval_qa] Multi-tier AI fallback threw unexpectedly:', e);
      }

      const parsed = raw ? AIService.cleanAndParseJSON(raw) : null;
      btn.disabled = false;

      if (parsed && parsed.is_accurate === false) {
        block._isPassed = false;
        fbResult.className = 'ai-eval-feedback-result warning';
        fbResult.style.cssText = 'display: block; border-right: 4px solid #d97706; background: #fffbeb; color: #92400e; padding: 1rem; border-radius: 12px; margin-top: 0.8rem;';
        fbResult.innerHTML = `
          <div style="margin-bottom: 0.45rem;">🔍 <strong>בוא נדייק יחד:</strong></div>
          <p style="margin: 0.35rem 0;">${parsed.opening_quote || ''}</p>
          <p style="margin: 0.35rem 0;"><strong>למה זה עדיין לא מדויק?</strong> ${parsed.explanation || ''}</p>
          <p style="margin: 0.35rem 0;"><strong>💡 כיוון לניסיון הבא:</strong> ${parsed.next_step_or_recap || ''}</p>
        `;
        btn.innerHTML = '<span>נסה לענות שוב לפי ההכוונה ✍️</span>';
        textarea.focus();
      } else {
        block._isPassed = true;
        const words = text.split(/\s+/).slice(0, 4).join(' ');
        const fallbackText = raw || `כל הכבוד! נהדר לראות שכתבת "${words}...". ההסבר שלך נוגע בדיוק בעניין המרכזי.`;
        const mainParagraph = parsed
          ? `${parsed.opening_quote || ''} ${parsed.explanation || ''}`.trim()
          : fallbackText;
        const recapText = parsed
          ? (parsed.next_step_or_recap || block.rubric_for_ai?.core_concept || '')
          : (block.rubric_for_ai?.core_concept || 'הבנת את העיקרון המרכזי של היחידה');

        fbResult.className = 'ai-eval-feedback-result success';
        fbResult.style.cssText = 'display: block;';
        fbResult.innerHTML = `
          <div class="ai-coach-bubble">
            <div class="ai-bubble-badge">🌟 <strong>תשובה מדויקת ומעולה!</strong></div>
            <p class="ai-bubble-content">${mainParagraph}</p>
            <div style="margin-top:0.6rem; padding:0.6rem 0.9rem; background:rgba(16,185,129,0.12); border-radius:8px;">
              <strong>📌 סיכום העיקרון שפיצחת:</strong> ${recapText}
            </div>
          </div>
        `;
        btn.innerHTML = '<span>התשובה אושרה בהצלחה! ✅</span>';
        SoundService.playSuccessSound();
      }
    };
  }
}
