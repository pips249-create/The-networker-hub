const Stripe = require('stripe');
const { BOOKING_FEE_NON_REFUNDABLE_NOTE } = require('./booking-fees');
const {
  calculateOpportunityListingTotals,
} = require('./opportunity-listing-pricing');
const { getCatalogPriceId } = require('./hub-stripe-catalog');

function getStripeSecretKey() {
  return String(process.env.STRIPE_SECRET_KEY || '').trim();
}

function isStripeCheckoutConfigured() {
  return Boolean(getStripeSecretKey());
}

let client = null;

function getStripeClient() {
  const key = getStripeSecretKey();
  if (!key) throw new Error('stripe_not_configured');
  if (!client) client = new Stripe(key);
  return client;
}

/**
 * Checkout with ticket line item(s), optional organiser VAT, plus booking-fee line item.
 */
async function createPaidCheckoutSession(opts) {
  const stripe = getStripeClient();
  const { ORGANISER_VAT_LABEL } = require('./booking-fees');
  const qty = opts.qty || 1;
  const unitAmount = Math.round((Number(opts.unitPricePounds) || 0) * 100);
  if (unitAmount <= 0) throw new Error('invalid_ticket_price');

  const lineItems = [
    {
      price_data: {
        currency: 'gbp',
        product_data: {
          name: `${opts.eventTitle || 'Event'} — ${opts.ticketName || 'Ticket'}`,
        },
        unit_amount: unitAmount,
      },
      quantity: qty,
    },
  ];

  const vatPence = Math.round((Number(opts.organiserVatPounds) || 0) * 100);
  if (vatPence > 0) {
    lineItems.push({
      price_data: {
        currency: 'gbp',
        product_data: {
          name: ORGANISER_VAT_LABEL,
          description: 'VAT on ticket price (charged by the event organiser)',
        },
        unit_amount: vatPence,
      },
      quantity: 1,
    });
  }

  const feePence = Math.round((Number(opts.bookingFeePounds) || 0) * 100);
  if (feePence > 0) {
    lineItems.push({
      price_data: {
        currency: 'gbp',
        product_data: {
          name: 'Booking fee',
          description: BOOKING_FEE_NON_REFUNDABLE_NOTE,
        },
        unit_amount: feePence,
      },
      quantity: 1,
    });
  }

  const sessionParams = {
    mode: 'payment',
    customer_email: opts.email,
    client_reference_id: opts.clientReferenceId,
    metadata: {
      checkout_type: opts.checkoutType || 'event_ticket',
      event_id: opts.eventId,
      ticket_id: opts.ticketId || '',
      registration_id: opts.registrationId || '',
      attendee_email: opts.email || '',
      attendee_name: opts.name || '',
      guest_names: JSON.stringify(opts.guestNames || []).slice(0, 500),
      dietary_requirements: String(opts.dietaryRequirements || '').trim().slice(0, 500),
      accessibility_requirements: String(opts.accessibilityRequirements || '').trim().slice(0, 500),
      alumni_invite_token: String(opts.alumniInviteToken || '').trim().slice(0, 120),
      ce_member_token: String(opts.ceMemberToken || '').trim().slice(0, 120),
      ce_member_direct_book: opts.ceMemberDirectBook ? '1' : '',
      quantity: String(opts.qty || 1),
      bundle_event_ids: String(opts.bundleEventIds || '').slice(0, 500),
      bundle_ticket_ids: String(opts.bundleTicketIds || '').slice(0, 500),
      vat_treatment: String(opts.vatTreatment || '').trim().slice(0, 20),
      organiser_vat_pence: String(Math.max(0, vatPence)),
      booking_fee_pence: String(Math.max(0, feePence)),
    },
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
    line_items: lineItems,
  };

  if (opts.paymentIntentData && typeof opts.paymentIntentData === 'object') {
    sessionParams.payment_intent_data = opts.paymentIntentData;
  }
  applyCheckoutReceiptEmail(sessionParams, opts.email);

  const stripeAccountId = String(opts.stripeAccountId || '').trim();
  if (stripeAccountId) {
    return stripe.checkout.sessions.create(sessionParams, { stripeAccount: stripeAccountId });
  }

  return stripe.checkout.sessions.create(sessionParams);
}

function siteBaseUrl() {
  return String(process.env.SITE_URL || 'https://the-networker-hub.vercel.app').replace(/\/$/, '');
}

/**
 * Ensure Stripe can email a card receipt for one-time Checkout payments.
 * Setting receipt_email on the PaymentIntent sends a live-mode receipt even when
 * Dashboard → Customer emails → Successful payments is off.
 * Subscriptions use Hub receipt emails (invoice emails still need Dashboard settings).
 */
function applyCheckoutReceiptEmail(sessionParams, email) {
  const trimmed = String(email || '').trim().toLowerCase();
  if (!trimmed || !sessionParams || typeof sessionParams !== 'object') return sessionParams;
  if (!sessionParams.customer_email) sessionParams.customer_email = trimmed;
  if (String(sessionParams.mode || '').trim() !== 'payment') return sessionParams;
  const existing =
    sessionParams.payment_intent_data && typeof sessionParams.payment_intent_data === 'object'
      ? sessionParams.payment_intent_data
      : {};
  sessionParams.payment_intent_data = {
    ...existing,
    receipt_email: trimmed,
  };
  return sessionParams;
}

function formatGbpFromAmountTotal(amountTotal) {
  const n = Number(amountTotal);
  if (!Number.isFinite(n) || n < 0) return '';
  return '£' + (n / 100).toFixed(2).replace(/\.00$/, '');
}

function lineItemFromCatalog(catalogKey, fallbackPriceData) {
  const priceId = getCatalogPriceId(catalogKey);
  if (priceId) return { price: priceId, quantity: 1 };
  return { price_data: fallbackPriceData, quantity: 1 };
}

/**
 * Business opportunity directory listing — £25/month + VAT, monthly Stripe subscription.
 */
async function createOpportunityListingCheckoutSession(opts) {
  const stripe = getStripeClient();
  const opportunityId = String(opts.opportunityId || '').trim();
  if (!opportunityId) throw new Error('missing_opportunity_id');

  const totals = calculateOpportunityListingTotals(1);
  const title = String(opts.opportunityTitle || 'Business opportunity').trim();
  const { withAffiliateMetadata } = require('./affiliate-programme');
  const metadata = withAffiliateMetadata(
    {
      opportunity_id: opportunityId,
      checkout_type: 'opportunity_listing',
      billing_mode: 'subscription',
      listing_months: '1',
      owner_email: String(opts.email || '').toLowerCase(),
      amount_ex_vat_pence: String(totals.monthlyExVatPence || totals.subtotalExVatPence || 2500),
    },
    opts.affiliateCode
  );

  const sessionParams = {
    mode: 'subscription',
    customer_email: opts.email,
    client_reference_id: 'opp-listing-' + opportunityId,
    metadata,
    subscription_data: { metadata },
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
    line_items: [
      {
        price_data: {
          currency: 'gbp',
          product_data: {
            name: 'Business opportunity listing',
            description:
              'Monthly directory listing for "' +
              title +
              '" on The Networker UK (£25/month + VAT)',
          },
          unit_amount: totals.monthlyExVatPence,
          recurring: { interval: 'month' },
        },
        quantity: 1,
      },
      {
        price_data: {
          currency: 'gbp',
          product_data: {
            name: 'VAT (20%)',
            description: 'VAT on monthly business opportunity listing',
          },
          unit_amount: totals.monthlyVatPence,
          recurring: { interval: 'month' },
        },
        quantity: 1,
      },
    ],
  };
  applyCheckoutReceiptEmail(sessionParams, opts.email);
  return stripe.checkout.sessions.create(sessionParams);
}

/**
 * One-time premium business opportunity listing (£55 for up to 30 days).
 */
async function createOpportunityPremiumCheckoutSession(opts) {
  const stripe = getStripeClient();
  const opportunityId = String(opts.opportunityId || '').trim();
  if (!opportunityId) throw new Error('missing_opportunity_id');

  const amountPence = 5500;
  const title = String(opts.opportunityTitle || 'Business opportunity').trim();
  const { withAffiliateMetadata } = require('./affiliate-programme');
  const metadata = withAffiliateMetadata(
    {
      opportunity_id: opportunityId,
      checkout_type: 'opportunity_premium',
      featured_amount_pence: String(amountPence),
      amount_ex_vat_pence: String(amountPence),
      owner_email: String(opts.email || '').toLowerCase(),
    },
    opts.affiliateCode
  );

  const sessionParams = {
    mode: 'payment',
    customer_email: opts.email,
    client_reference_id: 'opp-premium-' + opportunityId,
    metadata,
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
    line_items: [
      {
        price_data: {
          currency: 'gbp',
          product_data: {
            name: 'Premium business opportunity listing',
            description:
              'Featured Opportunity Boost for "' +
              title +
              '" — Premium badge in the opportunities grid for up to 30 days',
          },
          unit_amount: amountPence,
        },
        quantity: 1,
      },
    ],
  };
  applyCheckoutReceiptEmail(sessionParams, opts.email);
  return stripe.checkout.sessions.create(sessionParams);
}

async function retrieveCheckoutSession(sessionId, options = {}) {
  const stripe = getStripeClient();
  const id = String(sessionId || '').trim();
  const params = { expand: ['subscription'] };
  const stripeAccountId = String(options.stripeAccountId || '').trim();
  if (stripeAccountId) {
    return stripe.checkout.sessions.retrieve(id, params, { stripeAccount: stripeAccountId });
  }
  return stripe.checkout.sessions.retrieve(id, params);
}

const { FEATURED_PLANS, normalizePlanId } = require('./event-featured-plans');

/**
 * One-off featured event listing (up to £55 one-time).
 */
async function createEventFeaturedCheckoutSession(opts) {
  const stripe = getStripeClient();
  const eventId = String(opts.eventId || '').trim();
  const planId = normalizePlanId(opts.planId);
  if (!eventId) throw new Error('missing_event_id');
  if (!planId) throw new Error('invalid_plan');

  const plan = FEATURED_PLANS[planId];
  const eventTitle = String(opts.eventTitle || 'Event').trim();
  const amountPence =
    opts.amountPence != null && Number.isFinite(Number(opts.amountPence))
      ? Math.max(0, Math.round(Number(opts.amountPence)))
      : plan.amountPence;
  const lineDescription =
    String(opts.lineItemDescription || '').trim() ||
    'Premium spotlight placement for "' + eventTitle + '"';

  const sessionParams = {
    mode: 'payment',
    customer_email: opts.email,
    client_reference_id: 'event-featured-' + eventId + '-' + planId,
    metadata: {
      event_id: eventId,
      featured_plan: planId,
      featured_amount_pence: String(amountPence),
      checkout_type: 'event_featured',
      owner_email: String(opts.email || '').toLowerCase(),
    },
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
    line_items: [
      amountPence > 0 && planId === '1month' && plan.amountPence > 0 && amountPence === plan.amountPence
        ? lineItemFromCatalog('event_featured_1month', {
            currency: 'gbp',
            product_data: {
              name: 'Featured event listing — ' + plan.label,
              description: lineDescription,
            },
            unit_amount: amountPence,
          })
        : {
            price_data: {
              currency: 'gbp',
              product_data: {
                name: 'Featured event listing — ' + plan.label,
                description: lineDescription,
              },
              unit_amount: amountPence,
            },
            quantity: 1,
          },
    ],
  };
  applyCheckoutReceiptEmail(sessionParams, opts.email);
  return stripe.checkout.sessions.create(sessionParams);
}

/**
 * Extra monthly group-update send credits (platform one-time payment).
 */
async function createGroupUpdateCreditsCheckoutSession(opts) {
  const stripe = getStripeClient();
  const { getCreditPack } = require('./group-update-credits');
  const organiserId = String(opts.organiserId || '').trim();
  const pack = getCreditPack(opts.packId);
  if (!organiserId) throw new Error('missing_organiser_id');
  if (!pack) throw new Error('invalid_pack');

  const groupName = String(opts.groupName || 'Your group').trim() || 'Your group';
  const amountPence = pack.amountPence;

  const sessionParams = {
    mode: 'payment',
    customer_email: opts.email,
    client_reference_id: 'ogu-credits-' + organiserId + '-' + pack.id,
    metadata: {
      checkout_type: 'group_update_credits',
      organiser_id: organiserId,
      credit_pack: pack.id,
      credit_quantity: String(pack.credits),
      amount_pence: String(amountPence),
      owner_email: String(opts.email || '').toLowerCase(),
    },
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
    line_items: [
      lineItemFromCatalog(pack.catalogKey, {
        currency: 'gbp',
        product_data: {
          name: 'Monthly group update — ' + pack.label,
          description: pack.blurb + ' · ' + groupName,
        },
        unit_amount: amountPence,
      }),
    ],
  };
  applyCheckoutReceiptEmail(sessionParams, opts.email);
  return stripe.checkout.sessions.create(sessionParams);
}

/**
 * Extra Attendee round-up / Who’s going send credits (platform one-time payment).
 */
async function createConnectionsCreditsCheckoutSession(opts) {
  const stripe = getStripeClient();
  const { getCreditPack } = require('./connections-credits');
  const organiserId = String(opts.organiserId || '').trim();
  const pack = getCreditPack(opts.packId);
  if (!organiserId) throw new Error('missing_organiser_id');
  if (!pack) throw new Error('invalid_pack');

  const groupName = String(opts.groupName || 'Your group').trim() || 'Your group';
  const amountPence = pack.amountPence;

  const sessionParams = {
    mode: 'payment',
    customer_email: opts.email,
    client_reference_id: 'oec-credits-' + organiserId + '-' + pack.id,
    metadata: {
      checkout_type: 'connections_credits',
      organiser_id: organiserId,
      credit_pack: pack.id,
      credit_quantity: String(pack.credits),
      amount_pence: String(amountPence),
      owner_email: String(opts.email || '').toLowerCase(),
    },
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
    line_items: [
      lineItemFromCatalog(pack.catalogKey, {
        currency: 'gbp',
        product_data: {
          name: 'Attendee round-up — ' + pack.label,
          description: pack.blurb + ' · ' + groupName,
        },
        unit_amount: amountPence,
      }),
    ],
  };
  applyCheckoutReceiptEmail(sessionParams, opts.email);
  return stripe.checkout.sessions.create(sessionParams);
}

/**
 * City Partner — monthly subscription or prepaid 6 / 12 months.
 */
async function createCityPartnerCheckoutSession(opts) {
  const stripe = getStripeClient();
  const cities = Array.isArray(opts.cities) ? opts.cities : [];
  if (!cities.length) throw new Error('missing_cities');

  const {
    normalizeCityPartnerTerm,
    calculateCityPartnerQuote,
    listCityPartnerRegions,
  } = require('./networking-city-partners');

  const term = normalizeCityPartnerTerm(opts.termMonths != null ? opts.termMonths : opts.term);
  const quote = calculateCityPartnerQuote(cities.length, new Date(), term.termMonths || 'monthly');
  const prepaid = quote.billingMode === 'prepaid';
  const cityNames = cities
    .map((slug) => {
      const match = listCityPartnerRegions().find((r) => r.slug === slug);
      return match ? match.name : slug;
    })
    .join(', ');

  const lineItems = [];
  const launchNote = quote.isLaunch ? ' Launch rate until 1 Dec 2026.' : '';
  const termLabel = prepaid
    ? quote.termMonths === 12
      ? '1 year prepaid'
      : quote.termMonths + ' month' + (quote.termMonths === 1 ? '' : 's') + ' prepaid'
    : 'monthly';
  const discountNote =
    prepaid && quote.discountPercent > 0
      ? ' Includes ' + quote.discountPercent + '% prepaid discount.'
      : '';
  const vatNote =
    quote.vatPence > 0
      ? ' Includes 20% VAT (£' + (quote.vatPence / 100).toFixed(2) + ').'
      : '';

  // Single line item (VAT inclusive) so Apple Pay / wallets show one clear total.
  // Separate "VAT (20%)" recurring products previously left orphan payments when
  // cms_blocks rows were missing, and made wallet checkout totals harder to read.
  lineItems.push({
    price_data: {
      currency: 'gbp',
      product_data: {
        name: 'City Partner — ' + cityNames + (prepaid ? ' (' + termLabel + ')' : ''),
        description:
          'Logo + CTA on regional networking pages. Website only — not in hub emails.' +
          launchNote +
          discountNote +
          vatNote +
          (prepaid ? '' : ' Renews monthly until cancelled.'),
      },
      unit_amount: quote.totalPence,
      ...(prepaid ? {} : { recurring: { interval: 'month' } }),
    },
    quantity: 1,
  });

  const metadata = {
    checkout_type: 'hub_sponsorship',
    revenue_category: 'events',
    placement: 'city_partner',
    networking_cities: cities.join(','),
    package_name: 'City Partner — ' + cityNames,
    city_partner_bundles: String(quote.bundles),
    city_partner_singles: String(quote.singles),
    billing_mode: quote.billingMode,
    term_months: prepaid ? String(quote.termMonths) : 'monthly',
    discount_percent: String(quote.discountPercent || 0),
    amount_ex_vat_pence: String(quote.subtotalExVatPence),
    vat_pence: String(quote.vatPence),
  };
  const { withAffiliateMetadata } = require('./affiliate-programme');
  const metaWithAffiliate = withAffiliateMetadata(metadata, opts.affiliateCode);

  const sessionParams = {
    mode: prepaid ? 'payment' : 'subscription',
    customer_email: opts.email,
    client_reference_id: 'city-partner-' + cities.join('-').slice(0, 100),
    metadata: metaWithAffiliate,
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
    line_items: lineItems,
  };

  if (!prepaid) {
    sessionParams.subscription_data = { metadata: metaWithAffiliate };
  }

  applyCheckoutReceiptEmail(sessionParams, opts.email);
  return stripe.checkout.sessions.create(sessionParams);
}

/**
 * County Sponsor — monthly subscription or prepaid 6 / 12 months.
 */
async function createCountyPartnerCheckoutSession(opts) {
  const stripe = getStripeClient();
  const counties = Array.isArray(opts.counties) ? opts.counties : [];
  if (!counties.length) throw new Error('missing_counties');

  const {
    normalizeCountyPartnerTerm,
    calculateCountyPartnerQuote,
    listCountyPartnerRegions,
  } = require('./networking-county-partners');

  const term = normalizeCountyPartnerTerm(opts.termMonths != null ? opts.termMonths : opts.term);
  const quote = calculateCountyPartnerQuote(counties.length, new Date(), term.termMonths || 'monthly');
  const prepaid = quote.billingMode === 'prepaid';
  const countyNames = counties
    .map((slug) => {
      const match = listCountyPartnerRegions().find((r) => r.slug === slug);
      return match ? match.name : slug;
    })
    .join(', ');

  const launchNote = quote.isLaunch ? ' Launch rate until 1 Dec 2026.' : '';
  const termLabel = prepaid
    ? quote.termMonths === 12
      ? '1 year prepaid'
      : quote.termMonths + ' month' + (quote.termMonths === 1 ? '' : 's') + ' prepaid'
    : 'monthly';
  const discountNote =
    prepaid && quote.discountPercent > 0
      ? ' Includes ' + quote.discountPercent + '% prepaid discount.'
      : '';
  const vatNote =
    quote.vatPence > 0
      ? ' Includes 20% VAT (£' + (quote.vatPence / 100).toFixed(2) + ').'
      : '';

  const lineItems = [
    {
      price_data: {
        currency: 'gbp',
        product_data: {
          name: 'County Sponsor — ' + countyNames + (prepaid ? ' (' + termLabel + ')' : ''),
          description:
            'Logo + link on county networking hubs. Website only — not in hub emails.' +
            launchNote +
            discountNote +
            vatNote +
            (prepaid ? '' : ' Renews monthly until cancelled.'),
        },
        unit_amount: quote.totalPence,
        ...(prepaid ? {} : { recurring: { interval: 'month' } }),
      },
      quantity: 1,
    },
  ];

  const metadata = {
    checkout_type: 'hub_sponsorship',
    revenue_category: 'events',
    placement: 'county_partner',
    networking_counties: counties.join(','),
    package_name: 'County Sponsor — ' + countyNames,
    billing_mode: quote.billingMode,
    term_months: prepaid ? String(quote.termMonths) : 'monthly',
    discount_percent: String(quote.discountPercent || 0),
    amount_ex_vat_pence: String(quote.subtotalExVatPence),
    vat_pence: String(quote.vatPence),
  };
  const { withAffiliateMetadata } = require('./affiliate-programme');
  const metaWithAffiliate = withAffiliateMetadata(metadata, opts.affiliateCode);

  const sessionParams = {
    mode: prepaid ? 'payment' : 'subscription',
    customer_email: opts.email,
    client_reference_id: 'county-partner-' + counties.join('-').slice(0, 100),
    metadata: metaWithAffiliate,
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
    line_items: lineItems,
  };

  if (!prepaid) {
    sessionParams.subscription_data = { metadata: metaWithAffiliate };
  }

  applyCheckoutReceiptEmail(sessionParams, opts.email);
  return stripe.checkout.sessions.create(sessionParams);
}

/**
 * Industry Sponsor (Events niche landings) — monthly subscription or prepaid 6 / 12 months.
 */
async function createNichePartnerCheckoutSession(opts) {
  const stripe = getStripeClient();
  const niches = Array.isArray(opts.niches) ? opts.niches : [];
  if (!niches.length) throw new Error('missing_niches');

  const {
    normalizeNichePartnerTerm,
    calculateNichePartnerQuote,
    listNichePartnerNiches,
  } = require('./networking-niche-partners');

  const term = normalizeNichePartnerTerm(opts.termMonths != null ? opts.termMonths : opts.term);
  const quote = calculateNichePartnerQuote(niches.length, new Date(), term.termMonths || 'monthly');
  const prepaid = quote.billingMode === 'prepaid';
  const nicheNames = niches
    .map((slug) => {
      const match = listNichePartnerNiches().find((n) => n.slug === slug);
      return match ? match.name : slug;
    })
    .join(', ');

  const launchNote = quote.isLaunch ? ' Launch rate until 1 Mar 2027.' : '';
  const termLabel = prepaid
    ? quote.termMonths === 12
      ? '1 year prepaid'
      : quote.termMonths + ' months prepaid'
    : 'monthly';
  const discountNote =
    prepaid && quote.discountPercent > 0
      ? ' Includes ' + quote.discountPercent + '% prepaid discount.'
      : '';
  const vatNote =
    quote.vatPence > 0
      ? ' Includes 20% VAT (£' + (quote.vatPence / 100).toFixed(2) + ').'
      : '';

  const lineItems = [
    {
      price_data: {
        currency: 'gbp',
        product_data: {
          name: 'Industry Sponsor: ' + nicheNames + (prepaid ? ' (' + termLabel + ')' : ''),
          description:
            'Logo + link on industry networking pages. Website only, not in hub emails.' +
            launchNote +
            discountNote +
            vatNote +
            (prepaid ? '' : ' Renews monthly until cancelled.'),
        },
        unit_amount: quote.totalPence,
        ...(prepaid ? {} : { recurring: { interval: 'month' } }),
      },
      quantity: 1,
    },
  ];

  const metadata = {
    checkout_type: 'hub_sponsorship',
    revenue_category: 'events',
    placement: 'niche_partner',
    networking_niches: niches.join(','),
    package_name: 'Industry Sponsor: ' + nicheNames,
    billing_mode: quote.billingMode,
    term_months: prepaid ? String(quote.termMonths) : 'monthly',
    discount_percent: String(quote.discountPercent || 0),
    amount_ex_vat_pence: String(quote.subtotalExVatPence),
    vat_pence: String(quote.vatPence),
  };
  const { withAffiliateMetadata } = require('./affiliate-programme');
  const metaWithAffiliate = withAffiliateMetadata(metadata, opts.affiliateCode);

  const sessionParams = {
    mode: prepaid ? 'payment' : 'subscription',
    customer_email: opts.email,
    client_reference_id: 'niche-partner-' + niches.join('-').slice(0, 100),
    metadata: metaWithAffiliate,
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
    line_items: lineItems,
  };

  if (!prepaid) {
    sessionParams.subscription_data = { metadata: metaWithAffiliate };
  }

  applyCheckoutReceiptEmail(sessionParams, opts.email);
  return stripe.checkout.sessions.create(sessionParams);
}

/**
 * Membership dues subscription — membership (+ optional organiser VAT) + booking fee (4.5% + 20p).
 */
async function createMembershipCheckoutSession(opts) {
  const stripe = getStripeClient();
  const {
    MEMBERSHIP_CHECKOUT_TYPE,
    MEMBERSHIP_FEE_LABEL,
    calculateMembershipTotals,
    applicationFeePercentFromPence,
    poundsFromPence,
    normalizeVatTreatment,
  } = require('./membership-billing');
  const { BOOKING_FEE_NON_REFUNDABLE_NOTE } = require('./booking-fees');

  const membershipPence = Math.round(Number(opts.membershipAmountPence) || 0);
  if (membershipPence < 100) throw new Error('invalid_membership_price');

  const interval = opts.interval === 'year' ? 'year' : 'month';
  const vatTreatment = normalizeVatTreatment(opts.vatTreatment);
  const totals = calculateMembershipTotals(poundsFromPence(membershipPence), vatTreatment);
  const membershipVatPence = Math.round(totals.membershipVat * 100);
  const feePence = Math.round(totals.fee * 100);
  const organiserPence = membershipPence + membershipVatPence;
  const hubPence = feePence;
  const orgName = String(opts.organiserName || 'Networking group').trim();
  const intervalLabel = interval === 'year' ? 'annual' : 'monthly';

  const metadata = {
    checkout_type: MEMBERSHIP_CHECKOUT_TYPE,
    organiser_id: String(opts.organiserId || '').trim(),
    attendee_email: String(opts.email || '').trim().toLowerCase(),
    attendee_name: String(opts.name || '').trim().slice(0, 200),
    attendee_id: String(opts.attendeeId || '').trim(),
    billing_interval: interval,
    membership_amount_pence: String(membershipPence),
    membership_vat_pence: String(membershipVatPence),
    hub_fee_pence: String(feePence),
    vat_treatment: vatTreatment,
  };

  const lineItems = [
    {
      price_data: {
        currency: 'gbp',
        product_data: {
          name: `${orgName} — ${intervalLabel} membership`,
        },
        unit_amount: membershipPence,
        recurring: { interval },
      },
      quantity: 1,
    },
  ];

  if (membershipVatPence > 0) {
    lineItems.push({
      price_data: {
        currency: 'gbp',
        product_data: {
          name: 'VAT on membership (20%)',
        },
        unit_amount: membershipVatPence,
        recurring: { interval },
      },
      quantity: 1,
    });
  }

  if (feePence > 0) {
    lineItems.push({
      price_data: {
        currency: 'gbp',
        product_data: {
          name: MEMBERSHIP_FEE_LABEL,
          description: BOOKING_FEE_NON_REFUNDABLE_NOTE,
        },
        unit_amount: feePence,
        recurring: { interval },
      },
      quantity: 1,
    });
  }

  const sessionParams = {
    mode: 'subscription',
    customer_email: opts.email,
    client_reference_id: String(opts.clientReferenceId || '').slice(0, 200),
    metadata,
    subscription_data: {
      metadata,
    },
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
    line_items: lineItems,
  };

  if (opts.subscriptionData && typeof opts.subscriptionData === 'object') {
    sessionParams.subscription_data = {
      ...sessionParams.subscription_data,
      ...opts.subscriptionData,
      metadata: {
        ...metadata,
        ...(opts.subscriptionData.metadata || {}),
      },
    };
  } else if (opts.stripeAccountId && hubPence > 0) {
    sessionParams.subscription_data.application_fee_percent = applicationFeePercentFromPence(
      organiserPence,
      hubPence
    );
    sessionParams.subscription_data.transfer_data = {
      destination: String(opts.stripeAccountId).trim(),
    };
  }

  return stripe.checkout.sessions.create(sessionParams);
}

/**
 * Connected booking — monthly plan on platform Stripe (ex VAT + VAT line items).
 */
async function createConnectedBookingCheckoutSession(opts) {
  const stripe = getStripeClient();
  const {
    connectedBookingPlanTotals,
    isSelfServeConnectedPlan,
  } = require('./connected-booking-pricing');
  const { CONNECTED_BOOKING_CHECKOUT_TYPE } = require('./connected-booking-subscriptions');

  const plan = String(opts.plan || '').trim().toLowerCase();
  if (!isSelfServeConnectedPlan(plan)) throw new Error('invalid_connected_booking_plan');

  const accountId = String(opts.organiserAccountId || '').trim();
  if (!accountId) throw new Error('missing_organiser_account_id');

  const totals = connectedBookingPlanTotals(plan);

  const metadata = {
    checkout_type: CONNECTED_BOOKING_CHECKOUT_TYPE,
    connected_booking_plan: plan,
    organiser_account_id: accountId,
    billing_mode: 'subscription',
    amount_ex_vat_pence: String(totals.monthlyExVatPence),
    vat_pence: String(totals.monthlyVatPence),
    owner_email: String(opts.email || '').toLowerCase(),
  };

  // Single VAT-inclusive recurring line (avoids Stripe failures from mixing catalog Price IDs + extra VAT lines).
  const lineItems = [
    {
      price_data: {
        currency: 'gbp',
        product_data: {
          name: 'Connected booking — ' + totals.label,
          description:
            totals.label +
            ' plan — list on The Networker UK, checkout on your site. £' +
            (totals.monthlyExVatPence / 100).toFixed(0) +
            '/month ex VAT (£' +
            (totals.totalPence / 100).toFixed(2) +
            '/month incl. 20% VAT). Renews monthly until cancelled.',
        },
        unit_amount: totals.totalPence,
        recurring: { interval: 'month' },
      },
      quantity: 1,
    },
  ];

  const site = siteBaseUrl();
  const successUrl =
    String(opts.successUrl || '').trim() ||
    site + '/organiser/?checkout=success&session_id={CHECKOUT_SESSION_ID}#connected-booking';
  const cancelUrl =
    String(opts.cancelUrl || '').trim() || site + '/organiser/?checkout=cancel#connected-booking';

  const allowPromo =
    String(process.env.CONNECTED_BOOKING_STRIPE_PROMOTION_CODES || '').trim().toLowerCase() ===
      'true' ||
    String(process.env.CONNECTED_BOOKING_STRIPE_PROMOTION_CODES || '').trim() === '1';

  return stripe.checkout.sessions.create({
    mode: 'subscription',
    customer_email: opts.email,
    client_reference_id: ('connected-booking-' + accountId).slice(0, 200),
    metadata,
    subscription_data: { metadata },
    success_url: successUrl,
    cancel_url: cancelUrl,
    line_items: lineItems,
    ...(allowPromo ? { allow_promotion_codes: true } : {}),
  });
}

async function createConnectedBookingBillingPortalSession(opts) {
  const stripe = getStripeClient();
  const customerId = String(opts.customerId || '').trim();
  if (!customerId) throw new Error('missing_customer');
  const returnUrl =
    String(opts.returnUrl || '').trim() || siteBaseUrl() + '/organiser/#connected-booking';
  return stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: returnUrl,
  });
}

/**
 * Member self-serve cancel / update card — Stripe Billing Portal on the platform customer.
 */
async function createMembershipBillingPortalSession(opts) {
  const stripe = getStripeClient();
  const customerId = String(opts.customerId || '').trim();
  if (!customerId) throw new Error('missing_customer');
  const returnUrl = String(opts.returnUrl || siteBaseUrl() + '/account/#memberships').trim();
  return stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: returnUrl,
  });
}

/**
 * Directory carousel — £55/mo + VAT subscription with uploaded creative in metadata.
 */
async function createDirectoryCarouselCheckoutSession(opts) {
  const stripe = getStripeClient();
  const { directoryCarouselQuote } = require('./directory-carousel-subscriptions');
  const quote = directoryCarouselQuote();
  const company = String(opts.companyName || opts.company_name || '').trim();
  const email = String(opts.email || '').trim().toLowerCase();
  const ctaUrl = String(opts.ctaUrl || opts.cta_url || '').trim();
  const ctaLabel = String(opts.ctaLabel || opts.cta_label || 'Find out more')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5)
    .join(' ');
  const logoUrl = String(opts.logoUrl || opts.logo_url || '').trim();
  if (!company) throw new Error('missing_company');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('missing_email');
  if (!/^https?:\/\//i.test(ctaUrl)) throw new Error('missing_cta_url');
  if (!/^https:\/\//i.test(logoUrl)) throw new Error('missing_logo_url');

  const catalogPriceId = getCatalogPriceId('events_directory_carousel');
  const lineItems = catalogPriceId
    ? [{ price: catalogPriceId, quantity: 1 }]
    : [
        {
          price_data: {
            currency: 'gbp',
            product_data: {
              name: 'Directory carousel — ' + company,
              description:
                'Sponsored logo card on the events directory. £55 + VAT per month. Renews until cancelled.',
            },
            unit_amount: quote.totalPence,
            recurring: { interval: 'month' },
          },
          quantity: 1,
        },
      ];

  const metadata = {
    checkout_type: 'events_directory_carousel',
    revenue_category: 'events',
    placement: 'events_directory_carousel',
    cms_slot: 'events_browse_carousel_ads',
    package_name: 'Directory carousel',
    company_name: company.slice(0, 120),
    contact_email: email.slice(0, 120),
    cta_url: ctaUrl.slice(0, 500),
    cta_label: (ctaLabel || 'Find out more').slice(0, 40),
    logo_url: logoUrl.slice(0, 500),
    amount_ex_vat_pence: String(quote.netPence),
    vat_pence: String(quote.vatPence),
  };
  const { withAffiliateMetadata } = require('./affiliate-programme');
  const metaWithAffiliate = withAffiliateMetadata(metadata, opts.affiliateCode);

  const sessionParams = {
    mode: 'subscription',
    customer_email: email,
    client_reference_id: ('dir-carousel-' + company).slice(0, 200),
    metadata: metaWithAffiliate,
    subscription_data: { metadata: metaWithAffiliate },
    success_url:
      String(opts.successUrl || '').trim() ||
      siteBaseUrl() + '/advertising?directory_carousel=success#ad-pkg-events-directory-carousel',
    cancel_url:
      String(opts.cancelUrl || '').trim() ||
      siteBaseUrl() + '/advertising?directory_carousel=cancel#ad-pkg-events-directory-carousel',
    line_items: lineItems,
  };

  applyCheckoutReceiptEmail(sessionParams, email);
  return stripe.checkout.sessions.create(sessionParams);
}

module.exports = {
  getStripeSecretKey,
  isStripeCheckoutConfigured,
  getStripeClient,
  applyCheckoutReceiptEmail,
  formatGbpFromAmountTotal,
  createPaidCheckoutSession,
  createOpportunityListingCheckoutSession,
  createOpportunityPremiumCheckoutSession,
  createEventFeaturedCheckoutSession,
  createGroupUpdateCreditsCheckoutSession,
  createConnectionsCreditsCheckoutSession,
  createCityPartnerCheckoutSession,
  createCountyPartnerCheckoutSession,
  createNichePartnerCheckoutSession,
  createDirectoryCarouselCheckoutSession,
  createMembershipCheckoutSession,
  createConnectedBookingCheckoutSession,
  createConnectedBookingBillingPortalSession,
  createMembershipBillingPortalSession,
  retrieveCheckoutSession,
  siteBaseUrl,
};
