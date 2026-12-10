<div dir="rtl">

# מאמן ה-AI האישי ללמידה מותאמת (v6.3)

[https://img.shields.io/badge/Version-v6.3-2563EB?style=for-the-badge]
[https://img.shields.io/badge/Architecture-Zero--Secret_Cloud_Gateway-0F766E?style=for-the-badge]
[https://img.shields.io/badge/Storage-Offline--First_IndexedDB_%2B_AES--256-7C3AED?style=for-the-badge]
[https://img.shields.io/badge/Tests-10%2F10_Passing-16A34A?style=for-the-badge]
[https://img.shields.io/badge/AI_Cost-100%25_Free_Tier-F59E0B?style=for-the-badge]

**מערכת למידה אדפטיבית מבוססת בינה מלאכותית (RTL-First), שנבנתה כדי להפוך חומרי לימוד מורכבים, ספרים ומטלות — לחוויית למידה רגועה, מדורגת ואינטראקטיבית בקצב אישי.**

המערכת פועלת ישירות בדפדפן ללא צורך בהתקנה, משלבת מסלולי לימוד מובנים לצד מנוע לימוד אוטומטי מבוסס קובצי PDF ותמונות, ונתמכת בארכיטקטורת ענן מאובטחת (Serverless Gateway) שמאפשרת שימוש מיידי במודלים מתקדמים בחינם ובלי לחשוף מפתחות API בצד הלקוח.

🔗 **כניסה למערכת החיה:** [oshrikat.github.io/daniel_ai_learning_system](https://oshrikat.github.io/daniel_ai_learning_system/)

---

## עיקרי היכולות והחוויה

- **שלושה מסלולי לימוד מלאים:**
  - **מסלול 1 — מיומנויות AI וכלים מעשיים:** למידה פעילה ב-4 שלבים עם נקודות ביקורת והתנסות מודרכת (`data/curriculum_general.js`).
  - **מסלול 2 — יסודות הנהלת חשבונות:** מנוע בלוקים דינמי (Dynamic Block Engine) הכולל מאזן חשבונאי אינטראקטיבי, יומן פקודות דו-צדדי, משימות גיליון אלקטרוני, תרגול מדורג ובדיקת AI פתוחה (`data/curriculum_accounting.js`).
  - **מסלול 3 — עזרה בלימודים (Study Help):** העלאת קובצי PDF או תמונות של ספרי לימוד ודפי עבודה ישירות מהמכשיר, חילוץ טקסט חכם בדפדפן (`PDF.js`) בעיבוד מקטעים (`CHUNK_SIZE = 2`) עם אפשרות ביטול מיידית (`AbortController`), והמרת החומר ליחידת לימוד שלמה.
- **פדגוגיית Beats מותאמת קשב:**
  - **שקופיות מושגים קצרות (Concept Beats):** פירוק חומר עיוני ליחידות מיקרו ברורות, עם סיכום פרק רגוע של עד 3 נקודות קצרות (`pages_summary`).
  - **שיחת "וואטסאפ" עם מורה פרטי (Socratic Tutor):** דיאלוג קצר, בגובה העיניים, שמוביל את הלומד להבנה דרך שאלות מנחות.
  - **פותר שיעורי בית מובנה:** איחוד של עד 12 שאלות מתוך חומרי המקור עם הכוונה צעד-אחר-צעד ומנגנון `1-Beat Lookahead` (טעינה מוקדמת ברקע של השלב הבא לחוויה חלקה ללא המתנה).
  - **מבחן סיכום אוטומטי:** בדיקת שליטה בסיום היחידה ושמירת הישגים.
- **עוזר AI צדדי בתצוגת Split-View:** בועת עזרה חכמה שנפתחת לצד התוכן מבלי לטשטש או להסתיר את השקופית הנוכחית, ומכירה בזמן אמת את ההקשר שהלומד נמצא בו (`src/components/globalAiBubble.js`).
- **הגנה על הקשב ומעטפת משפחתית:**
  - **מצב רגוע (Calm Mode):** ריווח נקי, זרימה אנכית בעמודה אחת (`1fr`) והפחתת עומס חזותי.
  - **שומר שבת אוטומטי:** מסך כיסוי מכבד בכניסת שבת עם אפשרות מעקף מוגנת למלווים.
  - **אזור מלווים והדרכה:** ניהול מפתחות, גיבויים, סנכרון ושליטה במצב המערכת.

---

## ארכיטקטורה ואבטחה (Zero-Secret & Offline-First)

- **שכבת אחסון מקומית חסינת קריסות:**
  - **`localStorage` (`LocalRepo`):** שמירה מיידית (`0ms`) של מצב ההתקדמות וההגדרות.
  - **`IndexedDB` (`StudySnapshotsIDB`):** שמירת תמונות וצילומי עמודים פעילים בנפח גבוה, עם ניקוי אוטומטי בסיום יחידה למניעת חריגת מכסה (`QuotaExceededError`).
  - **שכבת DB מודולרית ב-3 רמות:** תמיכה בסנכרון מול GitHub Gist, Firebase או REST מותאם (`src/db/`), תוך סינון קפדני (`sanitizeStateForCloudStorage`) שמונע זליגת מפתחות או הגדרות רגישות לענן.
  - **כספת מוצפנת לגיבויים:** הצפנת `AES-256-GCM` עם גזירת מפתח `PBKDF2` (`src/core/keyVault.js`).
- **Cloudflare Worker Gateway (שרת תיווך חינמי ומאובטח):**
  - כתובת ייצור: `learning-gateway.oshri-kataribas.workers.dev` (`cloud/cloudflare_worker.js`).
  - נעול ברמת `Origin` אך ורק לדומיין הרשמי (`oshrikat.github.io`) ולסביבת פיתוח מקומית (`localhost`).
  - מחזיק את מפתחות ה-API בצד השרת כסודות מוצפנים וחושף נקודות קצה נקיות: `/health`, `/api/ai`, `/api/notify`.
- **מפל מודלים חינמי מרובה-ספקים (Multi-Provider Cascade):**
  - תיעדוף אוטומטי ומתאושש משגיאות (כולל יציאה מוקדמת על `HTTP 401` ואימות מבנה JSON) בין ספקים חינמיים פעילים:
  - **Google Gemini** (`x-goog-api-key`): `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-3.5-flash`, `gemini-flash-lite-latest`.
  - **Groq:** `openai/gpt-oss-120b`, `openai/gpt-oss-20b` (טקסט) ו-`qwen/qwen3.8-27b` (ראייה/תמונות).
  - **OpenRouter (Free Tier):** `nvidia/nemotron-3.5-super-vl:free`, `openrouter/free`, `nvidia/nemotron-3-ultra-550b-a55b:free` וגיבוי `openai/gpt-4o-mini`.
- **שליטה מרחוק והתראות שקטות (Silent Ops):**
  - **`ops_control.json` + `opsClient.js`:** הפעלת באנר תחזוקה חי, עדכון רשימת מודלים מרחוק ללא פריסה מחדש, הודעות חד-פעמיות רגועות ללומד (`SEEN_OPS_NOTICES_V1`), ודיווח שגיאות מסונן (Deduplication של 15 דקות).
  - **Google Apps Script (`cloud/google_apps_script_mail.gs`):** שליחת התראות שקטות למייל על אבני דרך משמעותיות (`[LEARNING-SYS-ACHIEVEMENT]`) או תקלות קריטיות (`[LEARNING-SYS-ALERT]`).

---

## מבנה הפרויקט

```text
daniel_ai_learning_system/
├── index.html                        # נקודת הכניסה הראשית (RTL, v6.3)
├── ops_control.json                  # תצורת מודלים מרחוק, באנר חירום ושער ענן
├── styles/                           # עיצוב מודולרי, מצב רגוע ורספונסיביות
├── data/
│   ├── curriculum_general.js         # מסלול 1: מיומנויות AI וכלים מעשיים
│   └── curriculum_accounting.js      # מסלול 2: יסודות הנהלת חשבונות ובלוקים דינמיים
├── src/
│   ├── core/                         # opsClient, keyVault (AES-256-GCM), ליבת אבטחה
│   ├── state/                        # ניהול State מרכזי (store.js)
│   ├── db/                           # LocalRepo, IndexedDB, GithubRepo, FirebaseRepo, CustomRestRepo
│   ├── services/                     # aiOrchestrator (מפל מודלים), pdfExtractor
│   ├── components/                   # globalAiBubble (Split-View), רכיבי ממשק
│   └── controllers/                  # studyHelpController (מנוע לימוד PDF ו-Beats)
├── cloud/
│   ├── cloudflare_worker.js          # שער ה-API המאובטח ב-Cloudflare Workers
│   └── google_apps_script_mail.gs    # שירות ההתראות השקטות ל-Gmail
├── server/
│   └── server.py                     # שרת פיתוח מקומי (סטטי + API לבדיקות)
├── scripts/
│   └── discover_models.py            # סקריפט בדיקה ומיפוי של מודלים זמינים
└── tests/
    └── verify_v51_recovery.js        # סוויטת בדיקות אוטומטית (10/10 שערי איכות)
```

---

## הרצה מקומית ובדיקות

- **הפעלת שרת פיתוח מקומי:**
  ```bash
  python3 server/server.py
  ```
- **הרצת סוויטת הבדיקות האוטומטית (10 בדיקות תקינות, אבטחה ומבנה):**
  ```bash
  node tests/verify_v51_recovery.js
  ```
- **בדיקת זמינות מודלים חיים מול הספקים:**
  ```bash
  python3 scripts/discover_models.py
  ```

</div>

---

## English Overview & Architecture Summary (v6.3)

**Personal AI Adaptive Learning Coach (`v6.3`)** is an RTL-first (Hebrew), zero-install web application designed to turn dense study materials, textbooks, and assignments into calm, structured, interactive learning sessions.

- **Three Learning Tracks:**
  - **Track 1 — Practical AI Skills:** 4-step active learning curriculum with guided checkpoints.
  - **Track 2 — Accounting Fundamentals:** Powered by a Dynamic Block Engine featuring interactive balance scales, double-entry journal ledgers, spreadsheet tasks, and open-ended AI grading.
  - **Track 3 — Adaptive Study Help:** Client-side PDF & image ingestion (`PDF.js`, `CHUNK_SIZE = 2`, cancellable via `AbortController`) transformed into short Concept Beats (`<=3` calm summary bullets), WhatsApp-style Socratic tutor chats, a consolidated homework solver (up to 12 questions with `1-Beat Lookahead`), and an automated summary exam.
- **Thoughtful UX & Accessibility:** Single-column `Calm Mode`, non-blurring Split-View Global AI Assistant aware of the active slide, Companion/Guardian area, and an automatic Shabbat screen overlay.
- **Zero-Secret Serverless Gateway:** Runs on a locked-down Cloudflare Worker (`Origin`-restricted to `oshrikat.github.io` and `localhost`) proxying requests to a live-benchmarked, 100% free multi-provider AI cascade (**Google Gemini**, **Groq**, **OpenRouter**) with JSON-validation retries and `HTTP 401` early-exit.
- **Offline-First Storage & Silent Ops:** Combines `localStorage` (`0ms` state) with browser `IndexedDB` (`StudySnapshotsIDB` auto-purged upon unit completion), `AES-256-GCM` + `PBKDF2` encrypted backup vaults, `ops_control.json` remote feature/model flags, and silent Gmail achievement/alert notifications via Google Apps Script.
- **Quality Gate:** Verified by `node tests/verify_v51_recovery.js` (`10/10 PASSED`).