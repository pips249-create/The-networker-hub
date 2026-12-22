/**
 * Customer-facing booking fee helpers (4.5% + 20p per ticket).
 * Mirrors api/_lib/booking-fees.js for browse listings and checkout UI.
 */
(function (global) {
  const BOOKING_FEE_RATE = 0.045;
  const BOOKING_FEE_PER_TICKET = 0.2;
  const ORGANISER_VAT_RATE = 0.2;
  const BOOKING_FEE_LABEL = 'Booking fee (4.5% + 20p per ticket)';
  const ORGANISER_VAT_LABEL = 'VAT (20%)';

  function roundMoney(amount) {
    return Math.round(Number(amount) * 100) / 100;
  }

  function clampQty(qty) {
    const q = parseInt(qty, 10);
    return Number.isFinite(q) && q >= 1 ? q : 1;
  }

  function normalizeVatTreatment(raw) {
    const v = String(raw || '')
      .trim()
      .toLowerCase();
    if (v === 'added') return 'added';
    if (v === 'none' || v === 'not_registered' || v === 'not-registered') return 'none';
    return 'included';
  }

  function eventVatTreatment(ev) {
    return normalizeVatTreatment(ev && (ev.vatTreatment || ev.vat_treatment));
  }

  function calculateBookingFee(subtotalPounds, qty) {
    const sub = Number(subtotalPounds) || 0;
    if (sub <= 0) return 0;
    const q = clampQty(qty);
    return roundMoney(sub * BOOKING_FEE_RATE + BOOKING_FEE_PER_TICKET * q);
  }

  function calculateCheckoutTotals(unitPricePounds, qty, vatTreatment) {
    const q = clampQty(qty);
    const unit = Number(unitPricePounds) || 0;
    const subtotal = roundMoney(unit * q);
    const treatment = normalizeVatTreatment(vatTreatment);
    const vat = treatment === 'added' && subtotal > 0 ? roundMoney(subtotal * ORGANISER_VAT_RATE) : 0;
    const fee = calculateBookingFee(subtotal, q);
    const total = roundMoney(subtotal + vat + fee);
    return {
      subtotal: subtotal,
      vat: vat,
      fee: fee,
      total: total,
      qty: q,
      unitPrice: unit,
      vatTreatment: treatment,
      organiserGross: roundMoney(subtotal + vat),
    };
  }

  function listingPriceNum(ev) {
    if (!ev || ev.priceKey === 'free' || /^free$/i.test(String(ev.price || ''))) return 0;
    const ticketPrice = Number(ev.priceNum);
    if (!Number.isFinite(ticketPrice) || ticketPrice <= 0) return 0;
    // Link Out / Connected: listing price is informational only — no Hub booking fee.
    if (listingUsesExternalBooking(ev)) return roundMoney(ticketPrice);
    return calculateCheckoutTotals(ticketPrice, 1, eventVatTreatment(ev)).total;
  }

  function formatPounds(amount) {
    const n = Number(amount) || 0;
    if (n <= 0) return 'Free';
    return n % 1 === 0 ? '£' + n.toFixed(0) : '£' + n.toFixed(2);
  }

  function guestVisitTrialSuffix(ev, options) {
    const opts = options || {};
    if (ev.guestPassesDisabled) return '';
    const allowed = Number(ev.complimentaryVisitsAllowed) || 0;
    if (allowed < 1) return '';

    const eligibility = opts.guestVisitEligibility || null;
    if (eligibility && eligibility.isRosterMember) return '';
    if (eligibility && eligibility.signedOut) {
      return allowed === 1 ? 'up to 1 free visit' : 'up to ' + allowed + ' free visits';
    }
    if (eligibility && eligibility.eligible === true && Number.isFinite(Number(eligibility.remaining))) {
      const remaining = Math.max(0, Number(eligibility.remaining) || 0);
      if (remaining < 1) return '';
      return remaining === 1 ? '1 free visit left' : remaining + ' free visits left';
    }

    if (opts.guestVisitRemaining != null && Number.isFinite(Number(opts.guestVisitRemaining))) {
      const remaining = Math.max(0, Number(opts.guestVisitRemaining) || 0);
      if (remaining < 1) return '';
      return remaining === 1 ? '1 free visit left' : remaining + ' free visits left';
    }

    // Public browse copy: organiser allowance, not the viewer's remaining balance.
    return allowed === 1 ? 'up to 1 free visit' : 'up to ' + allowed + ' free visits';
  }

  function isMembersOnlyListing(ev) {
    const mode = String(ev?.attendanceMode || '').trim();
    if (mode === 'category_exclusivity' || mode === 'osop') return false;
    return Boolean(ev?.isMembersOnlyEvent);
  }

  function listingShowsFrom(ev, options) {
    const opts = options || {};
    if (opts.withFrom === true) return true;
    if (opts.withFrom === false) return false;
    if (ev && typeof ev.priceVaries === 'boolean') return Boolean(ev.priceVaries);
    const tickets = ev && Array.isArray(ev.tickets) ? ev.tickets : null;
    if (tickets && tickets.length) {
      const paidCents = tickets
        .filter(function (t) {
          return !t.isGuestVisit && !t.isAlumni && !t.isMembersOnly;
        })
        .map(function (t) {
          return Math.round((Number(t.priceNum) || 0) * 100);
        })
        .filter(function (c) {
          return c > 0;
        });
      return new Set(paidCents).size > 1;
    }
    return false;
  }

  function listingUsesExternalBooking(ev) {
    if (!ev) return false;
    const mode = String(ev.checkoutMode || ev.checkout_mode || '').trim();
    if (mode === 'external_connected' || mode === 'external_link') {
      return true;
    }
    const url = String(ev.externalBookingUrl || ev.external_booking_url || '').trim();
    const label = String(ev.externalPriceLabel || ev.external_price_label || '').trim();
    return Boolean(url && label);
  }

  /** Organiser-entered Link Out / Connected price text (keep “From £455.00” as typed). */
  function normalizeExternalListingPriceLabel(raw) {
    let text = String(raw || '').trim();
    if (!text) return '';
    // Common typo / casing: "Fro £455" or "from £455" → "From £455"
    text = text.replace(/^fro(?:m)?(\s+)/i, 'From$1');
    // Never brand ticket platforms on the card (imports sometimes stored "See Eventbrite").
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
    text = text
      .replace(/\s+(on|via|at|with)\s+(eventbrite|ticket\s*tailor|trybooking|humanitix|meetup)\s*$/i, '')
      .trim();
    return text;
  }

  function externalListingPriceLabel(ev) {
    if (!ev) return '';
    const raw = normalizeExternalListingPriceLabel(
      ev.externalPriceLabel || ev.external_price_label || ''
    );
    if (raw) return raw;
    return normalizeExternalListingPriceLabel(ev.price || '');
  }

  function listingPriceUnknown(ev) {
    if (!ev || isMembersOnlyListing(ev)) return false;
    // Connected booking publishes the price on the organiser site — never "ask".
    if (listingUsesExternalBooking(ev)) return false;
    if (ev.priceKey === 'enquire') return true;
    // Older payloads labelled a missing tier as Free. A real free event has a £0 tier.
    return ev.hasTicketTiers === false && ev.hasFreeTickets !== true && ev.priceKey === 'free';
  }

  function listingPriceLabel(ev, options) {
    const opts = options || {};
    const withFrom = listingShowsFrom(ev, opts);
    if (isMembersOnlyListing(ev)) {
      return 'Members only';
    }
    if (listingPriceUnknown(ev)) {
      return 'Enquire for price';
    }
    if (listingUsesExternalBooking(ev)) {
      const external = externalListingPriceLabel(ev);
      if (external) return external;
      if (!ev || ev.priceKey === 'free' || /^free$/i.test(String(ev.price || ''))) {
        return 'Free';
      }
      const amount = listingPriceNum(ev);
      if (amount <= 0) return 'Free';
      const formatted = formatPounds(amount);
      return withFrom ? 'From ' + formatted : formatted;
    }
    if (
      String(ev?.attendanceMode || '') === 'guest_programme' ||
      String(ev?.attendanceMode || '') === 'membership_meeting'
    ) {
      const member =
        ev.priceKey === 'free' || /^free$/i.test(String(ev.price || ''))
          ? 'Free'
          : withFrom
            ? 'from ' + formatPounds(listingPriceNum(ev))
            : formatPounds(listingPriceNum(ev));
      const trial = guestVisitTrialSuffix(ev, opts);
      return trial ? member + ' · ' + trial : member;
    }
    if (!ev || ev.priceKey === 'free' || /^free$/i.test(String(ev.price || ''))) {
      return 'Free';
    }
    const total = listingPriceNum(ev);
    if (total <= 0) return String(ev.price || 'Free');
    const formatted = formatPounds(total);
    return withFrom ? 'from ' + formatted : formatted;
  }

  global.HubBookingFees = {
    BOOKING_FEE_RATE: BOOKING_FEE_RATE,
    BOOKING_FEE_PER_TICKET: BOOKING_FEE_PER_TICKET,
    ORGANISER_VAT_RATE: ORGANISER_VAT_RATE,
    BOOKING_FEE_LABEL: BOOKING_FEE_LABEL,
    ORGANISER_VAT_LABEL: ORGANISER_VAT_LABEL,
    normalizeVatTreatment: normalizeVatTreatment,
    eventVatTreatment: eventVatTreatment,
    calculateBookingFee: calculateBookingFee,
    calculateCheckoutTotals: calculateCheckoutTotals,
    listingPriceNum: listingPriceNum,
    formatPounds: formatPounds,
    listingShowsFrom: listingShowsFrom,
    listingUsesExternalBooking: listingUsesExternalBooking,
    externalListingPriceLabel: externalListingPriceLabel,
    listingPriceUnknown: listingPriceUnknown,
    listingPriceLabel: listingPriceLabel,
  };
})(typeof window !== 'undefined' ? window : globalThis);
