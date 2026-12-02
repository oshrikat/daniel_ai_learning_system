/**
 * Google Apps Script — Silent Gmail Notifier Webhook (v6.0)
 * Script Properties MUST be configured in Project Settings -> Script Properties:
 *   - WEBHOOK_SECRET: Shared secret matching Cloudflare Worker `WEBHOOK_SECRET`
 *   - ADMIN_EMAIL:    Recipient email address for achievement & alert digests
 */

var KEY_LEAK_REGEX = /(?:AIza[0-9A-Za-z_-]{10,}|gsk_[0-9A-Za-z_-]{10,}|ghp_[0-9A-Za-z_-]{10,}|github_pat_[0-9A-Za-z_]{10,}|sk-or-(?:v1-)?[0-9A-Za-z_-]{10,}|AIza|gsk_|ghp_|github_pat_|sk-or-)/g;

function createJsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function redactText_(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(KEY_LEAK_REGEX, '[REDACTED]')
    .trim();
}

function formatSectionValue_(value) {
  if (value === null || value === undefined) {
    return '-';
  }
  if (typeof value === 'string') {
    var cleanStr = redactText_(value);
    return cleanStr || '-';
  }
  try {
    var serialized = JSON.stringify(value, null, 2);
    return redactText_(serialized) || '-';
  } catch (err) {
    return redactText_(String(value)) || '-';
  }
}

function doPost(e) {
  var props = PropertiesService.getScriptProperties();
  var expectedSecret = String(props.getProperty('WEBHOOK_SECRET') || '').trim();
  var adminEmail = String(props.getProperty('ADMIN_EMAIL') || '').trim();

  var payload = null;
  try {
    var rawContents = (e && e.postData && e.postData.contents) ? String(e.postData.contents) : '';
    payload = rawContents ? JSON.parse(rawContents) : null;
  } catch (parseErr) {
    return createJsonResponse_({ ok: false, error: 'Unauthorized' });
  }

  if (!expectedSecret || !adminEmail || !payload || typeof payload !== 'object' || payload.secret !== expectedSecret) {
    return createJsonResponse_({ ok: false, error: 'Unauthorized' });
  }

  var eventType = String(payload.type || '').trim().toLowerCase() === 'achievement' ? 'achievement' : 'error';
  var cleanTitle = redactText_(payload.title || (eventType === 'achievement' ? 'הישג למידה חדש' : 'התראת מערכת')) || 'עדכון מערכת';
  var cleanTimestamp = redactText_(payload.timestamp || new Date().toISOString());
  var cleanContext = formatSectionValue_(payload.pageContext);
  var cleanDetails = formatSectionValue_(payload.details);

  var subject = eventType === 'achievement'
    ? '[LEARNING-SYS-ACHIEVEMENT] ' + cleanTitle
    : '[LEARNING-SYS-ALERT] ' + cleanTitle;

  var typeLabel = eventType === 'achievement' ? 'הישג למידה' : 'התראת מערכת / תקלה';

  var body = [
    'מערכת הלמידה האדפטיבית — עדכון אוטומטי',
    '========================================',
    '',
    'סוג דיווח: ' + typeLabel,
    'כותרת: ' + cleanTitle,
    'זמן: ' + cleanTimestamp,
    '',
    'הקשר מסך:',
    cleanContext,
    '',
    'פרטים:',
    cleanDetails
  ].join('\n');

  try {
    MailApp.sendEmail(adminEmail, subject, body);
    return createJsonResponse_({ ok: true });
  } catch (mailErr) {
    return createJsonResponse_({
      ok: false,
      error: redactText_(mailErr && mailErr.message ? mailErr.message : 'Mail delivery failed')
    });
  }
}
