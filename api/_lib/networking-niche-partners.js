/**
 * Industry Sponsor placements on Events niche landings (/networking/industry/:slug).
 * Logo + link only — website placement, not included in hub emails.
 * Slot prefix: networking_niche_partner_*
 */
const { listNetworkingNiches, getNetworkingNiche } = require('./networking-niches');
const { isPublishableSponsorBlock } = require('./cms-sponsor-fields');
const { applyPrepaidTermDiscount } = require('./sponsorship-term-discounts');

const NICHE_PARTNER_SLOT_PREFIX = 'networking_niche_partner_';
const LAUNCH_END_ISO = '2027-03-01T00:00:00.000Z';
const NICHE_PARTNER_VAT_RATE = 0.2;
const NICHE_PARTNER_PREPAID_TERMS = [6, 12];

const LAUNCH_PRICING = {
  singleMonthlyPence: 2900,
  singleLabel: '£29',
};

const REGULAR_PRICING = {
  singleMonthlyPence: 7900,
  singleLabel: '£79',
};

function normalizeNichePartnerTerm(value) {
  const raw = String(value == null ? '' : value).trim().toLowerCase();
  if (!raw || raw === 'monthly' || raw === 'month' || raw === 'rolling' || raw === '0') {
    return { billingMode: 'monthly', termMonths: null };
  }
  if (raw === 'yearly' || raw === 'year' || raw === 'annual' || raw === 'annually') {
    return { billingMode: 'prepaid', termMonths: 12 };
  }
  const n = parseInt(raw, 10);
  if (NICHE_PARTNER_PREPAID_TERMS.includes(n)) {
    return { billingMode: 'prepaid', termMonths: n };
  }
  return { billingMode: 'monthly', termMonths: null };
}

function isOfferedNichePartnerCheckoutTerm(term) {
  const raw = String(term == null ? '' : term).trim().toLowerCase();
  if (!raw || raw === 'monthly' || raw === 'month' || raw === 'rolling' || raw === '0') return true;
  return normalizeNichePartnerTerm(term).billingMode === 'prepaid';
}

function addMonthsUtc(baseDate, months) {
  const d = new Date(baseDate);
  d.setUTCMonth(d.getUTCMonth() + Math.max(0, Math.floor(Number(months) || 0)));
  return d;
}

function isPrepaidNichePartnerHoldId(subscriptionId) {
  return String(subscriptionId || '')
    .trim()
    .toLowerCase()
    .startsWith('prepaid:');
}

function nichePartnerSlotKey(slug) {
  return NICHE_PARTNER_SLOT_PREFIX + String(slug || '').trim().toLowerCase();
}

function parseNichePartnerSlot(slot) {
  const key = String(slot || '').trim();
  if (!key.startsWith(NICHE_PARTNER_SLOT_PREFIX)) return null;
  const niche = getNetworkingNiche(key.slice(NICHE_PARTNER_SLOT_PREFIX.length));
  if (!niche) return null;
  return { slug: niche.slug, slot: key, niche };
}

function listNichePartnerNiches() {
  return listNetworkingNiches().map((niche) => ({
    slug: niche.slug,
    name: niche.name,
    slot: nichePartnerSlotKey(niche.slug),
    path: niche.path,
  }));
}

function isLaunchPricingActive(now = new Date()) {
  return now.getTime() < new Date(LAUNCH_END_ISO).getTime();
}

function activePricing(now = new Date()) {
  return isLaunchPricingActive(now) ? LAUNCH_PRICING : REGULAR_PRICING;
}

function calculateNichePartnerQuote(nicheCount, now = new Date(), term = null) {
  const count = Math.max(0, Math.floor(Number(nicheCount) || 0));
  const pricing = activePricing(now);
  const monthlyPence = count * pricing.singleMonthlyPence;
  const { billingMode, termMonths } = normalizeNichePartnerTerm(term);
  const listSubtotalExVatPence = monthlyPence * (billingMode === 'prepaid' ? termMonths : 1);
  const discounted =
    billingMode === 'prepaid'
      ? applyPrepaidTermDiscount(listSubtotalExVatPence, termMonths)
      : { listPence: listSubtotalExVatPence, discountPercent: 0, discountPence: 0, netPence: listSubtotalExVatPence };
  const subtotalExVatPence = discounted.netPence;
  const vatPence = Math.round(subtotalExVatPence * NICHE_PARTNER_VAT_RATE);
  return {
    nicheCount: count,
    billingMode,
    termMonths,
    monthlyPence,
    monthlyGbp: monthlyPence / 100,
    listSubtotalExVatPence: discounted.listPence,
    discountPercent: discounted.discountPercent,
    discountPence: discounted.discountPence,
    subtotalExVatPence,
    vatPence,
    totalPence: subtotalExVatPence + vatPence,
    pricing,
    isLaunch: isLaunchPricingActive(now),
    launchEnds: LAUNCH_END_ISO,
  };
}

function normalizeNicheSlugs(input) {
  const raw = Array.isArray(input) ? input : String(input || '').split(/[,\s]+/);
  const out = [];
  const seen = new Set();
  raw.forEach((item) => {
    const niche = getNetworkingNiche(item);
    if (!niche || seen.has(niche.slug)) return;
    seen.add(niche.slug);
    out.push(niche.slug);
  });
  return out;
}

function parseAvailableFrom(row) {
  const raw = row?.sponsor_available_from;
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function hasActiveNicheHold(row, now = new Date()) {
  if (!row) return false;
  if (isPublishableSponsorBlock(row, row.slot)) return true;
  if (!String(row.sponsor_subscription_id || '').trim()) return false;
  const availableFrom = parseAvailableFrom(row);
  if (!availableFrom) return true;
  return availableFrom.getTime() > now.getTime();
}

function nichePartnerStatus(row, now = new Date()) {
  const availableFrom = parseAvailableFrom(row);
  if (availableFrom && availableFrom.getTime() <= now.getTime()) return 'available';
  if (isPublishableSponsorBlock(row, row?.slot)) return 'live';
  if (!hasActiveNicheHold(row, now)) return 'available';
  if (availableFrom && availableFrom.getTime() > now.getTime()) return 'booked_until';
  return 'booked';
}

async function getNichePartnerAvailability(sb) {
  const niches = listNichePartnerNiches();
  const res = await sb
    .from('cms_blocks')
    .select('*')
    .in(
      'slot',
      niches.map((n) => n.slot)
    );
  if (res.error) throw new Error(res.error.message);
  const bySlot = new Map((res.data || []).map((row) => [row.slot, row]));
  const now = new Date();
  const pricing = activePricing(now);

  const rows = niches.map((niche) => {
    const row = bySlot.get(niche.slot) || null;
    const status = nichePartnerStatus(row, now);
    const availableFrom = parseAvailableFrom(row);
    return {
      ...niche,
      status,
      live: status === 'live',
      available: status === 'available',
      booked: status === 'live' || status === 'booked' || status === 'booked_until',
      availableFrom:
        availableFrom && availableFrom.getTime() > now.getTime() ? availableFrom.toISOString() : null,
    };
  });

  return {
    launchEnds: LAUNCH_END_ISO,
    isLaunch: pricing === LAUNCH_PRICING,
    pricing: {
      singleMonthlyGbp: pricing.singleMonthlyPence / 100,
      singleLabel: pricing.singleLabel,
      regularSingleLabel: REGULAR_PRICING.singleLabel,
      vatRate: NICHE_PARTNER_VAT_RATE,
      prepaidTerms: NICHE_PARTNER_PREPAID_TERMS.slice(),
      prepaidDiscounts: { 6: 10, 12: 15 },
    },
    niches: rows,
    availableNiches: rows.filter((n) => n.available),
    bookedNiches: rows.filter((n) => n.booked),
  };
}

function validateCheckoutNiches(slugs, availability, term = null) {
  const normalized = normalizeNicheSlugs(slugs);
  if (!normalized.length) return { ok: false, error: 'no_niches_selected' };

  const availableSet = new Set((availability.availableNiches || []).map((n) => n.slug));
  const unavailable = normalized.filter((slug) => !availableSet.has(slug));
  if (unavailable.length) {
    return {
      ok: false,
      error: 'niches_unavailable',
      unavailable,
      message: 'One or more industries are no longer available: ' + unavailable.join(', '),
    };
  }
  if (!isOfferedNichePartnerCheckoutTerm(term)) {
    return { ok: false, error: 'invalid_term', message: 'Choose monthly, 6 months or yearly.' };
  }
  return {
    ok: true,
    niches: normalized,
    quote: calculateNichePartnerQuote(normalized.length, new Date(), term),
  };
}

module.exports = {
  NICHE_PARTNER_SLOT_PREFIX,
  LAUNCH_END_ISO,
  LAUNCH_PRICING,
  REGULAR_PRICING,
  nichePartnerSlotKey,
  parseNichePartnerSlot,
  listNichePartnerNiches,
  isLaunchPricingActive,
  activePricing,
  normalizeNichePartnerTerm,
  addMonthsUtc,
  isPrepaidNichePartnerHoldId,
  calculateNichePartnerQuote,
  normalizeNicheSlugs,
  getNichePartnerAvailability,
  validateCheckoutNiches,
  nichePartnerStatus,
  parseAvailableFrom,
};
