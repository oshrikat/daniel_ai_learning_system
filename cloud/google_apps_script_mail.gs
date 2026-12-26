/**
 * Google Apps Script — Silent Gmail Notifier Webhook (v6.6)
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

  var rawType = String(payload.type || '').trim().toLowerCase();
  var eventType = rawType === 'achievement'
    ? 'achievement'
    : (rawType === 'feedback' ? 'feedback' : 'error');

  var defaultTitle = eventType === 'achievement'
    ? 'הישג למידה חדש'
    : (eventType === 'feedback' ? 'משוב חדש מהלומד' : 'התראת מערכת');
  var cleanTitle = redactText_(payload.title || defaultTitle) || 'עדכון מערכת';
  var cleanTimestamp = redactText_(payload.timestamp || new Date().toISOString());
  var cleanContext = formatSectionValue_(payload.pageContext);
  var cleanDetails = formatSectionValue_(payload.details);

  var subject = eventType === 'achievement'
    ? '[LEARNING-SYS-ACHIEVEMENT] ' + cleanTitle
    : (eventType === 'feedback'
      ? '[LEARNING-SYS-FEEDBACK] ' + cleanTitle
      : '[LEARNING-SYS-ALERT] ' + cleanTitle);

  var typeLabel = eventType === 'achievement'
    ? 'הישג למידה'
    : (eventType === 'feedback' ? 'משוב / הערה ישירה מהלומד' : 'התראת מערכת / תקלה');

  var bodyLines = [
    'מערכת הלמידה האדפטיבית — עדכון אוטומטי',
    '========================================',
    '',
    'סוג דיווח: ' + typeLabel,
    'כותרת: ' + cleanTitle,
    'זמן: ' + cleanTimestamp
  ];

  var attachmentBlob = null;

  if (eventType === 'feedback') {
    var detailsObj = (payload.details && typeof payload.details === 'object') ? payload.details : {};
    var ctxObj = (payload.pageContext && typeof payload.pageContext === 'object') ? payload.pageContext : {};
    var fbCategory = redactText_(detailsObj.category || 'כללי') || 'כללי';
    var fbMessage = redactText_(detailsObj.message || (typeof payload.details === 'string' ? payload.details : '')) || '-';
    var fbTrack = redactText_(ctxObj.track || '-') || '-';
    var fbView = redactText_(ctxObj.view || '-') || '-';
    var fbUnitOrSlide = redactText_(ctxObj.unitTitle || ctxObj.slideLabel || detailsObj.unitTitle || '-') || '-';

    bodyLines = bodyLines.concat([
      'קטגוריית משוב: ' + fbCategory,
      '',
      'הודעת הלומד:',
      fbMessage,
      '',
      'הקשר מסך אוטומטי:',
      '- מסלול: ' + fbTrack,
      '- תצוגה: ' + fbView,
      '- יחידה / שקופית: ' + fbUnitOrSlide,
      cleanContext
    ]);

    if (payload.attachment && typeof payload.attachment === 'object') {
      var attObj = payload.attachment;
      var safeMime = String(attObj.mimeType || '').trim().toLowerCase();
      var rawBase64 = String(attObj.base64 || '').trim();
      var prefixMatch = rawBase64.match(/^data:([^;,]+);base64,([\s\S]*)$/i);
      if (prefixMatch) {
        if (!safeMime) {
          safeMime = String(prefixMatch[1] || '').trim().toLowerCase();
        }
        rawBase64 = prefixMatch[2];
      }
      var cleanBase64 = rawBase64.replace(/\s+/g, '');
      var rawFilename = String(attObj.filename || '').trim();
      var baseFilename = rawFilename.split(/[\\/]/).pop() || '';
      var safeFilename = baseFilename
        .replace(/[^A-Za-z0-9._-]/g, '_')
        .replace(/^\.+/, '')
        .slice(0, 80) || 'feedback-screenshot.jpg';

      if (/^image\/(jpeg|png|webp)$/.test(safeMime) && cleanBase64) {
        try {
          var bytes = Utilities.base64Decode(cleanBase64);
          attachmentBlob = Utilities.newBlob(bytes, safeMime, safeFilename);
          bodyLines.push('', 'צילום מסך מצורף: ' + safeFilename);
        } catch (attachErr) {
          attachmentBlob = null;
          bodyLines.push('', 'הערה: צורף צילום מסך (' + safeFilename + ') אך לא ניתן היה לפענח אותו.');
        }
      }
    }
  } else {
    bodyLines = bodyLines.concat([
      '',
      'הקשר מסך:',
      cleanContext,
      '',
      'פרטים:',
      cleanDetails
    ]);
  }

  var body = bodyLines.join('\n');

  try {
    if (attachmentBlob) {
      MailApp.sendEmail(adminEmail, subject, body, { attachments: [attachmentBlob] });
    } else {
      MailApp.sendEmail(adminEmail, subject, body);
    }
    return createJsonResponse_({ ok: true });
  } catch (mailErr) {
    return createJsonResponse_({
      ok: false,
      error: redactText_(mailErr && mailErr.message ? mailErr.message : 'Mail delivery failed')
    });
  }
}
