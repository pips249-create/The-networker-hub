const crypto = require('crypto');

const PLAN_GROUP_LIMITS = {
  starter: 1,
  growth: 5,
  scale: 20,
  enterprise: null,
};

const CHECKOUT_EXTERNAL = 'external_connected';
const CHECKOUT_LINK_OUT = 'external_link';
const CHECKOUT_HUB = 'hub';

function accountHasAdminConnectedGrant(account) {
  return Boolean(account && String(account.connected_booking_granted_at || '').trim());
}

function accountHasLinkOutGrant(account) {
  return Boolean(account && String(account.link_out_granted_at || '').trim());
}

/**
 * Connected booking is launched for all organisers by default.
 * Set CONNECTED_BOOKING_ENABLED=false to kill-switch (optional preview allowlist still works).
 */
function connectedBookingFeatureEnabled() {
  const raw = process.env.CONNECTED_BOOKING_ENABLED;
  if (raw == null || String(raw).trim() === '') return true;
  const v = String(raw).trim().toLowerCase();
  if (v === '0' || v === 'false' || v === 'no' || v === 'off') return false;
  return v === '1' || v === 'true' || v === 'yes';
}

/**
 * Private preview allowlist — only applies when Connected is kill-switched
 * (CONNECTED_BOOKING_ENABLED=false). Ignored while the feature is live for everyone.
 */
function connectedBookingPreviewEmails() {
  const raw = String(process.env.CONNECTED_BOOKING_PREVIEW_EMAILS || '').trim();
  if (!raw) return null;
  const list = raw
    .split(/[,;\s]+/)
    .map((e) => String(e || '').trim().toLowerCase())
    .filter(Boolean);
  return list.length ? list : null;
}

/** Pilot: activate Connected booking without Stripe for these organiser login emails. */
function connectedBookingPilotGrantEmails() {
  const raw = String(process.env.CONNECTED_BOOKING_PILOT_GRANT_EMAILS || '').trim();
  if (!raw) return null;
  const list = raw
    .split(/[,;\s]+/)
    .map((e) => String(e || '').trim().toLowerCase())
    .filter(Boolean);
  return list.length ? list : null;
}

/**
 * Connected booking is free by default (no Stripe subscribe).
 * Set CONNECTED_BOOKING_REQUIRE_SUBSCRIPTION=true to restore paid plans.
 */
function connectedBookingFreeEnabled() {
  const requirePaid = String(process.env.CONNECTED_BOOKING_REQUIRE_SUBSCRIPTION || '')
    .trim()
    .toLowerCase();
  if (requirePaid === '1' || requirePaid === 'true' || requirePaid === 'yes') return false;
  return true;
}

/** Default plan when activating free Connected — enterprise = unlimited organiser pages (no slot caps). */
function connectedBookingFreeDefaultPlan() {
  const plan = String(process.env.CONNECTED_BOOKING_FREE_PLAN || 'enterprise')
    .trim()
    .toLowerCase();
  return plan in PLAN_GROUP_LIMITS ? plan : 'enterprise';
}

/**
 * Pilot grant plan. While Connected is free, always unlimited (enterprise) —
 * ignore CONNECTED_BOOKING_PILOT_GRANT_PLAN=starter so organisers never see slot assignment.
 * Limited pilot plans only apply when CONNECTED_BOOKING_REQUIRE_SUBSCRIPTION=true.
 */
function connectedBookingPilotGrantPlan() {
  if (connectedBookingFreeEnabled()) {
    return connectedBookingFreeDefaultPlan();
  }
  const plan = String(process.env.CONNECTED_BOOKING_PILOT_GRANT_PLAN || 'starter').trim().toLowerCase();
  return plan in PLAN_GROUP_LIMITS ? plan : 'starter';
}

function connectedBookingPilotGrantEligible(email) {
  const em = normalizeConnectedBookingEmail(email);
  if (!em) return false;
  const list = connectedBookingPilotGrantEmails();
  return Boolean(list && list.includes(em));
}

/**
 * Link Out listings are free by default (no £9.99 gate).
 * Set LINK_OUT_REQUIRE_PAYMENT=true to restore paid / grant-only entitlement.
 */
function linkOutFreeEnabled() {
  const requirePaid = String(process.env.LINK_OUT_REQUIRE_PAYMENT || '')
    .trim()
    .toLowerCase();
  if (requirePaid === '1' || requirePaid === 'true' || requirePaid === 'yes') return false;
  return true;
}

function connectedBookingPreviewLocked() {
  // Preview lock only applies while Connected is kill-switched.
  if (connectedBookingFeatureEnabled()) return false;
  return Boolean(connectedBookingPreviewEmails()?.length);
}

function normalizeConnectedBookingEmail(email) {
  return String(email || '')
    .trim()
    .toLowerCase();
}

/** Session/UI/API access for a signed-in organiser email. */
function connectedBookingAllowedForEmail(email) {
  const em = normalizeConnectedBookingEmail(email);
  if (!em) return false;
  // Live for everyone (default). Preview list is ignored while enabled.
  if (connectedBookingFeatureEnabled()) return true;
  // Kill-switch: only preview / pilot emails can still use Connected.
  const preview = connectedBookingPreviewEmails();
  if (preview) {
    if (preview.includes(em)) return true;
    // Pilot grant list doubles as preview access — avoid duplicating emails on Vercel.
    if (connectedBookingPilotGrantEligible(email)) return true;
  }
  return false;
}

function connectedBookingAllowedForSession(session) {
  return connectedBookingAllowedForEmail(session?.email);
}

/** Webhooks & server paths without a session (e.g. integration POST). */
function connectedBookingOperationsEnabled() {
  if (connectedBookingFeatureEnabled()) return true;
  return connectedBookingPreviewLocked();
}

function isExternalConnectedEvent(row) {
  return String(row?.checkout_mode || CHECKOUT_HUB).trim() === CHECKOUT_EXTERNAL;
}

function isExternalLinkOutEvent(row) {
  return String(row?.checkout_mode || CHECKOUT_HUB).trim() === CHECKOUT_LINK_OUT;
}

/** Connected or Link Out — both send buyers to an external booking URL. */
function isExternalCheckoutEvent(row) {
  return isExternalConnectedEvent(row) || isExternalLinkOutEvent(row);
}

/**
 * Map a requested checkout_mode to what the account is allowed to keep.
 * If Connected is requested but unavailable, fall back to Link Out (when granted)
 * instead of hub — otherwise booking-URL edits on mis-tagged external_connected
 * events silently drop to hub and organisers cannot fix the public CTA.
 */
function resolveRequestedCheckoutMode(rawMode, entitlements) {
  const mode = String(rawMode || CHECKOUT_HUB).trim();
  const canConnected = Boolean(entitlements && entitlements.canConnected);
  const canLinkOut = Boolean(entitlements && entitlements.canLinkOut);
  if (mode === CHECKOUT_EXTERNAL) {
    if (canConnected) return CHECKOUT_EXTERNAL;
    if (canLinkOut) return CHECKOUT_LINK_OUT;
    return CHECKOUT_HUB;
  }
  if (mode === CHECKOUT_LINK_OUT) {
    return canLinkOut || canConnected ? CHECKOUT_LINK_OUT : CHECKOUT_HUB;
  }
  return CHECKOUT_HUB;
}

/** Public listing + attendee checkout (includes rows saved with URL/price but checkout_mode stuck on hub). */
function publicListingUsesExternalBooking(row) {
  if (!row) return false;
  if (isExternalCheckoutEvent(row)) return true;
  return Boolean(
    String(row.external_booking_url || '').trim() &&
      String(row.external_price_label || '').trim()
  );
}

function normalizeExternalPriceLabel(raw) {
  let text = String(raw || '').trim();
  if (!text) return '';
  // Common typo / casing: "Fro £455" or "from £455" → "From £455"
  text = text.replace(/^fro(?:m)?(\s+)/i, 'From$1');
  // Never brand ticket platforms on browse cards (imports sometimes stored "See Eventbrite").
  if (
    /^(enquire|inquire|ask|contact)(\s+(for\s+)?(price|pricing|details|tickets?))?\s+(on|via|at|with)\s+(eventbrite|ticket\s*tailor|trybooking|humanitix|meetup)\s*$/i.test(
      text
    )
  ) {
    return 'Enquire for price';
  }
  if (
    /^(see|view|book|buy|get|register|tickets?)(\s+(tickets?|free|now))?\s*(on|via|at|with)?\s*(eventbrite|ticket\s*tailor|trybooking|humanitix|meetup)\s*$/i.test(
      text
    ) ||
    /^(see|view|book|buy|get)?\s*(tickets?\s*(on|via|at)\s*)?(eventbrite|ticket\s*tailor|trybooking|humanitix|meetup)\s*$/i.test(
      text
    ) ||
    /^see\s+eventbrite$/i.test(text)
  ) {
    return 'Get tickets';
  }
  // Strip leftover platform names when the rest is a usable price label.
  text = text
    .replace(/\s+(on|via|at|with)\s+(eventbrite|ticket\s*tailor|trybooking|humanitix|meetup)\s*$/i, '')
    .trim();
  if (text.length > 80) return text.slice(0, 80).trim();
  return text;
}

/** Short promo / note under the Link Out or Connected booking disclaimer (plain text). */
function normalizeExternalBookingNote(raw) {
  let text = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  if (text.length > 160) return text.slice(0, 160).trim();
  return text;
}

/** Numeric Eventbrite event id from public /e/… or checkout-external?eid= URLs. */
function parseEventbriteEventIdFromUrl(raw) {
  const url = String(raw || '').trim();
  if (!url || !/eventbrite/i.test(url)) return '';
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return '';
  }
  const eidParam = String(parsed.searchParams.get('eid') || '').trim();
  if (/^\d+$/.test(eidParam)) return eidParam;
  const numericPath = parsed.pathname.match(/\/e\/(\d{6,})(?:\/|$)/i);
  if (numericPath) return numericPath[1];
  const pathId = parsed.pathname.match(/-(\d{8,})(?:\/|$)/);
  if (pathId) return pathId[1];
  return '';
}

/** Send attendees to ticket checkout, not the Eventbrite marketing listing. */
function preferEventbriteCheckoutUrl(raw) {
  const url = String(raw || '').trim();
  if (!url || !/eventbrite/i.test(url)) return url;
  if (/checkout-external|orderstart/i.test(url)) return url;
  const eid = parseEventbriteEventIdFromUrl(url);
  if (!eid) return url;
  try {
    const parsed = new URL(url);
    const host = /\.co\.uk/i.test(parsed.hostname) ? 'www.eventbrite.co.uk' : 'www.eventbrite.com';
    return `https://${host}/checkout-external?eid=${eid}`;
  } catch {
    return url;
  }
}

function isTicketTailorWebhookEventId(raw) {
  return /^ev_/i.test(String(raw || '').trim());
}

function validateProviderExternalEventId(provider, externalEventId) {
  const p = String(provider || '').trim().toLowerCase();
  const id = String(externalEventId || '').trim();
  if (!id || p === 'own_site' || p === 'custom') return { ok: true };
  if (p === 'ticket_tailor' && !isTicketTailorWebhookEventId(id)) {
    return {
      ok: false,
      error: 'invalid_ticket_tailor_event_id',
      message:
        'Ticket Tailor sync needs the ev_… event id from Box office (webhooks do not use the checkout URL slug).',
    };
  }
  return { ok: true };
}

function guessProviderExternalEventId(provider, raw) {
  const platform = String(provider || '').trim().toLowerCase();
  const url = String(raw || '').trim();
  if (!platform || !url) return '';
  if (platform === 'eventbrite') return parseEventbriteEventIdFromUrl(url);
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return '';
  }
  if (platform === 'luma' && /lu\.ma|luma\.com/i.test(parsed.hostname)) {
    const slug = parsed.pathname.replace(/^\/+/, '').split('/')[0];
    if (slug && !/^event$/i.test(slug)) return slug;
  }
  if (platform === 'ticket_tailor' && /tickettailor|ticket-tailor/i.test(url)) {
    const m = parsed.pathname.match(/\/events\/([^/?#]+)/i);
    if (m) return m[1];
  }
  if (platform === 'trybooking' && /trybooking/i.test(url)) {
    const m = parsed.pathname.match(/\/(\d{5,})(?:\/|$)/);
    if (m) return m[1];
  }
  return '';
}

function looksLikeEmailAddress(raw) {
  const email = String(raw || '').trim();
  // Practical check for booking CTAs — not full RFC validation.
  // Reject protocol prefixes (mailto:foo@bar.com would otherwise match).
  if (!email || email.includes(':') || /[\s<>]/.test(email)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/**
 * Accept https booking pages, or an email / mailto: for “email to book” Link Out.
 * Bare emails become mailto:… so the public CTA opens the visitor’s mail app.
 */
function normalizeExternalBookingUrl(raw) {
  const url = String(raw || '').trim();
  if (!url) return '';

  if (looksLikeEmailAddress(url)) {
    return 'mailto:' + url.toLowerCase();
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return '';
  }

  if (parsed.protocol === 'mailto:') {
    const email = decodeURIComponent(
      String(parsed.pathname || '')
        .replace(/^\/*/, '')
        .split('?')[0] ||
        String(url)
          .replace(/^mailto:/i, '')
          .split('?')[0] ||
        ''
    ).trim();
    if (!looksLikeEmailAddress(email)) return '';
    return 'mailto:' + email.toLowerCase();
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
  const normalized = parsed.toString();
  return preferEventbriteCheckoutUrl(normalized);
}

function isMailtoBookingUrl(raw) {
  return /^mailto:/i.test(String(raw || '').trim());
}

function parseExternalPriceLabelToDisplay(label) {
  const text = normalizeExternalPriceLabel(label);
  if (!text) return { display: '', priceKey: 'paid', priceNum: 0 };
  if (/^free$/i.test(text)) return { display: 'Free', priceKey: 'free', priceNum: 0 };
  const fromMatch = text.match(/^from\s+£?\s*([\d,.]+)/i);
  if (fromMatch) {
    const n = Number(String(fromMatch[1]).replace(/,/g, ''));
    const num = Number.isFinite(n) ? n : 0;
    return {
      display: /^From\b/.test(text) ? text : `From £${num.toFixed(2)}`,
      priceKey: num > 0 ? 'paid' : 'free',
      priceNum: num,
    };
  }
  const poundMatch = text.match(/£?\s*([\d,.]+)/);
  if (poundMatch) {
    const n = Number(String(poundMatch[1]).replace(/,/g, ''));
    const num = Number.isFinite(n) ? n : 0;
    if (num <= 0) return { display: 'Free', priceKey: 'free', priceNum: 0 };
    return { display: text.includes('£') ? text : `£${num.toFixed(2)}`, priceKey: 'paid', priceNum: num };
  }
  return { display: text, priceKey: 'paid', priceNum: 0 };
}

function newWebhookSecret() {
  return crypto.randomBytes(32).toString('hex');
}

function signWebhookPayload(secret, rawBody) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

function verifyWebhookSignature(secret, rawBody, signatureHeader) {
  const sig = String(signatureHeader || '').trim();
  if (!secret || !sig) return false;
  const expected = signWebhookPayload(secret, rawBody);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(sig.replace(/^sha256=/i, ''), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function groupLimitForPlan(plan) {
  const key = String(plan || '').trim().toLowerCase();
  if (!key || !(key in PLAN_GROUP_LIMITS)) return 0;
  return PLAN_GROUP_LIMITS[key];
}

function isConnectedPlanActive(account) {
  if (!account) return false;
  return String(account.connected_booking_status || '').trim() === 'active';
}

/**
 * Auto-publish Eventbrite imports onto The Networker UK when the listing is complete.
 * Set EVENTBRITE_IMPORT_AUTO_PUBLISH=false to force drafts only (pilot kill switch).
 */
function eventbriteImportAutoPublishEnabled() {
  const raw = String(process.env.EVENTBRITE_IMPORT_AUTO_PUBLISH || '')
    .trim()
    .toLowerCase();
  if (raw === '0' || raw === 'false' || raw === 'no' || raw === 'off') return false;
  return true;
}

module.exports = {
  PLAN_GROUP_LIMITS,
  CHECKOUT_EXTERNAL,
  CHECKOUT_LINK_OUT,
  CHECKOUT_HUB,
  connectedBookingFeatureEnabled,
  connectedBookingPreviewEmails,
  connectedBookingPilotGrantEmails,
  connectedBookingPilotGrantPlan,
  connectedBookingPilotGrantEligible,
  connectedBookingFreeEnabled,
  connectedBookingFreeDefaultPlan,
  eventbriteImportAutoPublishEnabled,
  linkOutFreeEnabled,
  connectedBookingPreviewLocked,
  connectedBookingAllowedForEmail,
  connectedBookingAllowedForSession,
  connectedBookingOperationsEnabled,
  normalizeConnectedBookingEmail,
  accountHasAdminConnectedGrant,
  accountHasLinkOutGrant,
  isExternalConnectedEvent,
  isExternalLinkOutEvent,
  isExternalCheckoutEvent,
  resolveRequestedCheckoutMode,
  publicListingUsesExternalBooking,
  normalizeExternalPriceLabel,
  normalizeExternalBookingNote,
  normalizeExternalBookingUrl,
  isMailtoBookingUrl,
  looksLikeEmailAddress,
  parseEventbriteEventIdFromUrl,
  preferEventbriteCheckoutUrl,
  guessProviderExternalEventId,
  isTicketTailorWebhookEventId,
  validateProviderExternalEventId,
  parseExternalPriceLabelToDisplay,
  newWebhookSecret,
  signWebhookPayload,
  verifyWebhookSignature,
  groupLimitForPlan,
  isConnectedPlanActive,
};
