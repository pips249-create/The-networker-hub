/**
 * Public events API — Supabase.
 */
const { getSupabaseAdmin, isSupabaseConfigured, supabaseConfig } = require('./supabase');
const { isEventCurrentlyFeatured } = require('./event-featured-plans');
const { eventImageUrl, normalizeEventImagePosition } = require('./event-image');
const { eventHasTicketsOnSale, resolveTicketSalesEnabled, earliestTicketSaleStart, formatTicketSalesOpensLabel, formatTicketSalesOpensShort, isEventPublishedForSale } = require('./ticket-sales');
const { connectRequiredForPaidCheckout } = require('./stripe-connect');
const { publicOrganiserSlug } = require('./organiser-slug');
const { isMembersOnlyTicket } = require('./ticket-visibility');
const {
  formatTimeRange,
  formatDateOnly,
  formatTime: formatEventTime,
  isEventPast,
  isEventStarted,
} = require('./event-timezone');

const IN_CHUNK_SIZE = 80;

function normalizeAttendanceMode(mode) {
  const m = String(mode || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (m === 'osop' || m === 'category_exclusivity') return 'category_exclusivity';
  if (m === 'membership_meeting' || m === 'networking_group' || m === 'networking_group_meeting') {
    return 'membership_meeting';
  }
  if (m === 'guest_programme' || m === 'guest_program') return 'guest_programme';
  if (m === 'tickets' || m === 'ticket' || m === 'open' || m === 'standard') return 'tickets';
  return 'tickets';
}

const BROWSE_ORGANISER_COLUMNS =
  'id,name,photo_url,description,listing_status,stripe_account_id,stripe_charges_enabled,stripe_connect_details_submitted,slug,average_rating,review_count';

const BROWSE_TICKET_COLUMNS =
  'id,event_id,price,quantity,name,ticket_type,description,sale_ends_at,sale_starts_at,status,visibility';

function applyUpcomingBrowseFilter(query, nowIso) {
  const now = nowIso || new Date().toISOString();
  return query.gt('starts_at', now);
}

function stripBrowseListPayload(ev) {
  if (!ev) return ev;
  const desc = String(ev.description || '');
  // Tickets are omitted on browse, but keep hasMembersOnlyTiers aligned with
  // isMembersOnlyEvent so clients cannot treat "member price + empty tickets"
  // as a members-only listing (Category Exclusivity with a member tier).
  const membersOnlyListing = Boolean(ev.isMembersOnlyEvent);
  return {
    ...ev,
    description: desc.length > 400 ? desc.slice(0, 400) : desc,
    tickets: [],
    hasMembersOnlyTiers: membersOnlyListing,
    organiserProfile: ev.organiserProfile ? String(ev.organiserProfile).slice(0, 200) : '',
    highlights: [],
    refundPolicy: null,
    refundPolicyDetails: null,
  };
}

async function fetchRowsInChunks(sb, table, idColumn, ids, select = '*') {
  const unique = [...new Set((ids || []).filter(Boolean))];
  if (!unique.length) return [];

  const rows = [];
  for (let i = 0; i < unique.length; i += IN_CHUNK_SIZE) {
    const chunk = unique.slice(i, i + IN_CHUNK_SIZE);
    const { data, error } = await sb.from(table).select(select).in(idColumn, chunk);
    if (error) throw new Error(error.message);
    rows.push(...(data || []));
  }
  return rows;
}

function parsePriceNum(raw) {
  if (raw == null || raw === '') return 0;
  const n = Number(String(raw).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

const PRICE_UNKNOWN_LABEL = 'Enquire for price';
const PRICE_UNKNOWN_KEY = 'enquire';

function normalizePrice(priceNum) {
  if (!priceNum || priceNum <= 0) return { display: 'Free', priceKey: 'free' };
  return { display: `£${priceNum.toFixed(2)}`, priceKey: 'paid' };
}

/**
 * No public ticket means the price has not been published. £0 on a real tier
 * is free; a missing tier is not.
 */
function publicPriceFromTiers(pricedTiers, options) {
  const opts = options || {};
  const tiers = pricedTiers || [];
  if (!tiers.length && !opts.isMembersOnlyEvent) {
    return { display: PRICE_UNKNOWN_LABEL, priceKey: PRICE_UNKNOWN_KEY, priceNum: 0 };
  }
  const priceNum = tiers.length
    ? Math.min(...tiers.map((t) => t.priceNum).filter((n) => n >= 0))
    : 0;
  const normalized = normalizePrice(Number.isFinite(priceNum) ? priceNum : 0);
  return {
    display: normalized.display,
    priceKey: normalized.priceKey,
    priceNum: Number.isFinite(priceNum) ? priceNum : 0,
  };
}

/** True when public paid tiers have more than one distinct face price (browse "from £X"). */
function publicPaidPricesVary(pricedTiers) {
  const cents = (pricedTiers || [])
    .map((t) => Math.round((Number(t.priceNum) || 0) * 100))
    .filter((c) => c > 0);
  return new Set(cents).size > 1;
}

const {
  normalizeEventType,
  slugForEventType,
  parseTypeCategory: parseMeetingCategory,
} = require('./event-types');
const { plainEventDescription } = require('./event-description');
const { publicEventSlug } = require('./event-slug');

function parseTypeCategory(raw) {
  return parseMeetingCategory(raw);
}

function slugifyType(raw) {
  return slugForEventType(normalizeEventType(raw));
}

function slugLocation(loc) {
  return String(loc || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function slugIndustry(ind) {
  return String(ind || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function slugFormat(fmt) {
  const raw = String(fmt || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.includes('online') && !raw.includes('person')) return 'online';
  if (raw.includes('person') || raw.includes('in-person') || raw.includes('in person')) return 'in-person';
  return raw.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function eventTypeTabCategory(raw) {
  const t = normalizeEventType(raw);
  if (t === 'Exhibition') return 'exhibition';
  if (t === 'Conference') return 'conference';
  if (t === 'Events') return 'events';
  if (t === 'Awards') return 'awards';
  if (t === 'Webinar') return 'webinar';
  if (t === 'Workshop') return 'workshop';
  if (t === 'Seminar') return 'seminar';
  if (t === 'Masterclass') return 'masterclass';
  return 'meeting';
}

/** Matches browse_events_index.format_tab — online when a meeting link exists. */
function resolveFormatTab(row) {
  const tab = String(row?.format_tab || '')
    .trim()
    .toLowerCase();
  if (tab === 'online' || tab === 'in-person') return tab;

  const mt = String(row?.meeting_type || '').trim();
  if (/online/i.test(mt) && !/person/i.test(mt)) return 'online';
  if (String(row?.meeting_link || '').trim()) return 'online';
  return 'in-person';
}

function formatTabToLabel(tab) {
  if (tab === 'online') return 'Online';
  return 'In person';
}

function inferMeetingType(row) {
  return formatTabToLabel(resolveFormatTab(row));
}

function resolvedEventType(row, typeRaw) {
  return typeRaw;
}

function ukOutcode(postcode) {
  const m = String(postcode || '')
    .trim()
    .toUpperCase()
    .match(/^([A-Z]{1,2}\d{1,2}[A-Z]?)/);
  return m ? m[1] : '';
}


function formatDateParts(startsAt) {
  if (!startsAt) return { iso: '', ts: null, display: '', short: '', dateOnly: '', time: '' };
  const d = new Date(startsAt);
  if (Number.isNaN(d.getTime())) {
    return { iso: '', ts: null, display: '', short: '', dateOnly: '', time: '' };
  }
  const iso = d.toISOString();
  const dateOnly = formatDateOnly(startsAt);
  const time = formatEventTime(startsAt);
  const display = `${dateOnly}, ${time}`;
  const short = d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/London',
  });
  return { iso, ts: d.getTime(), display, short, dateOnly, time };
}

function cardLocationLabel(row) {
  const city = String(row.city || '').trim();
  if (city) return city.slice(0, 20);
  const outcode = String(row.outcode || '').trim() || ukOutcode(row.postcode);
  if (outcode) return outcode.slice(0, 20);
  const tab = resolveFormatTab(row);
  if (tab === 'online') return 'Online';
  const { eventIsVenueTbc } = require('./venue-tbc');
  if (eventIsVenueTbc(row)) return 'Venue TBC';
  const venue = String(row.venue || '').trim();
  if (venue) return venue.slice(0, 20);
  return 'Venue TBC';
}

/** Public location fields: city-only / missing address → Venue TBC. */
function publicLocationFields(row, format) {
  const { eventIsVenueTbc } = require('./venue-tbc');
  const city = String(row.city || '').trim();
  const online = format === 'Online' || resolveFormatTab(row) === 'online';
  if (online) {
    return {
      city,
      location: 'Online',
      locationShort: 'Online',
      postcode: '',
      outcode: String(row.outcode || '').trim() || '',
      address: '',
      venue: '',
      venueTbc: false,
    };
  }
  const base = {
    city,
    location: String(row.location_label || row.city || row.venue || '').trim(),
    locationShort: '',
    postcode: String(row.postcode || '').trim(),
    outcode: String(row.outcode || '').trim() || ukOutcode(row.postcode),
    address: String(row.address || '').trim(),
    venue: String(row.venue || '').trim(),
    venueTbc: false,
  };
  base.locationShort = cardLocationLabel(row) || base.location.slice(0, 20);
  if (!eventIsVenueTbc(row)) return base;
  const label = city || 'Venue TBC';
  return {
    city,
    location: label,
    locationShort: label.slice(0, 20),
    postcode: '',
    outcode: String(row.outcode || '').trim() || '',
    address: '',
    venue: 'Venue TBC',
    venueTbc: true,
  };
}

function buildDateLine(location, parsedDate, time) {
  const parts = [parsedDate.short, time, location].filter(Boolean);
  return parts.join(' · ');
}

function ticketIsApplication(row, name) {
  const ticketType = String(row.ticket_type || '').toLowerCase();
  const ticketName = String(name || row.name || '').toLowerCase();
  return ticketType.includes('application') || /application to attend/.test(ticketName);
}

function ticketIsAlumni(row, ticketName) {
  const ticketType = String(row.ticket_type || row.ticketType || '').trim();
  if (ticketType === 'Alumni') return true;
  return /^alumni/i.test(String(ticketName || row.name || '').trim());
}

function ticketIsGuestVisit(row, ticketName) {
  const ticketType = String(row.ticket_type || row.ticketType || '').trim();
  if (ticketType === 'Guest-visit') return true;
  return /^guest\s*visit$/i.test(String(ticketName || row.name || '').trim());
}

function ticketRowToTier(row, registrationCount) {
  const priceNum = parsePriceNum(row.price);
  const { display: price, priceKey } = normalizePrice(priceNum);
  const qtyRaw = row.quantity != null ? Number(row.quantity) : null;
  const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? Math.floor(qtyRaw) : null;
  const sold = Math.max(0, Number(registrationCount) || 0);
  const soldOut = qty !== null && Number.isFinite(qty) && sold >= qty;
  const name = String(row.name || 'Ticket').trim();
  const ticketType = String(row.ticket_type || 'Standard').trim();
  return {
    id: row.id,
    name,
    description: String(row.description || '').trim(),
    price,
    priceKey,
    priceNum,
    soldOut,
    quantityAvailable: qty,
    registrationsCount: sold,
    label: name.slice(0, 48) || 'Ticket',
    stripePaymentLink: String(row.stripe_payment_link || '').trim(),
    ticketType,
    categoryExclusivity: ticketIsApplication(row, name),
    isGuestVisit: ticketIsGuestVisit(row, name),
    isAlumni: ticketIsAlumni(row, name),
    isMembersOnly: isMembersOnlyTicket(row),
    visibility: String(row.visibility || 'public').toLowerCase(),
    saleStartsAt: row.sale_starts_at || null,
    saleEnd: row.sale_ends_at || null,
    seriesScope: String(row.series_scope || 'date').trim(),
    isSeriesPass: String(row.series_scope || '').trim() === 'series_pass',
  };
}

async function fetchRegistrationCountsByTicket(sb, ticketRows) {
  const ids = (ticketRows || []).map((t) => t.id).filter(Boolean);
  if (!ids.length) return new Map();

  const counts = new Map();
  for (let i = 0; i < ids.length; i += IN_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + IN_CHUNK_SIZE);
    let data;
    let error;
    ({ data, error } = await sb
      .from('registrations')
      .select('ticket_id, quantity')
      .in('ticket_id', chunk)
      .eq('application_status', 'Approved')
      .neq('payment_status', 'Refunded')
      .is('cancelled_at', null));
    if (error && /quantity/i.test(String(error.message || ''))) {
      ({ data, error } = await sb
        .from('registrations')
        .select('ticket_id')
        .in('ticket_id', chunk)
        .eq('application_status', 'Approved')
        .neq('payment_status', 'Refunded')
        .is('cancelled_at', null));
    }
    // Legacy DBs without cancelled_at: fall back without that filter.
    if (error && /cancelled_at/i.test(String(error.message || ''))) {
      ({ data, error } = await sb
        .from('registrations')
        .select('ticket_id, quantity')
        .in('ticket_id', chunk)
        .eq('application_status', 'Approved')
        .neq('payment_status', 'Refunded'));
      if (error && /quantity/i.test(String(error.message || ''))) {
        ({ data, error } = await sb
          .from('registrations')
          .select('ticket_id')
          .in('ticket_id', chunk)
          .eq('application_status', 'Approved')
          .neq('payment_status', 'Refunded'));
      }
    }
    if (error) throw new Error(error.message);
    (data || []).forEach((row) => {
      if (!row.ticket_id) return;
      const sold = Math.max(1, Number(row.quantity) || 1);
      counts.set(row.ticket_id, (counts.get(row.ticket_id) || 0) + sold);
    });
  }
  return counts;
}

function fallbackTicketTier(event) {
  return {
    id: event.id + '-standard',
    name: 'Standard ticket',
    description: event.priceKey === 'free' ? 'Free admission' : 'Ticket includes full event access',
    price: event.price,
    priceKey: event.priceKey,
    priceNum: event.priceNum,
    soldOut: Boolean(event.isSoldOut),
    quantityAvailable: event.spotsLeft,
    label: 'Standard',
  };
}

function rowToEvent(row, organiser, ticketRows, organiserRanking) {
  const title = String(row.title || '').trim();
  let descText = plainEventDescription(row.description);
  if (!descText && Array.isArray(row.highlights)) {
    descText = row.highlights.join('\n');
  }
  const typeRaw = normalizeEventType(row.event_type);
  const typeCategory = parseTypeCategory(typeRaw);
  const type = slugifyType(typeRaw);
  const format = inferMeetingType(row);
  const eventTypeLabel = resolvedEventType(row, typeRaw);
  const loc = publicLocationFields(row, format);
  const location = loc.location;
  const city = loc.city;
  const locationShort = loc.locationShort;
  const postcode = loc.postcode;
  const venue = loc.venue;
  const industry = Array.isArray(row.industries) ? row.industries[0] || '' : '';
  const nextDateRaw = row.next_date || row.starts_at;
  const parsedDate = formatDateParts(nextDateRaw);
  const time = formatTimeRange(row.starts_at, row.ends_at) || parsedDate.time || '';

  const { parseExternalPriceLabelToDisplay, publicListingUsesExternalBooking } = require('./connected-booking');
  if (publicListingUsesExternalBooking(row)) {
    const externalUrl = String(row.external_booking_url || '').trim();
    const priceParts = parseExternalPriceLabelToDisplay(row.external_price_label);
    const eventHasEnded = isEventPast(row);
    const ticketSalesEnabledOut = Boolean(externalUrl) && !eventHasEnded;
    const orgName = organiser ? String(organiser.name || '').trim() : '';
    const orgRating =
      organiser && organiser.average_rating != null ? Number(organiser.average_rating) || 0 : 0;
    const orgReviews = organiser ? Number(organiser.review_count) || 0 : 0;
    const eventRating = Number(row.average_rating) || 0;
    const eventReviews = Number(row.review_count) || 0;
    const preferOrganiserReviews = orgReviews > 0 && orgRating > 0;
    const highlights = Array.isArray(row.highlights)
      ? row.highlights.map((h) => String(h || '').trim()).filter(Boolean)
      : [];
    return {
      id: row.id,
      slug: publicEventSlug({ slug: row.slug, title }),
      title,
      description: descText,
      highlights,
      foodIncluded: Boolean(row.food_included),
      collectDietary: Boolean(row.collect_dietary),
      collectAccessibility: Boolean(row.collect_accessibility),
      date: parsedDate.dateOnly || parsedDate.display,
      dateRaw: parsedDate.iso,
      dateTs: parsedDate.ts,
      dateFieldRaw: nextDateRaw ? String(nextDateRaw) : '',
      endDateRaw: row.ends_at ? String(row.ends_at) : '',
      time,
      location,
      city,
      locationShort,
      postcode,
      outcode: loc.outcode,
      nextDate: nextDateRaw ? String(nextDateRaw) : '',
      nextDateTs: parsedDate.ts,
      eventType: eventTypeLabel,
      eventTypeCategory: eventTypeTabCategory(eventTypeLabel),
      address: loc.address,
      venue,
      venueName: venue,
      venueTbc: loc.venueTbc,
      venueAddress: loc.venueTbc ? 'Venue TBC' : [loc.address, city, postcode].filter(Boolean).join(', '),
      organiserId: row.organiser_id || (organiser && organiser.id) || '',
      organiserSlug: organiser ? publicOrganiserSlug(organiser) || '' : '',
      organiserLogo: organiser ? String(organiser.photo_url || '') : '',
      organiserProfile: organiser ? String(organiser.description || '') : '',
      industry: String(industry),
      industries: Array.isArray(row.industries) ? row.industries.filter(Boolean) : [],
      audienceScope: row.audience_scope || null,
      format,
      type,
      typeRaw: String(typeRaw),
      typeSlug: type,
      typeCategory,
      lat: loc.venueTbc ? null : row.latitude != null ? Number(row.latitude) : null,
      lng: loc.venueTbc ? null : row.longitude != null ? Number(row.longitude) : null,
      featured: isEventCurrentlyFeatured(row),
      featuredUntil: row.featured_until || null,
      price: priceParts.display,
      priceKey: priceParts.priceKey,
      priceNum: priceParts.priceNum,
      priceVaries: false,
      photo: eventImageUrl(row),
      photoPosition: normalizeEventImagePosition(row.image_position),
      organiser: orgName,
      organiserRating: orgRating,
      organiserReviews: orgReviews,
      rating: preferOrganiserReviews ? orgRating : eventRating,
      reviews: preferOrganiserReviews ? orgReviews : eventReviews,
      createdAt: row.created_at || null,
      isApprovalRequired: false,
      isSoldOut: false,
      isSalesClosed: eventHasEnded || !externalUrl,
      isEventPast: eventHasEnded,
      isTicketSalesPending: false,
      isTicketSalesScheduled: false,
      ticketSalesEnabled: ticketSalesEnabledOut,
      ticketSalesOpensAt: null,
      ticketSalesOpensLabel: '',
      ticketSalesOpensShort: '',
      hasTicketTiers: false,
      salesClosedReason: eventHasEnded ? 'ended' : !externalUrl ? 'no_tickets' : '',
      spotsLeft: null,
      capacity: null,
      maxAttendees: null,
      urgency: '',
      dateLine: buildDateLine(locationShort, parsedDate, time),
      meetingType: format || typeRaw,
      hasFreeTickets: priceParts.priceKey === 'free',
      hasPaidTickets: priceParts.priceKey !== 'free',
      search: [title, descText, location, city, postcode, orgName, typeRaw, format, row.event_type]
        .filter(Boolean)
        .join(' ')
        .toLowerCase(),
      listingStatusRaw: row.approval_status || 'Pending Review',
      organiserListingStatusRaw: organiser ? organiser.listing_status || '' : '',
      organiserRanking: organiserRanking || null,
      organiserRankingLabel: organiserRanking?.cardLabel || '',
      locationSlug: slugLocation(location),
      industrySlug: slugIndustry(industry),
      formatSlug: slugFormat(format),
      tickets: [],
      hasMembersOnlyTiers: false,
      isMembersOnlyEvent: false,
      attendanceMode: 'tickets',
      complimentaryVisitsAllowed: 0,
      complimentaryVisitsScope: 'per_group',
      guestVisitTier: null,
      alumniFastPassEnabled: false,
      alumniTier: null,
      guestPassesDisabled: true,
      refundPolicy: null,
      refundPolicyDetails: null,
      refundCutoffDays: null,
      vatTreatment: null,
      stripePaymentLink: '',
      recurrencePattern: row.recurrence_pattern || null,
      recurrenceEndDate: row.recurrence_end_date || null,
      seriesGroupId: row.series_group_id || null,
      checkoutMode:
        String(row.checkout_mode || '').trim() === 'external_link'
          ? 'external_link'
          : 'external_connected',
      externalBookingUrl: externalUrl,
      externalPriceLabel: String(row.external_price_label || '').trim(),
      externalBookingNote: String(row.external_booking_note || '').trim(),
      externalBookingDisclaimer:
        'Tickets are sold on the organiser\u2019s website. The Networker UK does not process payment for this event.',
    };
  }

  const eventTickets = (ticketRows || []).filter((t) => t.event_id === row.id);
  const tiers = eventTickets.map((t) =>
    ticketRowToTier(t, t._registrationCount != null ? t._registrationCount : 0)
  );
  // Guest visits count as public access (not a closed members-only listing).
  // Listing price still prefers general-admission sale tiers so Free guest +
  // paid Standard does not collapse the card to "Free".
  const publicAccessTiers = tiers.filter((t) => !t.isAlumni && !t.isMembersOnly);
  const publicSaleTiers = publicAccessTiers.filter((t) => !t.isGuestVisit);
  const membersOnlyTierCount = tiers.filter((t) => t.isMembersOnly).length;
  const pricedTiers = publicSaleTiers.length
    ? publicSaleTiers.slice()
    : publicAccessTiers.length
      ? publicAccessTiers.slice()
      : [];
  const attendanceMode = normalizeAttendanceMode(row.attendance_mode);
  const isMembersOnlyEvent =
    membersOnlyTierCount > 0 &&
    publicAccessTiers.length === 0 &&
    attendanceMode !== 'category_exclusivity';
  pricedTiers.sort((a, b) => {
    if (a.soldOut !== b.soldOut) return a.soldOut ? 1 : -1;
    return a.priceNum - b.priceNum;
  });

  const publicPrice = publicPriceFromTiers(pricedTiers, { isMembersOnlyEvent });
  const priceNum = publicPrice.priceNum;
  const price = publicPrice.display;
  const priceKey = publicPrice.priceKey;
  const hasFreeTickets = pricedTiers.some((t) => t.priceNum === 0);
  const hasPaidTickets = pricedTiers.some((t) => t.priceNum > 0);
  const priceVaries = publicPaidPricesVary(pricedTiers);

  const hasTicketTiers = eventTickets.length > 0;
  const eventCapRaw = row.max_attendees != null ? Number(row.max_attendees) : null;
  const eventCap =
    Number.isFinite(eventCapRaw) && eventCapRaw > 0 ? Math.floor(eventCapRaw) : null;
  const occupiedFromTiers = tiers.reduce(
    (sum, t) => sum + Math.max(0, Number(t.registrationsCount) || 0),
    0
  );
  const occupied =
    row._eventOccupiedSeats != null && Number.isFinite(Number(row._eventOccupiedSeats))
      ? Math.max(0, Math.floor(Number(row._eventOccupiedSeats)))
      : occupiedFromTiers;
  const spotsLeft = eventCap != null ? Math.max(0, eventCap - occupied) : null;
  const eventFull = spotsLeft != null && spotsLeft <= 0;
  if (eventFull) {
    tiers.forEach((t) => {
      t.soldOut = true;
    });
    pricedTiers.forEach((t) => {
      t.soldOut = true;
    });
  }
  const isSoldOut =
    eventFull ||
    (hasTicketTiers && pricedTiers.length > 0 && pricedTiers.every((t) => t.soldOut));
  const ticketsOnSale = eventHasTicketsOnSale(eventTickets, undefined, row.starts_at);
  const ticketSalesOpensAtDate = earliestTicketSaleStart(eventTickets);
  const ticketSalesOpensAt = ticketSalesOpensAtDate ? ticketSalesOpensAtDate.toISOString() : null;
  const ticketSalesOpensLabel = ticketSalesOpensAt
    ? formatTicketSalesOpensLabel(ticketSalesOpensAtDate)
    : '';
  const ticketSalesOpensShort = ticketSalesOpensAt
    ? formatTicketSalesOpensShort(ticketSalesOpensAtDate)
    : '';
  const ticketSalesEnabled = resolveTicketSalesEnabled(row, eventTickets);
  let isTicketSalesScheduled =
    isEventPublishedForSale(row) && hasTicketTiers && !ticketsOnSale && Boolean(ticketSalesOpensAt);
  let isTicketSalesPending =
    isEventPublishedForSale(row) &&
    !isTicketSalesScheduled &&
    !ticketSalesEnabled &&
    (!hasTicketTiers || ticketsOnSale);
  let ticketSalesOpensAtOut = ticketSalesOpensAt;
  let ticketSalesOpensLabelOut = ticketSalesOpensLabel;
  let ticketSalesOpensShortOut = ticketSalesOpensShort;
  let ticketSalesEnabledOut = ticketSalesEnabled;
  let salesClosedReason = '';
  const eventHasEnded = isEventPast(row);
  const { arePublicTicketSalesOpen, PUBLIC_TRANSACTIONS_OPENS_AT } = require('./soft-launch');
  const platformTicketsOpen = arePublicTicketSalesOpen();
  // Soft launch: browse only until 9am 1 September — hide buy and pause interest nudges.
  if (
    !platformTicketsOpen &&
    isEventPublishedForSale(row) &&
    !eventHasEnded
  ) {
    const platformOpens = new Date(PUBLIC_TRANSACTIONS_OPENS_AT);
    const effectiveOpens =
      ticketSalesOpensAtDate && ticketSalesOpensAtDate > platformOpens
        ? ticketSalesOpensAtDate
        : platformOpens;
    ticketSalesEnabledOut = false;
    isTicketSalesScheduled = true;
    isTicketSalesPending = false;
    ticketSalesOpensAtOut = effectiveOpens.toISOString();
    ticketSalesOpensLabelOut = formatTicketSalesOpensLabel(effectiveOpens);
    ticketSalesOpensShortOut = formatTicketSalesOpensShort(effectiveOpens);
    salesClosedReason = 'platform_soft_launch';
  }
  const connectRequired = connectRequiredForPaidCheckout() && hasPaidTickets;
  const connectReady =
    !connectRequired ||
    Boolean(
      organiser &&
        organiser.stripe_account_id &&
        organiser.stripe_charges_enabled &&
        organiser.stripe_connect_details_submitted
    );
  const isSalesClosed =
    eventHasEnded ||
    isSoldOut ||
    !ticketSalesEnabledOut ||
    !ticketsOnSale ||
    (connectRequired && !connectReady) ||
    !platformTicketsOpen;
  if (!salesClosedReason) {
    if (eventHasEnded) salesClosedReason = 'ended';
    else if (isTicketSalesScheduled) salesClosedReason = 'scheduled';
    else if (!hasTicketTiers) salesClosedReason = 'no_tickets';
    else if (!ticketSalesEnabledOut) salesClosedReason = 'organiser_pending';
    else if (connectRequired && !connectReady) salesClosedReason = 'stripe_connect';
    else if (!ticketsOnSale) salesClosedReason = 'no_tickets';
    else if (isSoldOut) salesClosedReason = 'sold_out';
  }

  const orgName = organiser ? String(organiser.name || '').trim() : '';
  const orgRating =
    organiser && organiser.average_rating != null ? Number(organiser.average_rating) || 0 : 0;
  const orgReviews = organiser ? Number(organiser.review_count) || 0 : 0;
  const eventRating = Number(row.average_rating) || 0;
  const eventReviews = Number(row.review_count) || 0;
  const preferOrganiserReviews = orgReviews > 0 && orgRating > 0;

  const highlights = Array.isArray(row.highlights)
    ? row.highlights.map((h) => String(h || '').trim()).filter(Boolean)
    : [];

  const ev = {
    id: row.id,
    slug: publicEventSlug({ slug: row.slug, title }),
    title,
    description: descText,
    highlights,
    foodIncluded: Boolean(row.food_included),
    collectDietary: Boolean(row.collect_dietary),
    collectAccessibility: Boolean(row.collect_accessibility),
    date: parsedDate.dateOnly || parsedDate.display,
    dateRaw: parsedDate.iso,
    dateTs: parsedDate.ts,
    dateFieldRaw: nextDateRaw ? String(nextDateRaw) : '',
    endDateRaw: row.ends_at ? String(row.ends_at) : '',
    time,
    location,
    city,
    locationShort,
    postcode,
    outcode: loc.outcode,
    nextDate: nextDateRaw ? String(nextDateRaw) : '',
    nextDateTs: parsedDate.ts,
    eventType: eventTypeLabel,
    eventTypeCategory: eventTypeTabCategory(eventTypeLabel),
    address: loc.address,
    venue,
    venueName: venue,
    venueTbc: loc.venueTbc,
    venueAddress: loc.venueTbc ? 'Venue TBC' : [loc.address, city, postcode].filter(Boolean).join(', '),
    organiserId: row.organiser_id || (organiser && organiser.id) || '',
    organiserSlug: organiser ? publicOrganiserSlug(organiser) || '' : '',
    organiserLogo: organiser ? String(organiser.photo_url || '') : '',
    organiserProfile: organiser ? String(organiser.description || '') : '',
    industry: String(industry),
    industries: Array.isArray(row.industries) ? row.industries.filter(Boolean) : [],
    audienceScope: row.audience_scope || null,
    format,
    type,
    typeRaw: String(typeRaw),
    typeSlug: type,
    typeCategory,
    lat: loc.venueTbc ? null : row.latitude != null ? Number(row.latitude) : null,
    lng: loc.venueTbc ? null : row.longitude != null ? Number(row.longitude) : null,
    featured: isEventCurrentlyFeatured(row),
    featuredUntil: row.featured_until || null,
    price,
    priceKey,
    priceNum,
    priceVaries,
    photo: eventImageUrl(row),
    photoPosition: normalizeEventImagePosition(row.image_position),
    organiser: orgName,
    // Reviews live on the organiser profile; prefer those for public trust signals.
    organiserRating: orgRating,
    organiserReviews: orgReviews,
    rating: preferOrganiserReviews ? orgRating : eventRating,
    reviews: preferOrganiserReviews ? orgReviews : eventReviews,
    createdAt: row.created_at || null,
    isApprovalRequired:
      normalizeAttendanceMode(row.attendance_mode) === 'category_exclusivity' ||
      row.auto_approve === false ||
      tiers.some((t) => t.categoryExclusivity || /application/i.test(t.ticketType || '')),
    isSoldOut,
    isSalesClosed,
    isEventPast: eventHasEnded,
    isTicketSalesPending,
    isTicketSalesScheduled,
    ticketSalesEnabled: ticketSalesEnabledOut,
    ticketSalesOpensAt: ticketSalesOpensAtOut,
    ticketSalesOpensLabel: ticketSalesOpensLabelOut,
    ticketSalesOpensShort: ticketSalesOpensShortOut,
    hasTicketTiers,
    salesClosedReason,
    spotsLeft,
    capacity: eventCap,
    maxAttendees: eventCap,
    urgency: '',
    dateLine: buildDateLine(locationShort, parsedDate, time),
    meetingType: format || typeRaw,
    hasFreeTickets,
    hasPaidTickets,
    search: [title, descText, location, city, postcode, orgName, typeRaw, format, row.event_type]
      .filter(Boolean)
      .join(' ')
      .toLowerCase(),
    listingStatusRaw: row.approval_status || 'Pending Review',
    organiserListingStatusRaw: organiser ? organiser.listing_status || '' : '',
    organiserRanking: organiserRanking || null,
    organiserRankingLabel: organiserRanking?.cardLabel || '',
    locationSlug: slugLocation(location),
    industrySlug: slugIndustry(industry),
    formatSlug: slugFormat(format),
    tickets: pricedTiers.length ? pricedTiers : [],
    hasMembersOnlyTiers: membersOnlyTierCount > 0,
    isMembersOnlyEvent,
    attendanceMode,
    complimentaryVisitsAllowed: organiser
      ? Math.min(3, Math.max(0, Number(organiser.complimentary_visits_allowed) || 0))
      : 0,
    complimentaryVisitsScope: organiser
      ? String(organiser.complimentary_visits_scope || '').trim() === 'across_groups'
        ? 'across_groups'
        : 'per_group'
      : 'per_group',
    guestVisitTier: tiers.find((t) => t.isGuestVisit) || null,
    alumniFastPassEnabled: Boolean(row.alumni_fast_pass_enabled),
    alumniTier: tiers.find((t) => t.isAlumni) || null,
    guestPassesDisabled: Boolean(row.guest_passes_disabled),
    refundPolicy: row.refund_policy || null,
    refundPolicyDetails: row.refund_policy_details || null,
    refundCutoffDays: row.refund_cutoff_days != null ? Number(row.refund_cutoff_days) : null,
    vatTreatment: row.vat_treatment || null,
    stripePaymentLink: String(row.stripe_payment_link || '').trim(),
    recurrencePattern: row.recurrence_pattern || null,
    recurrenceEndDate: row.recurrence_end_date || null,
    seriesGroupId: row.series_group_id || null,
    checkoutMode: String(row.checkout_mode || 'hub').trim(),
    externalBookingUrl: String(row.external_booking_url || '').trim(),
    externalPriceLabel: String(row.external_price_label || '').trim(),
    externalBookingNote: String(row.external_booking_note || '').trim(),
  };

  if (!ev.tickets.length && hasTicketTiers && !membersOnlyTierCount) {
    ev.tickets = [fallbackTicketTier(ev)];
  }
  return ev;
}

function isPublicEvent(row, organiser) {
  if (!row.starts_at && !row.next_date) return false;
  if (String(row.approval_status || '').trim() !== 'Approved') return false;
  const status = String(row.status || 'published').toLowerCase();
  if (status !== 'published') return false;
  if (organiser && organiser.listing_status === 'draft') return false;
  if (organiser && organiser.listing_status === 'unpublished') return false;
  return true;
}

function isApprovedPublicEventPayload(ev) {
  return String(ev?.listingStatusRaw || '').trim() === 'Approved';
}

function ticketPriceNum(ticket) {
  const n = Number(String(ticket?.price ?? '').replace(/[£,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function tiersHavePaidPrice(tickets) {
  return (tickets || []).some((t) => ticketPriceNum(t) > 0);
}

/** Auto-approve when the organiser has completed everything needed for public browse. */
function eventRowReadyForAutoApproval(row, organiser, tickets, refundPayload) {
  if (!row) return false;
  if (!String(row.title || '').trim()) return false;
  if (!row.starts_at) return false;
  if (!row.organiser_id) return false;
  if (!String(row.event_type || '').trim()) return false;
  if (!String(row.meeting_type || '').trim()) return false;

  if (
    String(row.checkout_mode || 'hub') === 'external_connected' ||
    String(row.checkout_mode || 'hub') === 'external_link'
  ) {
    if (!String(row.external_booking_url || '').trim()) return false;
    if (!String(row.external_price_label || '').trim()) return false;
    if (organiser) {
      const listingStatus = String(organiser.listing_status || '').toLowerCase();
      if (listingStatus === 'unpublished') return false;
    }
    return true;
  }

  const ticketList = Array.isArray(tickets) ? tickets : [];
  if (!ticketList.length) return false;

  const hasPaidTickets = tiersHavePaidPrice(ticketList);
  if (hasPaidTickets) {
    const refundPolicy = String(refundPayload?.refundPolicy || row.refund_policy || '').trim();
    if (!refundPolicy) return false;
    const refundAgreed = Boolean(
      refundPayload?.refundTermsAgreed ?? row.refund_terms_agreed ?? row.refund_terms_agreed_at
    );
    if (!refundAgreed) return false;

    const vatTreatment = String(refundPayload?.vatTreatment || row.vat_treatment || '').trim();
    if (!vatTreatment) return false;
  }

  if (organiser) {
    const listingStatus = String(organiser.listing_status || '').toLowerCase();
    // Draft/null profiles are auto-published when the event goes live.
    if (listingStatus === 'unpublished') return false;
  }

  return true;
}

/** End instant used for browse/related listings (prefer ends_at over starts_at). */
function browseEventEndRaw(source) {
  if (!source) return null;
  return (
    source.ends_at ||
    source.starts_at ||
    source.next_date ||
    source.endDateRaw ||
    source.dateRaw ||
    source.nextDate ||
    source.dateFieldRaw ||
    null
  );
}

function isUpcomingBrowseEventRow(row) {
  return !isEventStarted(row);
}

function isUpcomingBrowseEvent(ev) {
  return !isEventStarted(ev);
}

function bestSeriesPhotoFromRows(rows) {
  for (const row of rows || []) {
    const url = eventImageUrl(row);
    if (url) return url;
  }
  return '';
}

function enrichEventPhotoFromSeries(event, siblingRows) {
  if (!event || event.photo) return event;
  const inherited = bestSeriesPhotoFromRows(siblingRows);
  if (inherited) event.photo = inherited;
  return event;
}

function seriesDatePayload(ev) {
  return {
    id: ev.id,
    slug: ev.slug,
    dateRaw: ev.dateRaw,
    endDateRaw: ev.endDateRaw,
    date: ev.date,
    time: ev.time,
    dateTs: ev.dateTs,
    isSoldOut: ev.isSoldOut,
    isSalesClosed: ev.isSalesClosed,
    price: ev.price,
    priceKey: ev.priceKey,
    priceNum: ev.priceNum,
    tickets: ev.tickets,
    venue: ev.venue,
    venueName: ev.venueName,
    venueTbc: ev.venueTbc === true,
    venueAddress: ev.venueAddress,
    address: ev.address,
    city: ev.city,
    postcode: ev.postcode,
    location: ev.location,
    locationShort: ev.locationShort,
    outcode: ev.outcode,
    lat: ev.lat,
    lng: ev.lng,
    // Per-date Link Out / Connected booking targets (FSB etc. use a unique URL each date).
    checkoutMode: ev.checkoutMode || null,
    externalBookingUrl: ev.externalBookingUrl || '',
    externalPriceLabel: ev.externalPriceLabel || '',
    externalBookingNote: ev.externalBookingNote || '',
  };
}

async function fetchEventSeriesDates(sb, row, organiser) {
  const siblings = (await fetchSeriesSiblingRows(sb, row)).filter((r) =>
    isPublicEvent(r, organiser)
  );
  const hasRecurrenceMeta = Boolean(row.series_group_id || row.recurrence_pattern);
  if (siblings.length <= 1 || (!hasRecurrenceMeta && siblings.length < 2)) {
    return { seriesDates: [], siblingRows: siblings };
  }

  siblings.sort((a, b) => new Date(a.starts_at || 0) - new Date(b.starts_at || 0));

  const eventIds = siblings.map((s) => s.id);
  const ticketsRaw = await fetchRowsInChunks(sb, 'tickets', 'event_id', eventIds);
  const regCounts = await fetchRegistrationCountsByTicket(sb, ticketsRaw);
  const ticketsByEvent = new Map();
  (ticketsRaw || []).forEach((t) => {
    const count = regCounts.get(t.id) || 0;
    const enriched = { ...t, _registrationCount: count };
    if (!ticketsByEvent.has(t.event_id)) ticketsByEvent.set(t.event_id, []);
    ticketsByEvent.get(t.event_id).push(enriched);
  });

  return {
    seriesDates: siblings.map((r) =>
      seriesDatePayload(rowToEvent(r, organiser, ticketsByEvent.get(r.id) || []))
    ),
    siblingRows: siblings,
  };
}

async function fetchSeriesSiblingRows(sb, row) {
  if (!row) return [];

  if (row.series_group_id) {
    const { data, error } = await sb
      .from('events')
      .select('*')
      .eq('series_group_id', row.series_group_id)
      .eq('approval_status', 'Approved')
      .eq('status', 'published')
      .order('starts_at', { ascending: true });
    if (error) throw new Error(error.message);
    return (data || []).map((r) => ({ ...r, next_date: r.starts_at }));
  }

  const titleKey = String(row.title || '')
    .trim()
    .toLowerCase();
  const organiserId = row.organiser_id || '';
  if (!titleKey || !organiserId) return [];

  const pattern = String(row.recurrence_pattern || '').trim().toLowerCase();
  const endDate = String(row.recurrence_end_date || '')
    .trim()
    .slice(0, 10);

  const { data, error } = await sb
    .from('events')
    .select('*')
    .eq('organiser_id', organiserId)
    .eq('approval_status', 'Approved')
    .eq('status', 'published')
    .order('starts_at', { ascending: true });
  if (error) throw new Error(error.message);

  return (data || [])
    .filter((r) => {
      if (
        String(r.title || '')
          .trim()
          .toLowerCase() !== titleKey
      ) {
        return false;
      }
      if (pattern && endDate) {
        return (
          String(r.recurrence_pattern || '').trim().toLowerCase() === pattern &&
          String(r.recurrence_end_date || '')
            .trim()
            .slice(0, 10) === endDate
        );
      }
      return true;
    })
    .map((r) => ({ ...r, next_date: r.starts_at }));
}

async function fetchRelatedPublishedRows(sb, organiserId, excludeIds, limit) {
  const exclude = new Set((excludeIds || []).filter(Boolean));
  if (!organiserId) return [];

  // Over-fetch: series siblings and same-title duplicates are excluded after the query,
  // so a tight limit (e.g. 6) often leaves the related rail empty for recurring groups.
  const fetchLimit = Math.min(Math.max(limit + exclude.size + 16, 32), 80);
  const { data, error } = await applyUpcomingBrowseFilter(
    sb
      .from('events')
      .select('*')
      .eq('organiser_id', organiserId)
      .eq('approval_status', 'Approved')
      .eq('status', 'published')
  )
    .order('starts_at', { ascending: true })
    .limit(fetchLimit);
  if (error) throw new Error(error.message);

  return (data || [])
    .map((r) => ({ ...r, next_date: r.starts_at }))
    .filter((r) => !exclude.has(r.id) && isUpcomingBrowseEventRow(r))
    .slice(0, Math.min(Math.max(limit, 1), 80));
}

function filterRelatedRowsForDetail(row, relatedRows, seriesIds, limit) {
  const excludeSeries = seriesIds instanceof Set ? seriesIds : new Set(seriesIds || []);
  const currentTitle = String(row?.title || '')
    .trim()
    .toLowerCase();
  const out = [];
  const seenTitles = new Set();

  for (const candidate of relatedRows || []) {
    if (!candidate || excludeSeries.has(candidate.id)) continue;
    const title = String(candidate.title || '')
      .trim()
      .toLowerCase();
    // Same title = same listing family (other dates belong in the series picker).
    if (currentTitle && title === currentTitle) continue;
    if (title && seenTitles.has(title)) continue;
    if (title) seenTitles.add(title);
    out.push(candidate);
    if (out.length >= limit) break;
  }
  return out;
}

async function eventsFromPublishedRows(sb, rows, knownOrganiser, options = {}) {
  const list = rows || [];
  const browseList = Boolean(options.browseList);
  const eventIds = list.map((e) => e.id);
  const orgIds = [...new Set(list.map((e) => e.organiser_id).filter(Boolean))];
  const ticketSelect = browseList ? BROWSE_TICKET_COLUMNS : '*';
  const organiserSelect = browseList ? BROWSE_ORGANISER_COLUMNS : '*';

  const ticketsPromise = eventIds.length
    ? fetchRowsInChunks(sb, 'tickets', 'event_id', eventIds, ticketSelect)
    : Promise.resolve([]);

  let organisersPromise = Promise.resolve([]);
  if (
    knownOrganiser &&
    orgIds.length === 1 &&
    String(knownOrganiser.id) === String(orgIds[0])
  ) {
    organisersPromise = Promise.resolve([knownOrganiser]);
  } else if (orgIds.length) {
    organisersPromise = fetchRowsInChunks(sb, 'organisers', 'id', orgIds, organiserSelect);
  }

  const rankingsPromise = (async () => {
    if (!orgIds.length || options.skipRankings) return {};
    try {
      const { loadCurrentRankingsByOrganiserId } = require('./organiser-ranking-snapshot');
      return await loadCurrentRankingsByOrganiserId(orgIds);
    } catch {
      return {};
    }
  })();

  let [tickets, organisers, rankingsByOrg] = await Promise.all([
    ticketsPromise,
    organisersPromise,
    rankingsPromise,
  ]);

  if (!browseList && tickets.length) {
    const regCounts = await fetchRegistrationCountsByTicket(sb, tickets);
    tickets = tickets.map((t) => ({ ...t, _registrationCount: regCounts.get(t.id) || 0 }));
  }

  const orgById = new Map(organisers.map((o) => [o.id, o]));
  const ticketsByEvent = new Map();
  tickets.forEach((ticket) => {
    if (!ticketsByEvent.has(ticket.event_id)) ticketsByEvent.set(ticket.event_id, []);
    ticketsByEvent.get(ticket.event_id).push(ticket);
  });

  return list
    .map((row) => {
      const org = row.organiser_id ? orgById.get(row.organiser_id) : null;
      if (!isPublicEvent(row, org)) return null;
      const eventTickets = ticketsByEvent.get(row.id) || [];
      const ranking = row.organiser_id ? rankingsByOrg[row.organiser_id] || null : null;
      const ev = rowToEvent(row, org, eventTickets, ranking);
      // Browse includes listing-only events before ticket types exist (migration 196).
      if (!browseList && !ev.hasTicketTiers) return null;
      return browseList ? stripBrowseListPayload(ev) : ev;
    })
    .filter(Boolean);
}

function isMissingPublishedEventsView(error) {
  const msg = String(error?.message || error || '').toLowerCase();
  return (
    msg.includes('published_events') &&
    (msg.includes('does not exist') ||
      msg.includes('relation') ||
      msg.includes('schema cache') ||
      msg.includes('could not find'))
  );
}

function isStalePublishedEventsView(error) {
  const msg = String(error?.message || error || '').toLowerCase();
  return msg.includes('published_events') && msg.includes('image_url');
}

const PUBLISHED_EVENT_PAGE_SIZE = 1000;
/** Safety ceiling so a runaway loop cannot pull the entire historical catalogue. */
const PUBLISHED_EVENT_HARD_CAP = 25000;

/**
 * Page through PostgREST results — default max-rows is 1000, so unbounded
 * `.select()` silently truncates once the catalogue grows past that.
 */
async function fetchAllPaged(sb, buildQuery, options = {}) {
  const pageSize = Math.min(
    Math.max(Number(options.pageSize) || PUBLISHED_EVENT_PAGE_SIZE, 1),
    PUBLISHED_EVENT_PAGE_SIZE
  );
  const hardCap = Math.min(
    Math.max(Number(options.hardCap) || PUBLISHED_EVENT_HARD_CAP, pageSize),
    PUBLISHED_EVENT_HARD_CAP
  );
  const rows = [];
  let from = 0;
  while (from < hardCap) {
    const to = Math.min(from + pageSize - 1, hardCap - 1);
    const { data, error } = await buildQuery(from, to);
    if (error) throw new Error(error.message);
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }
  return rows;
}

/** Query events table directly — published_events view can lag behind new columns (e.g. image_url). */
async function fetchPublishedEventsFromTable(sb, options = {}) {
  const select = options.select || '*';
  const organiserId = String(options.organiserId || '').trim() || null;
  const rows = await fetchAllPaged(
    sb,
    (from, to) => {
      let query = sb
        .from('events')
        .select(select)
        .eq('approval_status', 'Approved')
        .eq('status', 'published')
        .not('starts_at', 'is', null)
        .order('starts_at', { ascending: true, nullsFirst: false })
        .range(from, to);
      if (organiserId) query = query.eq('organiser_id', organiserId);
      if (options.upcomingOnly) query = applyUpcomingBrowseFilter(query);
      return query;
    },
    options
  );
  return rows.map((row) => ({ ...row, next_date: row.starts_at }));
}

async function fetchPublishedEventRows(sb, options = {}) {
  const select = options.select || '*';
  const organiserId = String(options.organiserId || '').trim() || null;
  // Slim / scoped queries always use the events table (paginated).
  if (select !== '*' || organiserId) {
    return fetchPublishedEventsFromTable(sb, options);
  }

  try {
    const rows = await fetchAllPaged(
      sb,
      (from, to) => {
        let query = sb
          .from('published_events')
          .select(select)
          .order('next_date', { ascending: true, nullsFirst: false })
          .range(from, to);
        if (options.upcomingOnly) query = applyUpcomingBrowseFilter(query);
        return query;
      },
      options
    );
    if (rows.length && rows[0].image_url === undefined && rows[0].photo_url !== undefined) {
      return fetchPublishedEventsFromTable(sb, options);
    }
    return rows;
  } catch (err) {
    if (!isMissingPublishedEventsView(err) && !isStalePublishedEventsView(err)) {
      throw err;
    }
    return fetchPublishedEventsFromTable(sb, options);
  }
}

async function fetchPublishedEventById(sb, recordId) {
  const tableRes = await sb.from('events').select('*').eq('id', recordId).maybeSingle();
  if (tableRes.error) throw new Error(tableRes.error.message);
  if (
    !tableRes.data ||
    tableRes.data.approval_status !== 'Approved' ||
    String(tableRes.data.status || 'published').toLowerCase() !== 'published'
  ) {
    return null;
  }
  return { ...tableRes.data, next_date: tableRes.data.starts_at };
}

function slugMatchesPublicRow(row, requestedSlug) {
  const want = String(requestedSlug || '').trim().toLowerCase();
  if (!want || !row) return false;
  const stored = row.slug ? String(row.slug).trim().toLowerCase() : '';
  if (stored && stored === want) return true;
  const computed = publicEventSlug({ slug: row.slug, title: row.title });
  return computed && String(computed).trim().toLowerCase() === want;
}

function isPublishedApprovedEventRow(row) {
  if (!row) return false;
  if (row.approval_status !== 'Approved') return false;
  if (String(row.status || 'published').toLowerCase() !== 'published') return false;
  if (!row.starts_at) return false;
  return true;
}

function asPublishedEventRow(row) {
  return { ...row, next_date: row.starts_at };
}

/** ILIKE pattern for a public slug when events.slug was never stored. */
function titleIlikePatternFromSlug(slug) {
  const parts = String(slug || '')
    .toLowerCase()
    .split('-')
    .map((part) => part.replace(/[%_,]/g, '').trim())
    .filter(Boolean);
  if (!parts.length) return '';
  return '%' + parts.join('%') + '%';
}

function pickUpcomingSlugMatch(rows, requestedSlug, at) {
  const matches = (rows || []).filter(
    (row) => slugMatchesPublicRow(row, requestedSlug) && isPublishedApprovedEventRow(row)
  );
  if (!matches.length) return null;
  const upcoming = matches
    .filter((row) => row.starts_at && !isEventStarted(row, at))
    .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  if (upcoming.length) return upcoming[0];
  return matches.slice().sort((a, b) => new Date(b.starts_at) - new Date(a.starts_at))[0];
}

/**
 * Events published without a stored slug are linked as /events/{title-slug}.
 * Match the title directly. Paging the furthest-future catalogue misses
 * near-term listings, and those cards 404.
 */
async function fetchPublishedEventByTitleSlug(sb, slug) {
  const pattern = titleIlikePatternFromSlug(slug);
  if (!pattern) return null;
  const since = new Date(Date.now() - 18 * 60 * 60 * 1000).toISOString();
  const { data, error } = await sb
    .from('events')
    .select('*')
    .eq('approval_status', 'Approved')
    .eq('status', 'published')
    .gte('starts_at', since)
    .ilike('title', pattern)
    .order('starts_at', { ascending: true })
    .limit(40);
  if (error) throw new Error(error.message);
  const picked = pickUpcomingSlugMatch(data, slug);
  if (picked) return asPublishedEventRow(picked);

  const { data: past, error: pastErr } = await sb
    .from('events')
    .select('*')
    .eq('approval_status', 'Approved')
    .eq('status', 'published')
    .not('starts_at', 'is', null)
    .lt('starts_at', since)
    .ilike('title', pattern)
    .order('starts_at', { ascending: false })
    .limit(8);
  if (pastErr) throw new Error(pastErr.message);
  const pastPick = pickUpcomingSlugMatch(past, slug);
  return pastPick ? asPublishedEventRow(pastPick) : null;
}

async function fetchPublishedEventBySlug(sb, slug) {
  const s = String(slug || '').trim();
  if (!s) return null;

  // Share/fallback links may use /events/:uuid — resolve by id before slug scan.
  const { isUuid } = require('./uuid');
  if (isUuid(s)) {
    const byId = await fetchPublishedEventById(sb, s);
    if (byId) return byId;
  }

  // Filter to public rows in the query. A bare .eq('slug') + maybeSingle used to
  // (a) error when recurring dates share a slug, or (b) match an unpublished row
  // and fall through to a full catalogue scan — both paths blew /api/seo past
  // the function timeout.
  const { data: bySlugRows, error: bySlugErr } = await sb
    .from('events')
    .select('*')
    .eq('slug', s)
    .eq('approval_status', 'Approved')
    .eq('status', 'published')
    .not('starts_at', 'is', null)
    .order('starts_at', { ascending: true, nullsFirst: false })
    .limit(1);
  if (bySlugErr) throw new Error(bySlugErr.message);
  if (bySlugRows && bySlugRows[0] && isPublishedApprovedEventRow(bySlugRows[0])) {
    return asPublishedEventRow(bySlugRows[0]);
  }

  const prefix = s.replace(/-\d+$/, '') || s;
  const { data: slugCandidates, error: slugErr } = await sb
    .from('events')
    .select('*')
    .eq('approval_status', 'Approved')
    .eq('status', 'published')
    .not('starts_at', 'is', null)
    .ilike('slug', prefix + '%')
    .limit(32);
  if (slugErr) throw new Error(slugErr.message);
  let match = (slugCandidates || []).find((row) => slugMatchesPublicRow(row, s));
  if (match) return asPublishedEventRow(match);

  return fetchPublishedEventByTitleSlug(sb, s);
}

/**
 * Resolve an event by slug/id even if unpublished/cancelled — for soft landings (no hard 404).
 */
async function fetchEventRowBySlugLoose(sb, slug) {
  const s = String(slug || '').trim();
  if (!s) return null;
  const { isUuid } = require('./uuid');
  if (isUuid(s)) {
    const { data, error } = await sb.from('events').select('*').eq('id', s).maybeSingle();
    if (error) throw new Error(error.message);
    return data || null;
  }

  // Prefer exact slug matches; avoid maybeSingle — recurring/archived rows can share a slug.
  const { data: exactRows, error: exactErr } = await sb
    .from('events')
    .select('*')
    .eq('slug', s)
    .order('starts_at', { ascending: false, nullsFirst: false })
    .limit(12);
  if (exactErr) throw new Error(exactErr.message);
  if (exactRows && exactRows.length) {
    const approved =
      exactRows.find((row) => String(row.approval_status || '').trim() === 'Approved') ||
      exactRows[0];
    return approved;
  }

  const prefix = s.replace(/-\d+$/, '') || s;
  const { data: candidates, error } = await sb
    .from('events')
    .select('*')
    .ilike('slug', prefix + '%')
    .order('starts_at', { ascending: false, nullsFirst: false })
    .limit(40);
  if (error) throw new Error(error.message);
  const slugHit = (candidates || []).find((row) => slugMatchesPublicRow(row, s));
  if (slugHit) return slugHit;

  // Title-derived public slugs when events.slug is null (same PostgREST page cap).
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data: slimRows, error: slimErr } = await sb
      .from('events')
      .select('id, slug, title')
      .order('starts_at', { ascending: false, nullsFirst: false })
      .range(from, from + pageSize - 1);
    if (slimErr) throw new Error(slimErr.message);
    if (!slimRows || !slimRows.length) return null;
    const slimHit = slimRows.find((row) => slugMatchesPublicRow(row, s));
    if (slimHit) {
      const { data, error: loadErr } = await sb.from('events').select('*').eq('id', slimHit.id).maybeSingle();
      if (loadErr) throw new Error(loadErr.message);
      return data || null;
    }
    if (slimRows.length < pageSize) return null;
  }
}

async function buildEventSoftLanding(sb, row, organiser) {
  const status = String(row.status || '').toLowerCase();
  const past = isEventPast(row);
  let error = 'event_unavailable';
  let message = 'This event is no longer available on The Networker UK.';
  if (status === 'cancelled' || status === 'canceled') {
    error = 'event_cancelled';
    message = 'This event was cancelled.';
  } else if (past) {
    error = 'event_ended';
    message = 'This event has ended.';
  }

  const relatedRows = row.organiser_id
    ? await fetchRelatedPublishedRows(sb, row.organiser_id, [row.id], 24)
    : [];
  const relatedFiltered = filterRelatedRowsForDetail(row, relatedRows, [row.id], 6);
  const related = await eventsFromPublishedRows(sb, relatedFiltered, organiser);
  const publicRelated = related.filter(
    (ev) => isApprovedPublicEventPayload(ev) && isUpcomingBrowseEvent(ev)
  );

  const city = String(row.city || '').trim();
  const orgName = organiser ? String(organiser.name || '').trim() : '';
  const orgSlug = organiser ? publicOrganiserSlug(organiser) : '';

  return {
    configured: true,
    provider: 'supabase',
    softLanding: true,
    error,
    message,
    event: null,
    eventStub: {
      id: row.id,
      title: String(row.title || 'Event').trim() || 'Event',
      city,
      status,
      isEventPast: past,
      organiser: orgName,
      organiserId: row.organiser_id || null,
      organiserSlug: orgSlug || null,
      photo: String(row.image_url || row.photo_url || '').trim() || null,
    },
    related: publicRelated,
  };
}

async function fetchTicketedEventIds(sb) {
  const ids = new Set();
  const { data, error } = await sb.from('tickets').select('event_id');
  if (error) throw new Error(error.message);
  (data || []).forEach((row) => {
    if (row.event_id) ids.add(row.event_id);
  });
  return ids;
}

async function fetchApprovedEvents(sb, options = {}) {
  const browseList = options.browseList !== false;
  const rows = await fetchPublishedEventRows(sb, {
    upcomingOnly: browseList,
    hardCap: options.hardCap,
    pageSize: options.pageSize,
    organiserId: options.organiserId,
    select: options.select,
  });
  const mapped = await eventsFromPublishedRows(sb, rows, null, { browseList });
  return mapped.filter((ev) => isApprovedPublicEventPayload(ev) && isUpcomingBrowseEvent(ev));
}

async function handle(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=120, stale-while-revalidate=300');

  const cfg = supabaseConfig();
  if (!isSupabaseConfigured()) {
    return res.status(200).json({
      configured: false,
      provider: 'supabase',
      message:
        'Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel, set DATA_PROVIDER=supabase, then Redeploy.',
      events: [],
      envCheck: {
        hasSupabaseUrl: Boolean(cfg.url),
        hasSupabaseServiceKey: Boolean(cfg.serviceKey),
      },
    });
  }

  try {
    const sb = getSupabaseAdmin();
    const recordId = req.query?.id;
    const slug = req.query?.slug;
    const organiserId = String(req.query?.organiserId || '').trim();
    const excludeId = String(req.query?.exclude || req.query?.excludeId || '').trim();

    if (organiserId && !recordId && !slug) {
      const limit = Math.min(Math.max(parseInt(String(req.query?.limit || ''), 10) || 8, 1), 12);
      let organiser = null;
      const { data: org } = await sb.from('organisers').select('*').eq('id', organiserId).maybeSingle();
      organiser = org;
      const rows = await fetchRelatedPublishedRows(
        sb,
        organiserId,
        excludeId ? [excludeId] : [],
        Math.max(limit * 3, 24)
      );
      const relatedFiltered = filterRelatedRowsForDetail(
        { id: excludeId || null, title: '' },
        rows,
        excludeId ? [excludeId] : [],
        limit
      );
      const events = await eventsFromPublishedRows(sb, relatedFiltered, organiser);
      return res.status(200).json({
        configured: true,
        provider: 'supabase',
        events: events.filter(
          (ev) => isApprovedPublicEventPayload(ev) && isUpcomingBrowseEvent(ev)
        ),
      });
    }

    if (recordId || slug) {
      let row = recordId
        ? await fetchPublishedEventById(sb, recordId)
        : await fetchPublishedEventBySlug(sb, slug);

      if (!row) {
        const loose = recordId
          ? (
              await sb.from('events').select('*').eq('id', recordId).maybeSingle()
            ).data
          : await fetchEventRowBySlugLoose(sb, slug);
        if (loose) {
          let organiser = null;
          if (loose.organiser_id) {
            const { data: org } = await sb
              .from('organisers')
              .select('*')
              .eq('id', loose.organiser_id)
              .maybeSingle();
            organiser = org;
          }
          const soft = await buildEventSoftLanding(sb, loose, organiser);
          res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
          return res.status(200).json(soft);
        }
        return res.status(404).json({
          configured: true,
          provider: 'supabase',
          error: 'not_found',
          message: 'This event is not published.',
          event: null,
        });
      }

      let organiser = null;
      if (row.organiser_id) {
        const { data: org } = await sb.from('organisers').select('*').eq('id', row.organiser_id).maybeSingle();
        organiser = org;
        if (organiser && !isPublicEvent(row, organiser)) {
          const soft = await buildEventSoftLanding(sb, row, organiser);
          res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
          return res.status(200).json(soft);
        }
      }

      const eventId = row.id;
      const organiserRankingPromise = organiser?.id
        ? (async () => {
            try {
              const { loadCurrentRankingsByOrganiserId } = require('./organiser-ranking-snapshot');
              const map = await loadCurrentRankingsByOrganiserId([organiser.id]);
              return map[organiser.id] || null;
            } catch {
              return null;
            }
          })()
        : Promise.resolve(null);
      const [{ data: ticketsRaw }, seriesResult, organiserRanking] = await Promise.all([
        sb.from('tickets').select('*').eq('event_id', eventId),
        fetchEventSeriesDates(sb, row, organiser),
        organiserRankingPromise,
      ]);
      const seriesDates = seriesResult.seriesDates || [];
      const seriesSiblingRows = seriesResult.siblingRows || [];
      const seriesIds = new Set(
        [row.id]
          .concat(seriesDates.map((d) => d.id))
          .concat(seriesSiblingRows.map((r) => r.id))
          .filter(Boolean)
      );
      const relatedRows = row.organiser_id
        ? await fetchRelatedPublishedRows(sb, row.organiser_id, [...seriesIds], 24)
        : [];
      const relatedFiltered = filterRelatedRowsForDetail(row, relatedRows, seriesIds, 6);
      const ticketsList = ticketsRaw || [];
      const regCounts = await fetchRegistrationCountsByTicket(sb, ticketsList);
      const tickets = ticketsList.map((t) => ({
        ...t,
        _registrationCount: regCounts.get(t.id) || 0,
      }));
      if (row.max_attendees != null) {
        try {
          const { countEventOccupiedSeats } = require('./event-capacity');
          row._eventOccupiedSeats = await countEventOccupiedSeats(sb, eventId);
        } catch {
          /* fall back to approved tier sums in rowToEvent */
        }
      }
      const event = enrichEventPhotoFromSeries(
        rowToEvent(row, organiser, tickets, organiserRanking),
        seriesSiblingRows
      );
      event.isSeries = seriesDates.length > 1;
      if (organiser?.id) {
        try {
          const { fetchOrganiserReviews } = require('./supabase-organisers-browse');
          event.reviewItems = await fetchOrganiserReviews(sb, organiser.id);
        } catch {
          event.reviewItems = [];
        }
        try {
          const { getMembershipPlanForOrganiser } = require('./membership-billing');
          const plan = await getMembershipPlanForOrganiser(organiser.id);
          event.organiserMembershipOffered = Boolean(plan && plan.offered);
          if (plan && plan.offered) {
            event.organiserMembershipPlan = {
              offered: true,
              monthly: plan.monthly
                ? { amountPounds: plan.monthly.amountPounds, label: plan.monthly.label }
                : null,
              annual: plan.annual
                ? { amountPounds: plan.annual.amountPounds, label: plan.annual.label }
                : null,
            };
          }
        } catch {
          event.organiserMembershipOffered = false;
        }
      } else {
        event.reviewItems = [];
        event.organiserMembershipOffered = false;
      }
      const related = await eventsFromPublishedRows(sb, relatedFiltered, organiser);
      const publicRelated = related.filter(
        (ev) => isApprovedPublicEventPayload(ev) && isUpcomingBrowseEvent(ev)
      );
      // Ticket rows are replaced when an organiser edits an event, which changes their IDs.
      // Never cache detail payloads or checkout can receive a stale ticket ID.
      res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
      return res.status(200).json({
        configured: true,
        provider: 'supabase',
        event,
        seriesDates: seriesDates.length > 1 ? seriesDates : [],
        related: publicRelated,
      });
    }

    if (String(req.query?.all || '') === '1') {
      // Full catalogue dump removed — silent PostgREST truncation + payload blow-ups at scale.
      return res.status(410).json({
        configured: true,
        provider: 'supabase',
        error: 'gone',
        message: 'Full event dump (?all=1) removed. Use paginated browse (?page=&limit=).',
        events: [],
      });
    }

    const meta = String(req.query?.meta || '').trim();
    if (meta === 'featured-slots') {
      const { getFeaturedSpotlightSlotStatus } = require('./event-featured-slots');
      const featuredSlots = await getFeaturedSpotlightSlotStatus();
      res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60');
      return res.status(200).json({
        configured: true,
        provider: 'supabase',
        ok: true,
        featuredSlots,
      });
    }

    // Lightweight catalogue-open probe used by nav/footer/auth (middleware already gated).
    // Avoids running the full browse query just to learn status === 200.
    if (String(req.query?.probe || '').trim() === '1' || meta === 'open') {
      res.setHeader('Cache-Control', 'private, max-age=30');
      return res.status(200).json({
        configured: true,
        provider: 'supabase',
        open: true,
        ok: true,
      });
    }

    const { fetchBrowseEventsPage } = require('./browse-events-query');
    const payload = await fetchBrowseEventsPage(sb, req.query || {});
    return res.status(200).json({
      configured: true,
      provider: 'supabase',
      browse: true,
      events: payload.events,
      featured: payload.featured || [],
      pagination: payload.pagination,
      geo: payload.geo || null,
      meta: payload.meta,
    });
  } catch (e) {
    return res.status(500).json({
      configured: true,
      provider: 'supabase',
      error: 'server_error',
      message: e.message,
      events: [],
    });
  }
}

module.exports = {
  handle,
  PRICE_UNKNOWN_LABEL,
  PRICE_UNKNOWN_KEY,
  publicPriceFromTiers,
  rowToEvent,
  ticketRowToTier,
  fetchRegistrationCountsByTicket,
  fetchApprovedEvents,
  fetchAllPaged,
  fetchPublishedEventRows,
  fetchPublishedEventBySlug,
  fetchEventRowBySlugLoose,
  fetchEventSeriesDates,
  eventsFromPublishedRows,
  isApprovedPublicEventPayload,
  isPublicEvent,
  isUpcomingBrowseEvent,
  eventRowReadyForAutoApproval,
  ticketPriceNum,
  tiersHavePaidPrice,
  isUpcomingBrowseEventRow,
  isEventPast,
  ukOutcode,
  slugFormat,
  eventTypeTabCategory,
};
