/**
 * Industry Sponsor (niche landing) transactional emails — payment welcome.
 */
const { sendTemplatedEmail } = require('./send-template-email');
const { siteBase } = require('./hub-email-urls');
const { listNichePartnerNiches } = require('./networking-niche-partners');

function nicheNamesForSlugs(slugs) {
  const bySlug = new Map(listNichePartnerNiches().map((n) => [n.slug, n.name]));
  return (slugs || [])
    .map((slug) => bySlug.get(slug) || slug)
    .filter(Boolean)
    .join(', ');
}

async function sendNichePartnerPaymentWelcome(opts) {
  const to = String(opts?.email || '').trim().toLowerCase();
  if (!to) return { skipped: true, reason: 'missing_email' };

  const niches = Array.isArray(opts?.niches) ? opts.niches : [];
  const nicheNames = nicheNamesForSlugs(niches);
  const siteUrl = siteBase();
  const creativeEmail = String(process.env.CITY_PARTNER_CREATIVE_EMAIL || 'rosie@thenetworkeruk.com')
    .trim()
    .toLowerCase();
  const amountPaid = String(opts?.amountPaid || '').trim();
  const amountLine = amountPaid
    ? 'Amount paid: <strong style="color:#1c2040;">' + amountPaid + '</strong>.'
    : '';

  await sendTemplatedEmail({
    slug: 'niche_partner_payment_welcome',
    to,
    variables: {
      contact_name: to.split('@')[0] || 'there',
      niche_names: nicheNames || 'your selected industries',
      advertising_url: siteUrl + '/advertising#niche-partner-package',
      creative_email: creativeEmail,
      amount_paid: amountPaid,
      amount_line: amountLine,
      monthly_note:
        'Your subscription renews monthly until cancelled. We publish your logo once creative is approved. This email is your payment confirmation, so keep it for your records.',
      site_url: siteUrl,
    },
  });

  return { sent: true, to, niches };
}

module.exports = {
  sendNichePartnerPaymentWelcome,
  nicheNamesForSlugs,
};
