/**
 * Learner Feedback Hub (v6.5)
 * Shared modal (#learner-feedback-modal), header/drawer triggers, and inline end-of-unit/exam card.
 * Uses calm, respectful, generic Hebrew with zero hardcoded personal names.
 */
(function (globalScope) {
  const FEEDBACK_CATEGORIES = [
    'משהו לא היה מובן 🤔',
    'רעיון לשיפור 💡',
    'אהבתי מאוד ⭐'
  ];

  const SUCCESS_TOAST_TEXT = 'תודה רבה! ההערה שלך נשלחה ותעזור לנו לשפר את המערכת 💡';

  function escapeFeedbackHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getOpsClient() {
    return globalScope.OpsClient || (typeof window !== 'undefined' ? window.OpsClient : null) || null;
  }

  function notifyToast(msg, type = 'success') {
    if (typeof globalScope.showToast === 'function') {
      globalScope.showToast(msg, type);
    } else if (typeof showToast === 'function') {
      showToast(msg, type);
    }
  }

  const FeedbackHub = {
    _initialized: false,
    _selectedCategory: FEEDBACK_CATEGORIES[0],
    _pendingContextExtra: null,

    init() {
      if (typeof document === 'undefined' || !document.body) return;
      this._ensureModalDom();
      this._bindHeaderButton();
      this._initialized = true;
    },

    _bindHeaderButton() {
      const headerBtn = document.getElementById('global-feedback-btn');
      if (headerBtn) {
        headerBtn.onclick = () => {
          this.openModal({
            contextExtra: { source: 'top_header_button' }
          });
        };
      }
    },

    _ensureModalDom() {
      if (typeof document === 'undefined' || !document.body) return null;
      let modal = document.getElementById('learner-feedback-modal');
      if (modal) return modal;

      modal = document.createElement('div');
      modal.id = 'learner-feedback-modal';
      modal.className = 'learner-feedback-overlay';
      modal.setAttribute('dir', 'rtl');
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'learner-feedback-modal-title');
      modal.style.display = 'none';

      const pillsHtml = FEEDBACK_CATEGORIES.map((cat, idx) => `
        <button
          type="button"
          class="feedback-pill-btn${idx === 0 ? ' active' : ''}"
          data-feedback-category="${escapeFeedbackHtml(cat)}"
          aria-pressed="${idx === 0 ? 'true' : 'false'}"
        >${escapeFeedbackHtml(cat)}</button>
      `).join('');

      modal.innerHTML = `
        <div class="learner-feedback-card">
          <div class="learner-feedback-header">
            <h3 id="learner-feedback-modal-title" class="learner-feedback-title">💬 יש לך הערה, רעיון או משהו שלא היה מובן?</h3>
            <button type="button" id="learner-feedback-close-btn" class="learner-feedback-close-btn" aria-label="סגור חלונית משוב">✕</button>
          </div>
          <p class="learner-feedback-subtitle">
            נשמח לשמוע ממך בקצרה — ההודעה תישלח עם הקשר המסך הנוכחי כדי שנוכל להשתפר מהר.
          </p>
          <div id="learner-feedback-pills" class="feedback-pills-row" role="group" aria-label="בחירת סוג המשוב">
            ${pillsHtml}
          </div>
          <textarea
            id="learner-feedback-textarea"
            class="styled-textarea learner-feedback-textarea"
            dir="rtl"
            rows="4"
            maxlength="1500"
            placeholder="כתוב כאן חופשי מה הפריע לך, מה כדאי לשפר או מה אהבת — ההודעה תגיע ישירות אלינו לשיפור המערכת..."
          ></textarea>
          <div id="learner-feedback-status" class="learner-feedback-status" style="display: none;"></div>
          <div class="learner-feedback-actions">
            <button type="button" id="learner-feedback-cancel-btn" class="secondary-btn">ביטול</button>
            <button type="button" id="learner-feedback-submit-btn" class="primary-btn">
              <span>שלח משוב ✉️</span>
            </button>
          </div>
        </div>
      `;

      document.body.appendChild(modal);
      this._bindModalEvents(modal);
      return modal;
    },

    _bindModalEvents(modal) {
      const closeBtn = modal.querySelector('#learner-feedback-close-btn') || document.getElementById('learner-feedback-close-btn');
      const cancelBtn = modal.querySelector('#learner-feedback-cancel-btn') || document.getElementById('learner-feedback-cancel-btn');
      const submitBtn = modal.querySelector('#learner-feedback-submit-btn') || document.getElementById('learner-feedback-submit-btn');
      const textarea = modal.querySelector('#learner-feedback-textarea') || document.getElementById('learner-feedback-textarea');
      const statusBox = modal.querySelector('#learner-feedback-status') || document.getElementById('learner-feedback-status');
      const pills = modal.querySelectorAll('.feedback-pill-btn');

      if (closeBtn) closeBtn.onclick = () => this.closeModal();
      if (cancelBtn) cancelBtn.onclick = () => this.closeModal();

      modal.onclick = (e) => {
        if (e && e.target === modal) {
          this.closeModal();
        }
      };

      Array.from(pills || []).forEach((pill) => {
        pill.onclick = () => {
          const cat = pill.getAttribute('data-feedback-category') || pill.textContent || FEEDBACK_CATEGORIES[0];
          this._selectedCategory = cat;
          Array.from(pills).forEach((p) => {
            const isActive = p === pill;
            if (p.classList) p.classList.toggle('active', isActive);
            p.setAttribute('aria-pressed', isActive ? 'true' : 'false');
          });
        };
      });

      if (submitBtn && textarea) {
        submitBtn.onclick = async () => {
          const text = String(textarea.value || '').trim();
          if (!text) {
            if (statusBox) {
              statusBox.style.display = 'block';
              statusBox.className = 'learner-feedback-status warning';
              statusBox.textContent = 'אנא כתוב כמה מילים לפני השליחה.';
            }
            if (typeof textarea.focus === 'function') textarea.focus();
            return;
          }

          const opsClient = getOpsClient();
          if (!opsClient || typeof opsClient.sendFeedback !== 'function') {
            if (statusBox) {
              statusBox.style.display = 'block';
              statusBox.className = 'learner-feedback-status error';
              statusBox.textContent = 'שירות השליחה אינו זמין כרגע.';
            }
            return;
          }

          const defaultHtml = '<span>שלח משוב ✉️</span>';
          submitBtn.disabled = true;
          submitBtn.innerHTML = '<span>שולח משוב...</span>';
          if (statusBox) statusBox.style.display = 'none';

          try {
            const result = await opsClient.sendFeedback({
              category: this._selectedCategory,
              message: text,
              contextExtra: this._pendingContextExtra || { source: 'feedback_modal' }
            });

            if (result && result.ok) {
              textarea.value = '';
              if (statusBox) statusBox.style.display = 'none';
              this.closeModal();
              notifyToast(SUCCESS_TOAST_TEXT, 'success');
            } else if (statusBox) {
              statusBox.style.display = 'block';
              statusBox.className = 'learner-feedback-status error';
              statusBox.textContent = (result && result.error) || 'לא ניתן היה לשלוח את המשוב כרגע. נסה שוב בעוד רגע.';
            }
          } finally {
            submitBtn.disabled = false;
            submitBtn.innerHTML = defaultHtml;
          }
        };
      }
    },

    openModal(options = {}) {
      if (typeof document === 'undefined' || !document.body) return;
      const modal = this._ensureModalDom();
      if (!modal) return;

      this._pendingContextExtra = options && options.contextExtra ? options.contextExtra : { source: 'feedback_modal' };
      if (options && options.defaultCategory && FEEDBACK_CATEGORIES.includes(options.defaultCategory)) {
        this._selectedCategory = options.defaultCategory;
      }

      const statusBox = modal.querySelector('#learner-feedback-status') || document.getElementById('learner-feedback-status');
      if (statusBox) {
        statusBox.style.display = 'none';
        statusBox.textContent = '';
      }

      modal.style.display = 'flex';
      if (modal.classList) modal.classList.add('open');

      const textarea = modal.querySelector('#learner-feedback-textarea') || document.getElementById('learner-feedback-textarea');
      if (textarea && typeof textarea.focus === 'function') {
        textarea.focus();
      }
    },

    closeModal() {
      if (typeof document === 'undefined') return;
      const modal = document.getElementById('learner-feedback-modal');
      if (!modal) return;
      modal.style.display = 'none';
      if (modal.classList) modal.classList.remove('open');
    },

    renderInlineFeedbackCard(container, contextLabel = '') {
      if (!container || typeof document === 'undefined') return null;

      let selectedCategory = FEEDBACK_CATEGORIES[0];
      const card = document.createElement('div');
      card.className = 'inline-feedback-card';
      card.setAttribute('dir', 'rtl');

      const pillsHtml = FEEDBACK_CATEGORIES.map((cat, idx) => `
        <button
          type="button"
          class="feedback-pill-btn inline-feedback-pill${idx === 0 ? ' active' : ''}"
          data-feedback-category="${escapeFeedbackHtml(cat)}"
          aria-pressed="${idx === 0 ? 'true' : 'false'}"
        >${escapeFeedbackHtml(cat)}</button>
      `).join('');

      card.innerHTML = `
        <div class="inline-feedback-title">💬 איך היה? משהו לא היה מובן או יש רעיון לשיפור?</div>
        <div class="feedback-pills-row inline-feedback-pills">${pillsHtml}</div>
        <div class="inline-feedback-input-row">
          <textarea
            class="styled-textarea inline-feedback-textarea"
            dir="rtl"
            rows="2"
            maxlength="1500"
            placeholder="כתוב כאן משוב קצר (אופציונלי)..."
          ></textarea>
          <button type="button" class="primary-btn inline-feedback-send-btn">
            <span>שלח משוב ✉️</span>
          </button>
        </div>
        <div class="learner-feedback-status inline-feedback-status" style="display: none;"></div>
      `;

      container.innerHTML = '';
      container.appendChild(card);

      const pills = card.querySelectorAll('.inline-feedback-pill');
      const textarea = card.querySelector('.inline-feedback-textarea');
      const sendBtn = card.querySelector('.inline-feedback-send-btn');
      const statusBox = card.querySelector('.inline-feedback-status');

      Array.from(pills || []).forEach((pill) => {
        pill.onclick = () => {
          selectedCategory = pill.getAttribute('data-feedback-category') || pill.textContent || FEEDBACK_CATEGORIES[0];
          Array.from(pills).forEach((p) => {
            const active = p === pill;
            if (p.classList) p.classList.toggle('active', active);
            p.setAttribute('aria-pressed', active ? 'true' : 'false');
          });
        };
      });

      if (sendBtn && textarea) {
        sendBtn.onclick = async () => {
          const text = String(textarea.value || '').trim();
          if (!text) {
            if (statusBox) {
              statusBox.style.display = 'block';
              statusBox.className = 'learner-feedback-status warning';
              statusBox.textContent = 'אנא כתוב הערה קצרה לפני השליחה.';
            }
            if (typeof textarea.focus === 'function') textarea.focus();
            return;
          }

          const opsClient = getOpsClient();
          if (!opsClient || typeof opsClient.sendFeedback !== 'function') {
            if (statusBox) {
              statusBox.style.display = 'block';
              statusBox.className = 'learner-feedback-status error';
              statusBox.textContent = 'ערוץ השליחה אינו זמין כרגע.';
            }
            return;
          }

          const defaultHtml = '<span>שלח משוב ✉️</span>';
          sendBtn.disabled = true;
          sendBtn.innerHTML = '<span>שולח...</span>';
          if (statusBox) statusBox.style.display = 'none';

          try {
            const result = await opsClient.sendFeedback({
              category: selectedCategory,
              message: text,
              contextExtra: {
                source: 'inline_completion_card',
                contextLabel: String(contextLabel || '').slice(0, 160)
              }
            });

            if (result && result.ok) {
              textarea.value = '';
              if (statusBox) {
                statusBox.style.display = 'block';
                statusBox.className = 'learner-feedback-status success';
                statusBox.textContent = SUCCESS_TOAST_TEXT;
              }
              notifyToast(SUCCESS_TOAST_TEXT, 'success');
            } else if (statusBox) {
              statusBox.style.display = 'block';
              statusBox.className = 'learner-feedback-status error';
              statusBox.textContent = (result && result.error) || 'לא ניתן היה לשלוח את המשוב כרגע.';
            }
          } finally {
            sendBtn.disabled = false;
            sendBtn.innerHTML = defaultHtml;
          }
        };
      }

      return card;
    }
  };

  globalScope.FeedbackHub = FeedbackHub;
})(typeof window !== 'undefined' ? window : globalThis);
