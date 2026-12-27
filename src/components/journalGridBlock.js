/**
 * Journal Grid Block Component - Adaptive AI Learning System (v6.5)
 * Single-event free-text accounting journal flow:
 * Event -> Free-Text Journal Entry -> Thinking-First Hint / AI Evaluation + Compact Offline Fallback
 * Updated: 2026-12-27 19:57
 */

/**
 * Escapes HTML special characters for safe rendering inside template strings.
 * @param {*} text
 * @returns {string}
 */
function escapeJournalHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Resolves a clear, specific Hebrew business-event description from the block,
 * filtering out empty or generic placeholder instructions.
 * @param {object} block
 * @returns {string}
 */
function resolveJournalEventText(block) {
  const genericSet = new Set([
    'ערוך פקודת יומן',
    'רשום פקודת יומן',
    'פקודת יומן',
    'רישום פקודת יומן',
    'רישום פקודת יומן ממוחשבת'
  ]);

  const normalizeCandidate = (val) => String(val || '').replace(/\s+/g, ' ').trim();
  const isGeneric = (val) => {
    const clean = normalizeCandidate(val).replace(/[:.!]+$/g, '').trim();
    return !clean || genericSet.has(clean);
  };

  const candidates = [
    block?.instruction,
    block?.scenario,
    block?.description,
    block?.title
  ];

  for (const candidate of candidates) {
    const text = normalizeCandidate(candidate);
    if (!isGeneric(text)) {
      return text;
    }
  }

  const rows = Array.isArray(block?.expected_rows) ? block.expected_rows : [];
  const totalAmount = rows.reduce((sum, r) => sum + (Number(r?.debit) || 0), 0);
  const titleClean = normalizeCandidate(block?.title);
  if (titleClean && totalAmount > 0) {
    return `${titleClean} בסך ${totalAmount.toLocaleString('he-IL')} ₪ — זהה אילו חשבונות הושפעו בעסק ורשום פקודת יומן מתאימה.`;
  }
  if (totalAmount > 0) {
    return `התקיימה פעולה עסקית בסך ${totalAmount.toLocaleString('he-IL')} ₪ — זהה מי קיבל או גדל (חובה) ומי שילם או נתן (זכות).`;
  }
  return 'התקיימה פעולה עסקית בספרי העסק — זהה את החשבונות המעורבים בחובה ובזכות כולל סכומים.';
}

/**
 * Precomputes a compact deterministic fallback explanation from expected_rows (zero AI calls on load).
 * @param {object} block
 * @returns {string}
 */
function buildCompactJournalFallback(block) {
  const rows = Array.isArray(block?.expected_rows) ? block.expected_rows : [];
  const debitParts = [];
  const creditParts = [];

  rows.forEach((row) => {
    const acc = String(row?.account || '').trim();
    const debit = Number(row?.debit) || 0;
    const credit = Number(row?.credit) || 0;
    if (!acc) return;
    if (debit > 0) {
      debitParts.push(`${acc} (${debit.toLocaleString('he-IL')} ₪)`);
    }
    if (credit > 0) {
      creditParts.push(`${acc} (${credit.toLocaleString('he-IL')} ₪)`);
    }
  });

  const parts = [];
  if (debitParts.length > 0) {
    parts.push(`חובה: ${debitParts.join(' + ')}`);
  }
  if (creditParts.length > 0) {
    parts.push(`זכות: ${creditParts.join(' + ')}`);
  }

  const summary = parts.length > 0
    ? `הפקודה הצפויה: ${parts.join(' | ')}.`
    : 'ודא שמופיעים גם צד החובה וגם צד הזכות באותו סכום כולל.';

  const extra = String(block?.explanation || '').trim();
  return extra ? `${summary} ${extra}` : summary;
}

/**
 * Returns a thinking-first analogous everyday example without spoiling the current
 * question's exact accounts, amounts, or final answer.
 * @param {object} block
 * @returns {string}
 */
function buildAnalogousThinkingHint(block) {
  const rows = Array.isArray(block?.expected_rows) ? block.expected_rows : [];
  const eventText = resolveJournalEventText(block);
  const fullContext = `${eventText} ${rows.map(r => r?.account || '').join(' ')}`;

  const normalize = (s) => String(s || '').replace(/["'״׳,.\-]/g, ' ').replace(/\s+/g, ' ').trim();
  const normHint = normalize(block?.hint);

  // Use custom block.hint only if it exists and does NOT reveal expected accounts or exact amounts
  if (normHint && normHint.length >= 12) {
    const leaksAccount = rows.some((r) => {
      const acc = normalize(r?.account);
      return acc.length >= 3 && normHint.includes(acc);
    });
    const leaksAmount = rows.some((r) => {
      const amt = Math.max(Number(r?.debit) || 0, Number(r?.credit) || 0);
      if (amt <= 0) return false;
      const rawAmt = String(amt);
      const formattedAmt = amt.toLocaleString('en-US');
      return String(block.hint).includes(rawAmt) || String(block.hint).includes(formattedAmt);
    });
    if (!leaksAccount && !leaksAmount) {
      return String(block.hint).trim();
    }
  }

  if (/מע"מ|מעמ/.test(fullContext)) {
    return 'חשוב על דוגמה דומה: אם בעל בית קפה קנה מכונת אספרסו בתוספת מע"מ — מחיר המכונה נטו ומס התשומות נכנסים לעסק (חובה), והסכום הכולל שיצא לתשלום נרשם בצד השני (זכות).';
  }
  if (/שותף|עסקה משותפת|חו"ז|שגיר|עמלה|דמי ניהול/.test(fullContext)) {
    return 'חשוב על דוגמה דומה: אם שני חברים פתחו דוכן לימונדה משותף ואחד מהם שילם על הלימונים מחשבונו — הפרויקט המשותף קיבל את העלות (חובה), ומי שמימן או זכאי להחזר נרשם כמזוכה (זכות).';
  }
  if (/בנק|עו"ש|עוש|שיק|העברה/.test(fullContext)) {
    return 'חשוב על דוגמה דומה: אם חנות פרחים הזמינה מדפים חדשים ושילמה בצ\'ק — המדפים שהתווספו לעסק נרשמים בחובה, והחשבון שממנו יצא הכסף נרשם בזכות.';
  }
  if (/ספק/.test(fullContext)) {
    return 'חשוב על דוגמה דומה: אם חנות ספרים קיבלה משלוח ספרים בהקפה בלי לשלם עדיין — המלאי שנכנס לעסק נרשם בחובה, והגורם שלו חייבים את הכסף נרשם בזכות.';
  }
  if (/לקוח|מכיר|הכנס/.test(fullContext)) {
    return 'חשוב על דוגמה דומה: אם סטודיו לצילום ביצע צילומים וקיבל תמורה — האמצעי שקיבל את הכסף או הזכות לגבות נרשם בחובה, ומקור ההכנסה מהפעילות נרשם בזכות.';
  }
  if (/קופה|מזומן/.test(fullContext)) {
    return 'חשוב על דוגמה דומה: אם בעל מאפייה קנה תנור חדש במזומן — מה שנכנס לעסק נרשם בחובה, ומאיפה שיצא הכסף נרשם בזכות.';
  }

  return 'חשוב על דוגמה דומה: בכל פעולה עסקית שאל את עצמך שתי שאלות — מה נכנס לעסק או מהווה עלות (חובה), ומאיזה מקור יצא הכסף או למי נוצרה זכות (זכות), וודא ששני הצדדים מאוזנים באותו סכום.';
}

/**
 * Evaluates a learner's free-text journal entry locally when AI is offline or invalid.
 * Checks normalized expected account keywords and amounts.
 * @param {string} userText
 * @param {Array} expectedRows
 * @returns {boolean}
 */
function evaluateJournalLocally(userText, expectedRows) {
  const rows = Array.isArray(expectedRows) ? expectedRows : [];
  if (!userText || rows.length === 0) return false;

  const normalizeText = (s) => String(s || '')
    .toLowerCase()
    .replace(/["'״׳`.,:;()\[\]{}\-_/\\₪]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const stopWords = new Set(['של', 'על', 'את', 'עם', 'או', 'מ', 'ב', 'ל', 'ה', 'עבור']);
  const normalizedUser = normalizeText(userText);
  const compactNumbersUser = String(userText || '').replace(/,/g, '');

  return rows.every((row) => {
    const amount = Math.max(Number(row?.debit) || 0, Number(row?.credit) || 0);
    if (amount > 0) {
      const amountRegex = new RegExp(`(^|\\D)${amount}(\\D|$)`);
      if (!amountRegex.test(compactNumbersUser)) {
        return false;
      }
    }

    const accTokens = normalizeText(row?.account)
      .split(' ')
      .filter((t) => t.length >= 2 && !stopWords.has(t));

    if (accTokens.length === 0) return true;
    return accTokens.some((token) => normalizedUser.includes(token));
  });
}

/**
 * בלוק 6: פקודת יומן פתוחה מבוססת אירוע עסקי ו-AI (journal_grid)
 */
function renderJournalGridBlock(container, block) {
  const rows = Array.isArray(block?.expected_rows) ? block.expected_rows : [];
  const eventText = resolveJournalEventText(block);
  const compactFallback = buildCompactJournalFallback(block);
  const thinkingHint = buildAnalogousThinkingHint(block);

  container.innerHTML = `
    <div class="journal-block-card" dir="rtl">
      <div class="journal-event-card" style="background: #eff6ff; border: 1px solid var(--primary-border, #bfdbfe); border-right: 4px solid var(--primary, #2563eb); border-radius: var(--radius-sm, 10px); padding: 1rem 1.2rem; display: flex; flex-direction: column; gap: 0.45rem;">
        <div style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.95rem; font-weight: 800; color: var(--primary, #1d4ed8);">
          <span class="journal-pencil-icon">📝</span>
          <span>להלן אירוע שהתקיים בעסק:</span>
        </div>
        <div class="journal-event-text" style="font-size: 1.15rem; font-weight: 700; color: var(--text-primary, #0f172a); line-height: 1.6;">
          ${escapeJournalHtml(eventText)}
        </div>
        <div style="font-size: 0.98rem; font-weight: 700; color: var(--text-secondary, #334155); margin-top: 0.2rem;">
          נדרש לרשום פקודת יומן לחובה ולזכות:
        </div>
      </div>

      <textarea
        class="styled-textarea journal-answer-textarea"
        dir="rtl"
        rows="4"
        placeholder="כתוב כאן את פקודת היומן (לדוגמה: מה נרשם בחובה ומה בזכות, כולל סכום)..."
      ></textarea>

      <div class="journal-actions-row">
        <div style="display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center;">
          <button class="primary-btn journal-check-btn" type="button">
            <span>בדוק פקודה ✨</span>
          </button>
          <button class="secondary-btn journal-hint-btn" type="button">
            <span>💡 רמז לפיתוח חשיבה</span>
          </button>
        </div>

        <div class="journal-hint-box" style="display: none; width: 100%; background: #fffbeb; border: 1px solid #fde68a; border-right: 4px solid #f59e0b; color: #92400e; padding: 0.9rem 1.1rem; border-radius: var(--radius-sm, 10px); font-size: 0.98rem; line-height: 1.6;">
          <strong>💡 כיוון לחשיבה (דוגמה דומה):</strong> ${escapeJournalHtml(thinkingHint)}
        </div>

        <div class="journal-feedback-msg" style="display: none;"></div>
      </div>
    </div>
  `;

  const textarea = container.querySelector('.journal-answer-textarea');
  const checkBtn = container.querySelector('.journal-check-btn');
  const hintBtn = container.querySelector('.journal-hint-btn');
  const hintBox = container.querySelector('.journal-hint-box');
  const fbMsg = container.querySelector('.journal-feedback-msg');

  if (hintBtn && hintBox) {
    hintBtn.onclick = () => {
      const isHidden = hintBox.style.display === 'none';
      hintBox.style.display = isHidden ? 'block' : 'none';
    };
  }

  if (checkBtn && textarea && fbMsg) {
    checkBtn.onclick = async () => {
      const userAnswer = textarea.value.trim();
      if (!userAnswer) {
        fbMsg.style.display = 'block';
        fbMsg.className = 'journal-feedback-msg warning';
        fbMsg.textContent = 'אנא כתוב את פקודת היומן (חובה, זכות וסכום) לפני הבדיקה.';
        textarea.focus();
        return;
      }

      const defaultBtnHtml = '<span>בדוק פקודה ✨</span>';
      checkBtn.disabled = true;
      checkBtn.innerHTML = '<span>בודק את הפקודה...</span>';
      fbMsg.style.display = 'block';
      fbMsg.className = 'journal-feedback-msg';
      fbMsg.style.background = '#f8fafc';
      fbMsg.style.color = '#475569';
      fbMsg.style.border = '1px dashed #94a3b8';
      fbMsg.textContent = 'בודק את פקודת היומן...';

      const evalPrompt = `You are a clear, accurate, respectful accounting exercise grader.
Business event:
"${eventText}"

Correct Journal Entry (פקודת יומן) rows — Debit (חובה) and Credit (זכות):
${JSON.stringify(rows)}

Learner answer:
"${userAnswer}"

Check whether the learner correctly identifies the Debit (חובה) account(s), the Credit (זכות) account(s), and matching amounts (even with free wording or different row order).
LANGUAGE RULE: "feedback" MUST be 1-2 short, clear, respectful sentences in 100% natural, grammatically correct Israeli Hebrew, addressing the learner in second person with ZERO hardcoded personal names.
Return ONLY a valid JSON object (no markdown, no extra text):
{
  "isCorrect": true,
  "verdict": "נכון",
  "feedback": "Short, clear, respectful explanation in Israeli Hebrew (1-2 sentences)"
}
"verdict" MUST be exactly "נכון" or "לא נכון", matching "isCorrect".`;

      let rawReply = '';
      try {
        if (typeof callGroqPreferredAI === 'function') {
          rawReply = await callGroqPreferredAI(evalPrompt, { jsonMode: true, temperature: 0.2 });
        } else if (typeof callMultiTierAI === 'function') {
          rawReply = await callMultiTierAI(evalPrompt, { jsonMode: true, temperature: 0.2 });
        }

        if ((!rawReply || !String(rawReply).trim()) && typeof callMultiTierAI === 'function' && typeof callGroqPreferredAI === 'function') {
          rawReply = await callMultiTierAI(evalPrompt, { jsonMode: true, temperature: 0.2 });
        }
      } catch (err) {
        console.warn('[journalGridBlock] AI evaluation failed, using local fallback:', err);
        rawReply = '';
      } finally {
        checkBtn.disabled = false;
        checkBtn.innerHTML = defaultBtnHtml;
      }

      let parsed = null;
      if (rawReply) {
        try {
          if (typeof AIService !== 'undefined' && typeof AIService.cleanAndParseJSON === 'function') {
            parsed = AIService.cleanAndParseJSON(rawReply);
          } else {
            parsed = JSON.parse(rawReply);
          }
        } catch (_parseErr) {
          parsed = null;
        }
      }

      const hasValidAiResult =
        parsed &&
        typeof parsed === 'object' &&
        (typeof parsed.isCorrect === 'boolean' || parsed.verdict === 'נכון' || parsed.verdict === 'לא נכון') &&
        typeof parsed.feedback === 'string' &&
        parsed.feedback.trim().length > 0;

      const isCorrect = hasValidAiResult
        ? (typeof parsed.isCorrect === 'boolean' ? parsed.isCorrect : parsed.verdict === 'נכון')
        : evaluateJournalLocally(userAnswer, rows);

      const feedbackText = hasValidAiResult
        ? parsed.feedback.trim()
        : compactFallback;

      fbMsg.style.cssText = 'display: block;';
      if (isCorrect) {
        fbMsg.className = 'journal-feedback-msg success';
        fbMsg.innerHTML = `
          <div style="font-size: 1.05rem; font-weight: 800; margin-bottom: 0.35rem;">נכון ✅</div>
          <div style="font-weight: 600; line-height: 1.55;">${escapeJournalHtml(feedbackText)}</div>
        `;
        if (typeof SoundService !== 'undefined' && typeof SoundService.playSuccessSound === 'function') {
          SoundService.playSuccessSound();
        }
      } else {
        fbMsg.className = 'journal-feedback-msg warning';
        fbMsg.innerHTML = `
          <div style="font-size: 1.05rem; font-weight: 800; margin-bottom: 0.35rem; color: #b91c1c;">לא נכון ❌</div>
          <div style="font-weight: 600; line-height: 1.55;">${escapeJournalHtml(feedbackText)}</div>
        `;
      }
    };
  }
}
