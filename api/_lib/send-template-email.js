const { getEmailTemplateBySlug } = require('./supabase-email-templates');
const { getEmailsEnabledForEmail, getHubAccountForEmail, canSendEmailCategory } = require('./supabase-auth');
const { getBookingEmailDefaultVars } = require('./email-booking-defaults');
const { resolveBookingConfirmationBody } = require('./booking-confirmation-template');
const {
  resolveBookingReminderBody,
  resolveBookingReminderSubject,
} = require('./booking-reminder-template');
const { resolveOrganiserNewBookingBody } = require('./organiser-new-booking-template');
const { resolveOrganiserNewApplicationBody } = require('./organiser-new-application-template');
const { resolveApplicationReceivedBody } = require('./application-received-template');
const {
  resolveApplicationApprovedBody,
  resolveApplicationDeniedBody,
} = require('./application-decision-template');
const { resolveOrganiserBookingCancelledBody } = require('./organiser-booking-cancelled-template');
const { resolveBookingCancelledBody } = require('./booking-cancelled-template');
const { resolveEventCancelledBody } = require('./event-cancelled-template');
const { resolveOrganiserRankingBadgeBody } = require('./organiser-ranking-badge-template');
const {
  resolveBrandedEmailBody,
  getBrandedEmailSubject,
  isBrandedEmailSlug,
  BRANDED_EMAIL_TEMPLATES,
} = require('./branded-email-templates');
const {
  legalPolicyUrl,
  contactUrl,
  logoEmailHeaderUrl,
  logoEmailOnDarkUrl,
  logoFooterUrl,
  logoFooterLightUrl,
  logoEmailHubertLaunchUrl,
  hubertIconUrl,
  hubertIconCircleUrl,
  hubAccountSettingsUrl,
  supportEmail,
  unsubscribeUrl,
  oneClickUnsubscribeUrl,
  emailSiteBase,
  rewriteEmailVarsToPublicSite,
} = require('./hub-email-urls');
const {
  ensureUnsubscribePlaceholder,
  ensureUnsubscribeLink,
} = require('./email-footer-unsubscribe');
const {
  enrichBookingConfirmationVars,
  enrichBookingReminderVars,
  enrichAccountWelcomeVars,
  stripUnresolvedBookingPlaceholders,
  stripUnresolvedBookingReminderPlaceholders,
  stripUnresolvedAccountWelcomePlaceholders,
} = require('./booking-email-sections');
const { isRecipientAllowed } = require('./email-allowlist');
const { isSeedAttendeeEmail } = require('./seed-attendee-email');
const {
  enrichOrganiserRegistrationVars,
  enrichOrganiserBookingCancelledVars,
  stripUnresolvedOrganiserPlaceholders,
} = require('./organiser-email-sections');
const {
  enrichBookingCancelledVars,
  enrichEventCancelledVars,
  enrichRefundProcessedVars,
  stripBookingCancelledPlaceholders,
  stripEventCancelledPlaceholders,
  stripRefundProcessedPlaceholders,
} = require('./cancellation-email-sections');
const {
  getEmailSponsorVars,
  ensureSponsorPlaceholderAfterHeader,
  insertSponsorPlaceholderBeforeFooter,
  stripUnresolvedSponsorPlaceholders,
} = require('./email-sponsor-sections');
const { recordSponsorEmailSends } = require('./sponsor-clicks');
const { emailGreetingName } = require('./email-display-name');
const {
  enrichOrganiserHubWarningVars,
  enrichOrganiserHubSuspendedVars,
  stripOrganiserHubModerationPlaceholders,
} = require('./organiser-hub-moderation-sections');
const {
  enrichEventRemovedByHubVars,
  stripEventRemovedByHubPlaceholders,
} = require('./event-removed-by-hub-sections');
const { patchEmailMobileStyles } = require('./email-mobile-styles');
const franchiseEmailFooterLogoDataUri = require('./franchise-email-footer-logo-datauri');
const {
  isOpportunityClaimInviteSlug,
  assertOpportunityClaimInviteAllowed,
  logOpportunityClaimInviteSent,
} = require('./opportunity-claim-invite-rate-limit');

const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

const DEFAULT_RESEND_FROM_NAME = 'The Networker UK';
const TINA_RESEND_FROM_NAME = 'TINA';
const DEFAULT_RESEND_FROM_EMAIL = 'hello@mail.thenetworkeruk.com';

/** Matchmaker / concierge mail — inbox From shows TINA, not Hubert. */
const TINA_FROM_EMAIL_SLUGS = new Set([
  'hubert_intro_request',
  'hubert_intro_reminder',
  'hubert_intro_accepted',
  'hubert_hub_invite',
  'hubert_matchmaker_launching',
  'hubert_organiser_pre_event',
  'attendee_hubert_event_concierge',
  'account_welcome',
]);

/** Old Hub sending domains. Production still had RESEND_FROM on these. */
function isLegacyHubMailAddress(email) {
  const domain = String(email || '')
    .split('@')
    .pop();
  return (
    domain === 'thenetworkerhub.com' ||
    domain.endsWith('.thenetworkerhub.com') ||
    domain === 'thenetworkerhub.co.uk' ||
    domain.endsWith('.thenetworkerhub.co.uk')
  );
}

/**
 * Always send with a friendly from-name so inboxes show "The Networker UK"
 * (or "TINA" for Matchmaker/concierge mail) instead of only the mail domain.
 * Hub-domain From addresses are rewritten to the UK mail domain.
 */
function formatResendFrom(raw, displayName) {
  const configured = String(raw || '').trim();
  const angleMatch = configured.match(/^(.*)<([^>]+)>\s*$/);
  let email = '';
  if (angleMatch) {
    email = String(angleMatch[2] || '')
      .trim()
      .toLowerCase();
  } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(configured)) {
    email = configured.toLowerCase();
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || isLegacyHubMailAddress(email)) {
    email = DEFAULT_RESEND_FROM_EMAIL;
  }
  const name = String(displayName || '').trim() || DEFAULT_RESEND_FROM_NAME;
  return '"' + name + '" <' + email + '>';
}

function fromDisplayNameForSlug(slug) {
  if (TINA_FROM_EMAIL_SLUGS.has(String(slug || '').trim())) return TINA_RESEND_FROM_NAME;
  return DEFAULT_RESEND_FROM_NAME;
}

/** Business-critical emails — not blocked by hub marketing opt-out. */
const TRANSACTIONAL_EMAIL_SLUGS = new Set([
  'organiser_new_registration',
  'organiser_new_application',
  'organiser_booking_cancelled',
  'event_removed_by_hub',
  'event_unpublished_by_hub',
  'organiser_listing_updated_by_hub',
  'organiser_hub_warning',
  'organiser_hub_suspended',
  'organiser_ticket_sales_nudge',
  'ticket_interest_received',
  'application_received',
  'application_approved',
  'application_denied',
  'organiser_ranking_badge',
  'organiser_featured_expiry_reminder',
  'organiser_claim_invite',
  'organiser_ownership_transfer',
  'opportunity_claim_invite',
  'affiliate_claim_invite',
  'franchise_claim_invite',
  'franchise_claim_invite_followup',
  'distributorship_claim_invite',
  'organiser_claim_confirmed',
  'organiser_launch_invite',
  'organiser_call_followup',
  'organiser_rebrand_announcement',
  'organiser_team_invite',
  'partner_programme_invite',
  'opportunity_listing_live',
  'opportunity_listing_pending_review',
  'opportunity_listing_approved_pay',
  'opportunity_listing_approved_pay_reminder',
  'opportunity_listing_expiry_reminder',
  'opportunity_listing_payment_receipt',
  'opportunity_premium_expiry_reminder',
  'opportunity_premium_live',
  'opportunity_enquiry_received',
  'opportunity_enquiry_sent',
  'opportunity_open_day_interest_received',
  'opportunity_open_day_interest_sent',
  'contact_team_confirm',
  'event_attend_enquiry_received',
  'event_attend_enquiry_sent',
  'opportunity_listing_expired',
  'opportunity_premium_expired',
  'opportunity_listing_rejected',
  'city_partner_payment_welcome',
  'county_partner_payment_welcome',
  'payout_requested',
  'payout_approved',
  'payout_paid',
  'stripe_connect_nudge',
  'meeting_link_added',
  'event_details_updated',
  'category_exclusivity_payment_reminder',
  'event_almost_full',
  'organiser_low_upcoming_events',
  'organiser_post_event_checklist',
  'password_reset',
  'organiser_email_verify',
  'organiser_email_verify_reminder',
  'event_intake_received',
  'event_intake_listed',
  'post_event_review_request',
  'post_event_review_reminder',
  'attendance_claim_request',
  'attendance_claim_confirmed_review',
  'hubert_intro_request',
  'hubert_intro_reminder',
  'hubert_intro_accepted',
  'event_saved_search_match',
  'guest_visit_followup',
  'alumni_fast_pass_invite',
  'ce_member_invite',
  'event_connections_list',
  'member_roster_invite',
  'member_roster_existing',
  'member_roster_pay_invite',
  'member_roster_payment_failed',
  'member_roster_payment_failed_organiser',
  'member_roster_renewal_receipt',
  'member_roster_new_event',
  'member_roster_booking_reminder',
  'booking_confirmation',
  'booking_reminder',
  'online_join_reminder',
  'refund_processed',
  'booking_cancelled',
  'event_cancelled',
  'account_welcome',
  'hubert_hub_invite',
  'hubert_organiser_pre_event',
]);

const { escapeHtml } = require('./event-refund-policy');

/** Pre-built HTML fragments — do not escape these placeholders. */
const RAW_HTML_PLACEHOLDER_RE = /(_html|_row|_section|_block|_markup)$/i;
const RAW_HTML_PLACEHOLDER_KEYS = new Set([
  'sponsor_row',
  'sponsor_section',
  'mini_sponsors_row',
  'changes_section',
  'denial_reason_block',
  'event_meta_rows',
  'opportunity_details_rows',
  'meeting_link_row',
  'listing_badge',
  'organiser_intro',
  'connections_list_html',
  'list_lede',
]);

function isRawHtmlPlaceholderKey(key) {
  const k = String(key || '');
  return RAW_HTML_PLACEHOLDER_KEYS.has(k) || RAW_HTML_PLACEHOLDER_RE.test(k);
}

function replacePlaceholders(text, variables, options) {
  const vars = variables && typeof variables === 'object' ? variables : {};
  const asHtml = !options || options.asHtml !== false;
  return String(text || '').replace(PLACEHOLDER_RE, function (match, key) {
    if (!Object.prototype.hasOwnProperty.call(vars, key)) return match;
    const val = vars[key];
    if (val == null) return '';
    const raw = String(val);
    if (!asHtml || isRawHtmlPlaceholderKey(key)) return raw;
    return escapeHtml(raw);
  });
}

function fileOnlyEmailTemplate(slug) {
  if (BRANDED_EMAIL_TEMPLATES[slug]) {
    return {
      subject: getBrandedEmailSubject(slug),
      resolveBody: (dbHtml) => resolveBrandedEmailBody(slug, dbHtml),
    };
  }
  const map = {
    organiser_new_application: {
      subject: 'New application: {{attendee_name}} — {{event_name}}',
      resolveBody: resolveOrganiserNewApplicationBody,
    },
    application_received: {
      subject: 'Application received — {{event_name}}',
      resolveBody: resolveApplicationReceivedBody,
    },
    application_approved: {
      subject: "You're approved — complete your booking for {{event_name}}",
      resolveBody: resolveApplicationApprovedBody,
    },
    application_denied: {
      subject: 'Update on your application for {{event_name}}',
      resolveBody: resolveApplicationDeniedBody,
    },
    organiser_ranking_badge: {
      subject: 'Congratulations — {{badge_label}} for {{period_label}}',
      resolveBody: resolveOrganiserRankingBadgeBody,
    },
  };
  return map[slug] || null;
}

async function buildEmailFromTemplate(slug, variables, options = {}) {
  const overrides = options && typeof options === 'object' ? options : {};
  let template = await getEmailTemplateBySlug(slug);
  let templateSource = 'database';

  if (template && (overrides.subject != null || overrides.body_html != null)) {
    template = {
      ...template,
      subject: overrides.subject != null ? String(overrides.subject) : template.subject,
      body_html: overrides.body_html != null ? String(overrides.body_html) : template.body_html,
    };
  }

  if (!template) {
    const fileTpl = fileOnlyEmailTemplate(slug);
    if (fileTpl) {
      const resolved = fileTpl.resolveBody('');
      template = {
        slug,
        subject: fileTpl.subject,
        body_html: resolved.bodyHtml,
      };
      templateSource = resolved.source || 'file';
    } else if (isBrandedEmailSlug(slug)) {
      // Branded templates live in email-templates/*.html; DB row is optional stub.
      const resolved = resolveBrandedEmailBody(slug, '');
      template = {
        slug,
        subject: getBrandedEmailSubject(slug) || slug,
        body_html: resolved.bodyHtml,
      };
      templateSource = resolved.source || 'file';
    } else {
      const err = new Error('template_not_found');
      err.code = 'template_not_found';
      throw err;
    }
  }

  if (isBrandedEmailSlug(slug)) {
    const brandedSubject = getBrandedEmailSubject(slug);
    if (brandedSubject) {
      template = { ...template, subject: brandedSubject };
    }
  }

  const siteUrl = emailSiteBase(process.env.SITE_URL);
  const usesBookingEmailDefaults =
    slug === 'booking_confirmation' ||
    slug === 'booking_reminder' ||
    slug === 'saved_event_tickets_open' ||
    slug === 'ticket_interest_sales_open' ||
    slug === 'organiser_new_registration' ||
    slug === 'organiser_new_application' ||
    slug === 'application_received' ||
    slug === 'application_approved' ||
    slug === 'application_denied' ||
    slug === 'organiser_booking_cancelled' ||
    slug === 'booking_cancelled' ||
    slug === 'event_cancelled' ||
    slug === 'refund_processed';

  const sponsorVars = await getEmailSponsorVars(slug);
  const bookingDefaults = usesBookingEmailDefaults ? await getBookingEmailDefaultVars() : {};
  // Never let booking-layout defaults reintroduce sponsors onto emails that opted out.
  const sponsorSection = String(sponsorVars.sponsor_row || '').trim();
  const dbMiniSponsorsRow = String(sponsorVars.mini_sponsors_row || '').trim();
  const sponsorTracked = Array.isArray(sponsorVars.tracked) ? sponsorVars.tracked : [];
  delete bookingDefaults.sponsor_section;
  delete bookingDefaults.sponsor_row;
  delete bookingDefaults.mini_sponsors_row;

  let merged = {
    site_url: siteUrl,
    logo_url: logoEmailHeaderUrl(siteUrl),
    logo_footer_url: logoFooterUrl(siteUrl),
    hubert_icon_url: hubertIconUrl(siteUrl),
    privacy_url: legalPolicyUrl(siteUrl, 'privacy'),
    terms_url: legalPolicyUrl(siteUrl, 'terms'),
    hub_rules_url: legalPolicyUrl(siteUrl, 'hub-rules'),
    refunds_url: legalPolicyUrl(siteUrl, 'refunds'),
    contact_url: contactUrl(siteUrl),
    unsubscribe_url: unsubscribeUrl(siteUrl),
    support_email: supportEmail(),
    sponsor_row: sponsorSection,
    sponsor_section: sponsorSection,
    mini_sponsors_row: dbMiniSponsorsRow,
    ...variables,
    ...bookingDefaults,
  };

  if (slug === 'booking_confirmation') {
    merged = enrichBookingConfirmationVars(merged, sponsorSection);
  } else if (slug === 'booking_reminder') {
    merged = enrichBookingReminderVars(merged, sponsorSection);
  } else if (slug === 'account_welcome') {
    merged = enrichAccountWelcomeVars(merged, sponsorSection);
  } else if (slug === 'organiser_new_registration') {
    merged = enrichOrganiserRegistrationVars(merged, sponsorSection);
  } else if (slug === 'organiser_new_application') {
    merged = enrichOrganiserRegistrationVars(merged, sponsorSection);
  } else if (slug === 'application_received') {
    merged = enrichBookingConfirmationVars(merged, sponsorSection);
    if (!merged.attendee_initial) {
      const name = String(merged.user_name || '').trim();
      merged.attendee_initial = name ? name.charAt(0).toUpperCase() : '?';
    }
  } else if (slug === 'application_approved' || slug === 'application_denied') {
    merged = enrichBookingConfirmationVars(merged, sponsorSection);
  } else if (slug === 'organiser_booking_cancelled') {
    merged = enrichOrganiserBookingCancelledVars(merged, sponsorSection);
  } else if (slug === 'booking_cancelled') {
    merged = enrichBookingCancelledVars(merged, sponsorSection);
  } else if (slug === 'event_cancelled') {
    merged = enrichEventCancelledVars(merged, sponsorSection);
  } else if (slug === 'event_removed_by_hub' || slug === 'event_unpublished_by_hub' || slug === 'organiser_listing_unpublished_by_hub') {
    merged = enrichEventRemovedByHubVars(merged, sponsorSection);
  } else if (slug === 'organiser_hub_warning') {
    merged = enrichOrganiserHubWarningVars(merged, sponsorSection);
  } else if (slug === 'organiser_hub_suspended') {
    merged = enrichOrganiserHubSuspendedVars(merged, sponsorSection);
  } else if (slug === 'refund_processed') {
    merged = enrichRefundProcessedVars(merged, sponsorSection);
  }

  if (merged.user_name) {
    const greeting = emailGreetingName(merged.user_name);
    if (greeting) merged.user_name = greeting;
  }

  merged.logo_url = logoEmailHeaderUrl(siteUrl);
  merged.logo_footer_url = logoFooterUrl(siteUrl);
  if (slug === 'hubert_hub_invite') {
    // Navy header + footer: hosted cream/white wordmark (inbox-safe HTTPS).
    const onDark = logoEmailOnDarkUrl(siteUrl);
    merged.logo_url = onDark;
    merged.logo_footer_url = onDark;
    merged.logo_footer_light_url = onDark;
  }
  if (slug === 'hubert_matchmaker_launching') {
    const navyLockup = logoEmailHubertLaunchUrl(siteUrl);
    merged.logo_url = navyLockup;
    merged.logo_footer_url = navyLockup;
    merged.logo_footer_light_url = navyLockup;
    merged.hubert_icon_url = hubertIconCircleUrl(siteUrl);
    const launchUtm =
      'utm_source=hubert&utm_medium=email&utm_campaign=matchmaker_launching';
    if (!String(merged.hubert_profile_url || '').trim()) {
      merged.hubert_profile_url =
        hubAccountSettingsUrl(siteUrl) + '?' + launchUtm + '#as-hubert-matchmaker';
    }
    if (!String(merged.meet_people_url || '').trim()) {
      merged.meet_people_url = siteUrl + '/account/?' + launchUtm + '#meet';
    }
    if (!String(merged.user_name || '').trim()) {
      merged.user_name = 'there';
    }
  }
  if (
    slug === 'franchise_claim_invite' ||
    slug === 'franchise_claim_invite_followup' ||
    slug === 'opportunity_claim_invite' ||
    slug === 'distributorship_claim_invite'
  ) {
    merged.logo_footer_light_url = franchiseEmailFooterLogoDataUri;
  }
  if (slug !== 'hubert_matchmaker_launching') {
    merged.hubert_icon_url = hubertIconUrl(siteUrl);
  }
  // Prefer live CMS sponsors. If the slot is empty, keep any caller-provided row
  // (admin preview samples); live sends do not pass sample sponsors.
  if (sponsorSection) {
    merged.sponsor_row = sponsorSection;
    merged.sponsor_section = sponsorSection;
  } else {
    const fromVars = String(merged.sponsor_row || merged.sponsor_section || '').trim();
    merged.sponsor_row = fromVars;
    merged.sponsor_section = fromVars;
  }
  if (dbMiniSponsorsRow) {
    merged.mini_sponsors_row = dbMiniSponsorsRow;
  } else {
    merged.mini_sponsors_row = String(merged.mini_sponsors_row || '').trim();
  }
  // Preview/test vars from local admin often carry localhost — force public links.
  merged = rewriteEmailVarsToPublicSite(merged, siteUrl);
  const recipientEmail = String(
    overrides.recipientEmail || merged.user_email || merged.attendee_email || ''
  ).trim();
  merged.unsubscribe_url = unsubscribeUrl(siteUrl, recipientEmail);
  if (slug === 'organiser_launch_invite') {
    const { applyOrganiserLaunchInviteCopy } = require('./organiser-campaign-defaults');
    applyOrganiserLaunchInviteCopy(merged);
  }

  let bodyHtml = template.body_html;
  bodyHtml = ensureUnsubscribePlaceholder(bodyHtml);
  if (templateSource === 'database') {
  if (slug === 'booking_confirmation') {
    const resolved = resolveBookingConfirmationBody(template.body_html);
    bodyHtml = resolved.bodyHtml;
    templateSource = resolved.source;
  } else if (slug === 'booking_reminder') {
    const resolved = resolveBookingReminderBody(template.body_html);
    bodyHtml = resolved.bodyHtml;
    templateSource = resolved.source;
    const subjectResolved = resolveBookingReminderSubject(template.subject);
    if (subjectResolved.source === 'file') {
      template = { ...template, subject: subjectResolved.subject };
    }
  } else if (slug === 'organiser_new_registration') {
    const resolved = resolveOrganiserNewBookingBody(template.body_html);
    bodyHtml = resolved.bodyHtml;
    templateSource = resolved.source;
  } else if (slug === 'organiser_new_application') {
    const resolved = resolveOrganiserNewApplicationBody(template.body_html);
    bodyHtml = resolved.bodyHtml;
    templateSource = resolved.source;
  } else if (slug === 'application_received') {
    const resolved = resolveApplicationReceivedBody(template.body_html);
    bodyHtml = resolved.bodyHtml;
    templateSource = resolved.source;
  } else if (slug === 'application_approved') {
    const resolved = resolveApplicationApprovedBody(template.body_html);
    bodyHtml = resolved.bodyHtml;
    templateSource = resolved.source;
  } else if (slug === 'application_denied') {
    const resolved = resolveApplicationDeniedBody(template.body_html);
    bodyHtml = resolved.bodyHtml;
    templateSource = resolved.source;
  } else if (slug === 'organiser_ranking_badge') {
    const resolved = resolveOrganiserRankingBadgeBody(template.body_html);
    bodyHtml = resolved.bodyHtml;
    templateSource = resolved.source;
  } else if (isBrandedEmailSlug(slug)) {
    const resolved = resolveBrandedEmailBody(slug, template.body_html);
    bodyHtml = resolved.bodyHtml;
    templateSource = resolved.source;
  } else if (slug === 'organiser_booking_cancelled') {
    const resolved = resolveOrganiserBookingCancelledBody(template.body_html);
    bodyHtml = resolved.bodyHtml;
    templateSource = resolved.source;
  } else if (slug === 'booking_cancelled') {
    const resolved = resolveBookingCancelledBody(template.body_html);
    bodyHtml = resolved.bodyHtml;
    templateSource = resolved.source;
  } else if (slug === 'event_cancelled') {
    const resolved = resolveEventCancelledBody(template.body_html);
    bodyHtml = resolved.bodyHtml;
    templateSource = resolved.source;
  }
  }

  if (sponsorSection) {
    // Main sponsor always sits in the cream container just below the Networker UK logo hero.
    bodyHtml = ensureSponsorPlaceholderAfterHeader(bodyHtml, '{{sponsor_row}}');
  }
  if (dbMiniSponsorsRow && !/\{\{\s*mini_sponsors_row\s*\}\}/.test(bodyHtml)) {
    bodyHtml = insertSponsorPlaceholderBeforeFooter(bodyHtml, '{{mini_sponsors_row}}');
  }

  let html = replacePlaceholders(bodyHtml, merged);
  if (slug === 'booking_confirmation') {
    html = stripUnresolvedBookingPlaceholders(html);
    html = replacePlaceholders(html, merged);
  } else if (slug === 'booking_reminder') {
    html = stripUnresolvedBookingReminderPlaceholders(html);
    html = replacePlaceholders(html, merged);
  } else if (slug === 'account_welcome') {
    html = stripUnresolvedAccountWelcomePlaceholders(html);
    html = replacePlaceholders(html, merged);
  } else if (slug === 'organiser_new_registration' || slug === 'organiser_new_application' || slug === 'organiser_booking_cancelled') {
    html = stripUnresolvedOrganiserPlaceholders(html);
    html = replacePlaceholders(html, merged);
  } else if (slug === 'application_received' || slug === 'application_approved' || slug === 'application_denied') {
    html = stripUnresolvedBookingPlaceholders(html);
    html = replacePlaceholders(html, merged);
  } else if (slug === 'booking_cancelled') {
    html = stripBookingCancelledPlaceholders(html);
    html = replacePlaceholders(html, merged);
  } else if (slug === 'event_cancelled') {
    html = stripEventCancelledPlaceholders(html);
    html = replacePlaceholders(html, merged);
  } else if (slug === 'event_removed_by_hub' || slug === 'event_unpublished_by_hub' || slug === 'organiser_listing_unpublished_by_hub') {
    html = stripEventRemovedByHubPlaceholders(html);
    html = replacePlaceholders(html, merged);
  } else if (slug === 'organiser_hub_warning' || slug === 'organiser_hub_suspended') {
    html = stripOrganiserHubModerationPlaceholders(html);
    html = replacePlaceholders(html, merged);
  } else if (slug === 'refund_processed') {
    html = stripRefundProcessedPlaceholders(html);
    html = replacePlaceholders(html, merged);
  } else if (isBrandedEmailSlug(slug)) {
    html = stripUnresolvedSponsorPlaceholders(html);
    html = html.replace(/\{\{\s*article_hero_image_html\s*\}\}/g, '');
    html = replacePlaceholders(html, merged);
  }

  const footerSupportEmail = String(merged.support_email || supportEmail()).trim();
  if (footerSupportEmail) {
    const supportRe = /\{\{\s*support_email\s*\}\}/g;
    html = html.replace(supportRe, footerSupportEmail);
  }

  const subject = replacePlaceholders(template.subject, merged, { asHtml: false }).replace(
    /\{\{\s*support_email\s*\}\}/g,
    footerSupportEmail || ''
  );

  html = patchEmailMobileStyles(html);
  html = ensureUnsubscribeLink(html, merged.unsubscribe_url || unsubscribeUrl(siteUrl));

  return {
    template,
    subject,
    html,
    templateSource,
    sponsorTracked,
  };
}

async function sendViaResend({
  to,
  subject,
  html,
  tags,
  replyTo,
  from,
  fromDisplayName,
  bcc,
  skipAllowlist,
  listUnsubscribeUrl,
  idempotencyKey,
  attachments,
}) {
  const resendKey = process.env.RESEND_API_KEY;
  if (!resendKey) {
    const err = new Error(
      'Email sending is not configured. For local dev add RESEND_API_KEY and RESEND_FROM to local.env, then run npm run sync-env and restart npm start. On live, set them in Vercel → Environment Variables and redeploy.'
    );
    err.code = 'resend_not_configured';
    throw err;
  }

  const recipient = String(to || '')
    .trim()
    .toLowerCase();
  if (!recipient) {
    const err = new Error('missing_recipient');
    err.code = 'missing_recipient';
    throw err;
  }

  if (isSeedAttendeeEmail(recipient)) {
    return { ok: true, skipped: true, reason: 'seed_attendee_email', to: recipient };
  }

  if (!skipAllowlist && !isRecipientAllowed(recipient)) {
    const err = new Error(
      'This recipient is not on the email allowlist. Add them to EMAIL_RECIPIENT_ALLOWLIST in Vercel, or unset EMAIL_ALLOWLIST_ENABLED.'
    );
    err.code = 'recipient_not_allowlisted';
    throw err;
  }

  const tagList = Array.isArray(tags)
    ? tags
        .map(function (tag) {
          if (!tag || typeof tag !== 'object') return null;
          const name = String(tag.name || '').trim();
          const value = String(tag.value || '').trim();
          if (!name || !value) return null;
          return { name, value };
        })
        .filter(Boolean)
    : [];

  const body = {
    from: formatResendFrom(from || process.env.RESEND_FROM, fromDisplayName),
    to: [recipient],
    subject,
    html,
  };
  const replyToAddress = String(replyTo || supportEmail() || '')
    .trim()
    .toLowerCase();
  if (replyToAddress && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyToAddress)) {
    body.reply_to = replyToAddress;
  }
  const { normalizeBccList } = require('./organiser-email-bcc');
  const bccList = normalizeBccList(bcc, recipient).filter(function (email) {
    return skipAllowlist || isRecipientAllowed(email);
  });
  if (bccList.length) body.bcc = bccList;
  if (tagList.length) body.tags = tagList;

  const attachmentList = Array.isArray(attachments)
    ? attachments
        .map(function (att) {
          if (!att || typeof att !== 'object') return null;
          const filename = String(att.filename || '').trim();
          const content = String(att.content || '').trim();
          if (!filename || !content) return null;
          const row = { filename, content };
          const contentType = String(att.contentType || att.content_type || '').trim();
          if (contentType) row.content_type = contentType;
          if (att.contentId || att.content_id) {
            row.content_id = String(att.contentId || att.content_id).trim();
          }
          return row;
        })
        .filter(Boolean)
    : [];
  if (attachmentList.length) body.attachments = attachmentList;

  const unsub = String(listUnsubscribeUrl || '').trim();
  if (unsub) {
    body.headers = {
      'List-Unsubscribe': '<' + unsub + '>',
      // One-click header — required by Gmail/Yahoo/Outlook for bulk/marketing mail.
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    };
  }

  const headers = {
    Authorization: `Bearer ${resendKey}`,
    'Content-Type': 'application/json',
  };
  const idem = String(idempotencyKey || '').trim().slice(0, 256);
  if (idem) headers['Idempotency-Key'] = idem;

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const err = new Error(
      (payload && (payload.message || payload.error)) || 'resend_send_failed'
    );
    err.code = 'resend_send_failed';
    err.details = payload;
    throw err;
  }

  return { ok: true, id: payload && payload.id, to: recipient };
}

/**
 * Fetch a template by slug, merge {{placeholders}}, and send via Resend.
 *
 * @param {object} opts
 * @param {string} opts.slug - email_templates.slug
 * @param {string} opts.to - recipient email
 * @param {object} [opts.variables] - e.g. { user_name, event_name, amount_paid }
 */
const PREFERENCE_EMAIL_SLUGS = {
  booking_reminder: 'event_reminders',
  online_join_reminder: 'event_reminders',
  saved_organiser_new_listing: 'organiser_alerts',
  // Membership new-event digests — same opt-out as saved-group listing alerts.
  member_roster_new_event: 'organiser_alerts',
  organiser_monthly_group_update: 'organiser_roundups',
};

/** Promotional / nurture mail — requires explicit marketing opt-in (PECR). */
const MARKETING_EMAIL_SLUGS = new Set([
  'attendee_reengagement',
  'attendee_signup_events_nudge',
  'attendee_signup_events_nudge_followup',
  'attendee_hubert_event_concierge',
  'hubert_matchmaker_launching',
  'saved_event_tickets_open',
  'ticket_interest_sales_open',
  'saved_opportunity_closing_soon',
  'opportunity_saved_search_match',
]);

/** Member-list mail — organiser-uploaded recipients; bypass pre-launch allowlist. */
const MEMBER_ROSTER_EMAIL_SLUGS = new Set([
  'member_roster_invite',
  'member_roster_existing',
  'member_roster_pay_invite',
  'member_roster_payment_failed',
  'member_roster_payment_failed_organiser',
  'member_roster_renewal_receipt',
  'member_roster_new_event',
  'member_roster_booking_reminder',
  'organiser_monthly_group_update',
]);

/**
 * Organiser ops mail — must reach the group even while the pre-launch
 * allowlist is on (warnings, suspensions, and listing-change notes).
 */
const ORGANISER_MODERATION_EMAIL_SLUGS = new Set([
  'organiser_hub_warning',
  'organiser_hub_suspended',
  'organiser_listing_updated_by_hub',
]);

function shouldSkipEmailAllowlist(slug) {
  // Auth / security mail must reach new organisers during pre-launch allowlist.
  if (
    slug === 'password_reset' ||
    slug === 'organiser_email_verify' ||
    slug === 'organiser_email_verify_reminder' ||
    slug === 'event_intake_received' ||
    slug === 'event_intake_listed' ||
    slug === 'account_welcome' ||
    slug === 'organiser_launch_invite' ||
    slug === 'organiser_directory_invite' ||
    slug === 'organiser_directory_invite_nudge' ||
    slug === 'organiser_directory_invite_day7' ||
    slug === 'organiser_directory_invite_day21' ||
    slug === 'organiser_directory_invite_day35' ||
    slug === 'organiser_claimed_no_event' ||
    slug === 'organiser_unclaimed_followup' ||
    slug === 'organiser_call_followup' ||
    slug === 'organiser_claim_invite' ||
    slug === 'organiser_ownership_transfer' ||
    slug === 'opportunity_claim_invite' ||
    slug === 'affiliate_claim_invite' ||
    slug === 'franchise_claim_invite' ||
    slug === 'franchise_claim_invite_followup' ||
    slug === 'distributorship_claim_invite' ||
    slug === 'organiser_claim_confirmed' ||
    slug === 'attendance_claim_request' ||
    slug === 'attendance_claim_confirmed_review' ||
    slug === 'hubert_intro_request' ||
    slug === 'hubert_intro_reminder' ||
    slug === 'hubert_intro_accepted' ||
    slug === 'hubert_matchmaker_launching' ||
    slug === 'partner_programme_invite' ||
    slug === 'city_partner_payment_welcome' ||
    slug === 'county_partner_payment_welcome' ||
    slug === 'opportunity_listing_payment_receipt' ||
    slug === 'member_roster_renewal_receipt'
  ) {
    return true;
  }
  return MEMBER_ROSTER_EMAIL_SLUGS.has(slug) || ORGANISER_MODERATION_EMAIL_SLUGS.has(slug);
}

/**
 * List-Unsubscribe headers make Apple Mail show “This message is from a mailing list”.
 * Attach them only for marketing / campaign mail — not payouts, bookings, or security.
 */
function shouldAttachListUnsubscribe(slug) {
  const s = String(slug || '').trim();
  if (!s) return false;
  if (MARKETING_EMAIL_SLUGS.has(s)) return true;
  if (
    s === 'organiser_rebrand_announcement' ||
    s === 'organiser_launch_invite' ||
    s === 'hubert_matchmaker_launching' ||
    s === 'organiser_directory_invite' ||
    s === 'organiser_directory_invite_nudge' ||
    s === 'organiser_directory_invite_day7' ||
    s === 'organiser_directory_invite_day21' ||
    s === 'organiser_directory_invite_day35' ||
    s === 'organiser_claimed_no_event' ||
    s === 'organiser_unclaimed_followup' ||
    s === 'organiser_call_followup' ||
    s === 'organiser_claim_invite' ||
    s === 'opportunity_claim_invite' ||
    s === 'affiliate_claim_invite' ||
    s === 'franchise_claim_invite' ||
    s === 'franchise_claim_invite_followup' ||
    s === 'distributorship_claim_invite' ||
    s === 'organiser_monthly_group_update' ||
    s === 'member_roster_new_event' ||
    s === 'saved_organiser_new_listing'
  ) {
    return true;
  }
  return false;
}

async function assertListUnsubscribeHonored(slug, to) {
  if (!shouldAttachListUnsubscribe(slug)) return;
  const { isEmailSuppressed } = require('./email-unsubscribe');
  if (await isEmailSuppressed(to)) {
    const err = new Error('emails_disabled');
    err.code = 'emails_disabled';
    throw err;
  }
}

async function sendTemplatedEmail({
  slug,
  to,
  variables,
  skipEmailCheck,
  skipUnsubscribeCheck,
  subject,
  resendTags,
  replyTo,
  from,
  bcc,
  idempotencyKey,
  attachments,
  opportunityId,
  skipClaimInviteRateLimit,
  forceClaimInvite,
  claimInviteSource,
}) {
  // skipEmailCheck only skips the PECR default (emails_enabled=false on a new login).
  // A recorded unsubscribe still stops every email that offers an unsubscribe link.
  if (!skipUnsubscribeCheck) {
    await assertListUnsubscribeHonored(slug, to);
  }
  if (isOpportunityClaimInviteSlug(slug)) {
    await assertOpportunityClaimInviteAllowed({
      slug,
      to,
      force: forceClaimInvite,
      skipClaimInviteRateLimit,
    });
  }
  if (!skipEmailCheck) {
    if (TRANSACTIONAL_EMAIL_SLUGS.has(slug)) {
      if (PREFERENCE_EMAIL_SLUGS[slug]) {
        const allowed = await canSendEmailCategory(to, PREFERENCE_EMAIL_SLUGS[slug]);
        if (!allowed) {
          const err = new Error('emails_disabled');
          err.code = 'emails_disabled';
          throw err;
        }
      }
    } else if (MARKETING_EMAIL_SLUGS.has(slug)) {
      const allowed = await canSendEmailCategory(to, 'marketing');
      if (!allowed) {
        const err = new Error('emails_disabled');
        err.code = 'emails_disabled';
        throw err;
      }
    } else if (PREFERENCE_EMAIL_SLUGS[slug]) {
      const allowed = await canSendEmailCategory(to, PREFERENCE_EMAIL_SLUGS[slug]);
      if (!allowed) {
        const err = new Error('emails_disabled');
        err.code = 'emails_disabled';
        throw err;
      }
    } else {
      const hub = await getHubAccountForEmail(to);
      if (!hub) {
        const { isEmailSuppressed } = require('./email-unsubscribe');
        if (await isEmailSuppressed(to)) {
          const err = new Error('emails_disabled');
          err.code = 'emails_disabled';
          throw err;
        }
      }
      const allowed = await getEmailsEnabledForEmail(to);
      if (!allowed) {
        const err = new Error('emails_disabled');
        err.code = 'emails_disabled';
        throw err;
      }
    }
  }

  const built = await buildEmailFromTemplate(slug, variables, { recipientEmail: to });
  const siteUrl = emailSiteBase(process.env.SITE_URL);
  const sponsorTags = [];
  if (Array.isArray(built.sponsorTracked) && built.sponsorTracked.length) {
    sponsorTags.push({ name: 'has_sponsor', value: '1' });
    const primary = built.sponsorTracked[0];
    const company = String(
      (primary && (primary.company || primary.companyName || primary.brand)) || ''
    )
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);
    if (company) sponsorTags.push({ name: 'sponsor_brand', value: company });
  }
  const mergedTags = []
    .concat(Array.isArray(resendTags) ? resendTags : [])
    .concat(sponsorTags);
  let claimInviteIdempotency = String(idempotencyKey || '').trim();
  if (!claimInviteIdempotency && isOpportunityClaimInviteSlug(slug)) {
    const day = new Date().toISOString().slice(0, 10);
    const emailKey = String(to || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9@._+-]+/g, '-');
    claimInviteIdempotency = ('claim-' + slug + '-' + emailKey + '-' + day).slice(0, 256);
  }
  const result = await sendViaResend({
    to,
    subject: subject || built.subject,
    html: built.html,
    tags: mergedTags.length ? mergedTags : resendTags,
    replyTo,
    from,
    fromDisplayName: fromDisplayNameForSlug(slug),
    bcc,
    skipAllowlist: shouldSkipEmailAllowlist(slug),
    listUnsubscribeUrl: shouldAttachListUnsubscribe(slug) ? oneClickUnsubscribeUrl(siteUrl, to) : '',
    idempotencyKey: claimInviteIdempotency || idempotencyKey,
    attachments,
  });
  if (Array.isArray(built.sponsorTracked) && built.sponsorTracked.length) {
    try {
      await recordSponsorEmailSends(
        built.sponsorTracked,
        built.template && built.template.slug ? built.template.slug : slug,
        result && result.id
      );
    } catch (_e) {
      /* reporting must not block email delivery */
    }
  }
  if (isOpportunityClaimInviteSlug(slug)) {
    try {
      const vars = variables && typeof variables === 'object' ? variables : {};
      await logOpportunityClaimInviteSent({
        slug,
        to,
        opportunityId:
          opportunityId ||
          vars.opportunity_id ||
          vars.opportunityId ||
          null,
        opportunityTitle: vars.opportunity_title || vars.opportunityTitle || null,
        source: claimInviteSource || null,
        resendId: result && result.id,
      });
    } catch (_e) {
      /* rate-limit log must not block delivery */
    }
  }
  return {
    ...result,
    subject: subject || built.subject,
    slug: built.template.slug,
    template_source: built.templateSource || 'database',
  };
}

module.exports = {
  replacePlaceholders,
  buildEmailFromTemplate,
  sendTemplatedEmail,
  sendViaResend,
  formatResendFrom,
  shouldAttachListUnsubscribe,
};
