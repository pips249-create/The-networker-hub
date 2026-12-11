/**
 * One-off email with quiz match shortlist.
 */
const { sendViaResend } = require('./send-template-email');
const {
  siteBase,
  browseEventsUrl,
  logoEmailHeaderUrl,
  unsubscribeUrl,
  contactUrl,
  supportEmail,
  eventPublicUrl,
} = require('./hub-email-urls');
const { escapeHtml } = require('./event-refund-policy');
const { recommendationCard } = require('./engagement-recommendation-cards');

function tierHeading(tier) {
  if (tier === 'exact') return 'Exact matches';
  if (tier === 'close') return 'Close matches';
  return 'Worth a look';
}

function buildMatchSections(matches, siteUrl) {
  const groups = { exact: [], close: [], stretch: [] };
  (matches || []).forEach((m) => {
    if (!m || !m.title) return;
    const tier = m.tier === 'exact' || m.tier === 'close' ? m.tier : 'stretch';
    groups[tier].push(m);
  });

  const parts = [];
  ['exact', 'close', 'stretch'].forEach((tier) => {
    const list = groups[tier];
    if (!list.length) return;
    parts.push(
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#9a7aa8;margin:22px 0 10px;">' +
        escapeHtml(tierHeading(tier)) +
        '</p>'
    );
    list.forEach((m) => {
      const reasonLine = (m.reasons || []).length
        ? String(m.reasons.join(' · '))
        : 'Strong fit for your answers';
      const subtitle = [m.dateLine || m.city || 'See event page', reasonLine]
        .filter(Boolean)
        .join(' · ');
      parts.push(
        recommendationCard(
          m.title,
          subtitle,
          m.url || eventPublicUrl({ slug: m.slug, id: m.id }, siteUrl)
        )
      );
    });
  });
  return parts.join('');
}

function buildEventQuizEmailHtml({ name, matches, registerUrl, summary }) {
  const siteUrl = siteBase(process.env.SITE_URL);
  const first = String(name || '')
    .trim()
    .split(/\s+/)[0];
  const greeting = first || 'there';
  const total = summary && summary.total != null ? summary.total : (matches || []).length;
  const logo = logoEmailHeaderUrl(siteUrl);
  const unsub = unsubscribeUrl(siteUrl);
  const contact = contactUrl(siteUrl);
  const browse = browseEventsUrl(siteUrl);
  const cards = buildMatchSections(matches, siteUrl);

  return (
    '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Your event matches</title></head>' +
    '<body style="margin:0;padding:0;background:#e8ecf5;font-family:\'DM Sans\',system-ui,sans-serif;">' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#e8ecf5;"><tr><td align="center" style="padding:28px 16px 48px;">' +
    '<table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:18px;overflow:hidden;">' +
    '<tr><td style="background:#1c2040;padding:28px 32px;text-align:center;">' +
    '<a href="' +
    escapeHtml(siteUrl + '/') +
    '" style="text-decoration:none;"><img src="' +
    escapeHtml(logo) +
    '" alt="The Networker UK" width="200" style="height:auto;max-width:200px;border:0;"></a>' +
    '</td></tr>' +
    '<tr><td style="padding:28px 32px 8px;">' +
    '<p style="margin:0 0 8px;font-size:13px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#9a7aa8;">Your perfect-event shortlist</p>' +
    '<h1 style="margin:0 0 12px;font-family:Georgia,serif;font-size:26px;line-height:1.25;color:#1c2040;font-weight:400;">Hi ' +
    escapeHtml(greeting) +
    ', here are ' +
    escapeHtml(String(total)) +
    ' events for you</h1>' +
    '<p style="margin:0 0 18px;font-size:16px;line-height:1.55;color:#635c5e;">We matched your days, times, industries, budget, format and distance — including a few close fits when the perfect room was scarce.</p>' +
    cards +
    '<p style="margin:24px 0 10px;text-align:center;">' +
    '<a href="' +
    escapeHtml(registerUrl || browse) +
    '" style="display:inline-block;background:#c397c3;color:#1a1a2e;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:999px;font-size:15px;">Save these in a free account</a></p>' +
    '<p style="margin:0 0 8px;text-align:center;font-size:14px;"><a href="' +
    escapeHtml(browse) +
    '" style="color:#4aa8f0;text-decoration:none;">Browse all events →</a></p>' +
    '</td></tr>' +
    '<tr><td style="background:#f5f0e8;padding:20px 32px;text-align:center;font-size:12px;color:#635c5e;line-height:1.6;">' +
    '<a href="' +
    escapeHtml(contact) +
    '" style="color:#9a7aa8;text-decoration:none;">Contact</a> · ' +
    '<a href="' +
    escapeHtml(unsub) +
    '" style="color:#9a7aa8;text-decoration:none;">Unsubscribe</a>' +
    '</td></tr>' +
    '</table></td></tr></table></body></html>'
  );
}

async function sendEventQuizResultsEmail({ name, email, matches, summary, registerUrl }) {
  const to = String(email || '')
    .trim()
    .toLowerCase();
  if (!to) {
    const err = new Error('missing_recipient');
    err.code = 'missing_recipient';
    throw err;
  }

  const html = buildEventQuizEmailHtml({
    name,
    matches,
    summary,
    registerUrl,
  });

  return sendViaResend({
    to,
    subject: 'Your event matches — The Networker UK',
    html,
    replyTo: supportEmail(),
    tags: [
      { name: 'category', value: 'event_quiz_results' },
      { name: 'type', value: 'marketing' },
    ],
    listUnsubscribeUrl: unsubscribeUrl(siteBase(process.env.SITE_URL), to),
  });
}

module.exports = {
  buildEventQuizEmailHtml,
  sendEventQuizResultsEmail,
};
