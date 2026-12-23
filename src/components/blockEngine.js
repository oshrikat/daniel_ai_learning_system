// ============================================================================
// 6.5. מנוע הבלוקים הדינמי - תקן בלוקים (Dynamic Block Engine v1.0)
// ============================================================================

/**
 * דיספצ'ר ראשי לרינדור בלוק לימוד
 * @param {object} block - אובייקט הבלוק לפי מפרט LESSON_ENGINE_SPEC
 * @param {number} index - אינדקס הבלוק ביחידה
 * @param {object} unit - יחידת הלימוד
 * @returns {HTMLElement}
 */
function renderBlock(block, index, unit, exerciseStep = null) {
  const container = document.createElement('div');
  container.className = `lesson-block block-type-${block.type || 'text'}`;

  switch (block.type) {
    case 'text':
      renderTextBlock(container, block);
      break;
    case 'compare':
      renderCompareBlock(container, block);
      break;
    case 'callout':
      renderCalloutBlock(container, block);
      break;
    case 'interactive_scale':
      renderScaleBlock(container, block);
      break;
    case 'checklist_steps':
      renderChecklistBlock(container, block);
      break;
    case 'journal_grid':
      renderJournalGridBlock(container, block);
      break;
    case 'spreadsheet_task':
      renderSpreadsheetBlock(container, block);
      break;
    case 'exercise':
      renderExerciseBlock(container, block, exerciseStep);
      break;
    case 'ai_eval_qa':
      renderAiEvalBlock(container, block);
      break;
    default:
      container.innerHTML = `<p class="block-text-content">${block.content || ''}</p>`;
  }

  return container;
}

/**
 * בלוק 1: כותרת וטקסט (text)
 */
function renderTextBlock(container, block) {
  const p = document.createElement('p');
  p.className = `block-text-content style-${block.style || 'normal'}`;
  p.textContent = block.content || '';
  container.appendChild(p);
}

/**
 * בלוק 2: כרטיס השוואה נכון מול שגוי (compare)
 */
function renderCompareBlock(container, block) {
  const good = block.good || { label: 'נכון', desc: '' };
  const bad = block.bad || { label: 'טעות נפוצה', desc: '' };
  container.innerHTML = `
    ${block.title ? `<h4 class="block-section-title">${block.title}</h4>` : ''}
    <div class="block-compare-grid">
      <div class="compare-card compare-good">
        <div class="compare-badge good-badge">✅ ${good.label}</div>
        <p class="compare-desc">${good.desc}</p>
      </div>
      <div class="compare-card compare-bad">
        <div class="compare-badge bad-badge">❌ ${bad.label}</div>
        <p class="compare-desc">${bad.desc}</p>
      </div>
    </div>
  `;
}

/**
 * בלוק 3: תיבת הדגשה / כלל / טיפ (callout)
 */
function renderCalloutBlock(container, block) {
  const icons = { tip: '💡', rule: '🛡️', warning: '⚠️', info: 'ℹ️' };
  const icon = icons[block.style] || '📌';
  container.innerHTML = `
    <div class="callout-card callout-${block.style || 'info'}">
      <div class="callout-header">
        <span class="callout-icon">${icon}</span>
        <strong class="callout-title">${block.title || 'שים לב'}</strong>
      </div>
      <p class="callout-text">${block.text || ''}</p>
    </div>
  `;
}


/**
 * בלוק 5: צ'ק-ליסט שלבים (checklist_steps)
 */
function renderChecklistBlock(container, block) {
  container.innerHTML = `
    ${block.title ? `<h4 class="block-section-title">${block.title}</h4>` : ''}
    <div class="checklist-items-box">
      ${(block.steps || []).map((step, sIdx) => `
        <label class="checklist-item-row" data-step-idx="${sIdx}">
          <input type="checkbox" class="checklist-checkbox" />
          <span class="checklist-text">${step}</span>
        </label>
      `).join('')}
    </div>
  `;
  container.querySelectorAll('.checklist-checkbox').forEach(cb => {
    cb.addEventListener('change', (e) => {
      const row = e.target.closest('.checklist-item-row');
      if (row) row.classList.toggle('checked', e.target.checked);
    });
  });
}

/**
 * בורח תווים מיוחדים להצגה בטוחה ב-HTML
 * @param {*} str
 * @returns {string}
 */
function escapeSpreadsheetHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * ממיר בלוק spreadsheet_task לפורמט רב-ברירתי (4 אפשרויות + correct_index).
 * תומך לאחור בבלוקים ישנים שמכילים רק expected_numeric_answer.
 * @param {object} block
 * @returns {{ options: string[], correct_index: number }}
 */
function normalizeSpreadsheetMcq(block) {
  const rawOptions = Array.isArray(block?.options) ? block.options : [];
  const cleanedEntries = rawOptions
    .map((opt, rawIdx) => ({ rawIdx, text: String(opt ?? '').trim() }))
    .filter(entry => entry.text.length > 0);
  const hasExplicitCorrectIdx =
    block?.correct_index !== undefined &&
    block?.correct_index !== null &&
    String(block.correct_index).trim() !== '';
  const parsedCorrectIdx = hasExplicitCorrectIdx ? Number(block.correct_index) : NaN;

  if (
    cleanedEntries.length >= 2 &&
    Number.isInteger(parsedCorrectIdx) &&
    parsedCorrectIdx >= 0 &&
    parsedCorrectIdx < rawOptions.length
  ) {
    const mappedIdx = cleanedEntries.findIndex(e => e.rawIdx === parsedCorrectIdx);
    if (mappedIdx >= 0) {
      return {
        options: cleanedEntries.map(e => e.text),
        correct_index: mappedIdx
      };
    }
  }

  const rawAnswer = (
    block?.expected_numeric_answer !== undefined &&
    block?.expected_numeric_answer !== null &&
    String(block.expected_numeric_answer).trim() !== ''
  )
    ? block.expected_numeric_answer
    : (
      block?.expected_answer !== undefined &&
      block?.expected_answer !== null &&
      String(block.expected_answer).trim() !== ''
        ? block.expected_answer
        : 0
    );
  const numericCandidate = Number(rawAnswer);
  const expected = Number.isFinite(numericCandidate) ? numericCandidate : 0;
  const absExpected = Math.abs(expected);

  let step;
  if (absExpected === 0) {
    step = 100;
  } else if (absExpected < 10) {
    step = Number.isInteger(expected) ? 1 : 0.5;
  } else if (absExpected < 100) {
    step = 10;
  } else if (absExpected < 1000) {
    step = 50;
  } else if (absExpected < 5000) {
    step = 200;
  } else if (absExpected < 20000) {
    step = 500;
  } else if (absExpected < 100000) {
    step = 1000;
  } else {
    step = Math.pow(10, Math.floor(Math.log10(absExpected)) - 2) * 5;
  }

  const isInt = Number.isInteger(expected);
  const roundClean = (n) => isInt ? Math.round(n) : Math.round(n * 100) / 100;
  const exactVal = roundClean(expected);

  const seedText = `${block?.title || ''}|${block?.action_prompt || ''}`;
  const targetSlot = Math.abs(Math.round(absExpected) + seedText.length) % 4;
  const neededBelow = Math.min(targetSlot, 3);
  const neededAbove = 3 - neededBelow;

  const candidateValues = new Set([exactVal]);
  const offsets = [];
  for (let b = 1; b <= neededBelow; b++) offsets.push(-b * step);
  for (let a = 1; a <= neededAbove; a++) offsets.push(a * step);
  for (let k = 1; k <= 10; k++) {
    offsets.push((neededAbove + k) * step);
    offsets.push(-(neededBelow + k) * step);
  }

  for (const delta of offsets) {
    if (candidateValues.size >= 4) break;
    const cand = roundClean(exactVal + delta);
    if (exactVal >= 0 && cand < 0) continue;
    candidateValues.add(cand);
  }

  const sortedValues = Array.from(candidateValues).slice(0, 4).sort((a, b) => a - b);
  const correctIndex = sortedValues.indexOf(exactVal);

  const headerText = Array.isArray(block?.table_data?.headers)
    ? block.table_data.headers.join(' ')
    : '';
  const contextText = `${block?.title || ''} ${block?.instructions || ''} ${block?.action_prompt || ''} ${headerText}`;
  const useCurrency = /₪|ש"ח|ש״ח|סכום|יתרה|תשלום|שקל/.test(contextText);
  const suffix = useCurrency ? ' ₪' : '';
  const formatNum = (n) => `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}${suffix}`;

  return {
    options: sortedValues.map(formatNum),
    correct_index: correctIndex >= 0 ? correctIndex : 0
  };
}

/**
 * בלוק 7: משימת גיליון נתונים וחישוב (spreadsheet_task) — פורמט רב-ברירתי
 */
function renderSpreadsheetBlock(container, block) {
  const td = block.table_data || { headers: [], rows: [] };
  const mcq = normalizeSpreadsheetMcq(block);
  const markers = ['א', 'ב', 'ג', 'ד'];
  const explanationText = String(block.explanation || '').trim();

  container.innerHTML = `
    <div class="spreadsheet-block-card" dir="rtl">
      <div class="spreadsheet-header">
        <span class="ss-icon">📊</span>
        <div>
          <h4 class="ss-title">${escapeSpreadsheetHtml(block.title || 'משימת נתונים')}</h4>
          <p class="ss-instructions">${escapeSpreadsheetHtml(block.instructions || '')}</p>
        </div>
      </div>
      <div class="ss-table-wrapper">
        <table class="spreadsheet-grid-table">
          <thead>
            <tr>
              ${(td.headers || []).map(h => `<th>${escapeSpreadsheetHtml(h)}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${(td.rows || []).map(row => `
              <tr>
                ${row.map(cell => `<td>${escapeSpreadsheetHtml(cell)}</td>`).join('')}
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <div class="ss-action-box">
        <label class="ss-prompt-label"><strong>שאלה:</strong> ${escapeSpreadsheetHtml(block.action_prompt || '')}</label>
        <div class="exercise-options-list ss-options-list">
          ${mcq.options.map((opt, oIdx) => `
            <button class="exercise-option-btn ss-option-btn" type="button" data-idx="${oIdx}">
              <span class="option-marker">${markers[oIdx] || oIdx + 1}</span>
              <span class="option-text">${escapeSpreadsheetHtml(opt)}</span>
            </button>
          `).join('')}
        </div>
        ${block.hint ? `
          <div class="ss-input-group">
            <button class="secondary-btn ss-hint-btn" type="button">💡 רמז</button>
          </div>
          <div class="ss-hint-text" style="display: none;">${escapeSpreadsheetHtml(block.hint)}</div>
        ` : ''}
        <div class="ss-feedback-msg" style="display: none;"></div>
      </div>
    </div>
  `;

  const hintBtn = container.querySelector('.ss-hint-btn');
  const hintText = container.querySelector('.ss-hint-text');
  if (hintBtn && hintText) {
    hintBtn.onclick = () => {
      hintText.style.display = hintText.style.display === 'none' ? 'block' : 'none';
    };
  }

  const buttons = container.querySelectorAll('.ss-option-btn');
  const fb = container.querySelector('.ss-feedback-msg');
  buttons.forEach(btn => {
    btn.onclick = () => {
      const chosen = Number(btn.dataset.idx);
      buttons.forEach(b => b.classList.remove('selected', 'correct', 'wrong'));
      btn.classList.add('selected');

      if (!fb) return;
      fb.style.display = 'block';
      if (chosen === mcq.correct_index) {
        btn.classList.add('correct');
        fb.className = 'ss-feedback-msg success';
        fb.textContent = explanationText
          ? `כל הכבוד! תשובה מדויקת ונכונה מאוד 🌟 ${explanationText}`
          : 'כל הכבוד! תשובה מדויקת ונכונה מאוד 🌟';
        if (typeof SoundService !== 'undefined' && SoundService && typeof SoundService.playSuccessSound === 'function') {
          SoundService.playSuccessSound();
        }
      } else {
        btn.classList.add('wrong');
        fb.className = 'ss-feedback-msg error';
        fb.textContent = 'לא בדיוק — בדוק שוב את הנתונים בטבלה ונסה לבחור אפשרות אחרת! 💪';
      }
    };
  });
}

if (typeof window !== 'undefined') {
  window.normalizeSpreadsheetMcq = normalizeSpreadsheetMcq;
  window.renderSpreadsheetBlock = renderSpreadsheetBlock;
}
