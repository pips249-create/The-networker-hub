/**
 * Worldwide link-out event listings for The Networker International.
 * Submissions are moderated (pending → approved) before public browse.
 */
const { getSupabaseAdmin, isSupabaseConfigured } = require('./supabase');
const { sendViaResend } = require('./send-template-email');
const { supportEmail } = require('./hub-email-urls');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UNAVAILABLE_COUNTRY_CODES = new Set(['BY', 'IR', 'KP', 'RU', 'SY']);
/** Pseudo country code for worldwide virtual / webinar listings (not an ISO region). */
const ONLINE_COUNTRY_CODE = 'OL';
const ONLINE_COUNTRY_NAME = 'Online';

const PUBLIC_SELECT =
  'id, title, starts_on, ends_on, starts_at_local, city, country_code, country_name, organiser_name, organiser_website, description, external_url, image_url, created_at';

const ADMIN_SELECT =
  'id, title, starts_on, ends_on, starts_at_local, city, country_code, country_name, organiser_name, organiser_website, description, external_url, image_url, contact_name, email, status, source, created_at, reviewed_at, reviewed_by';

function staffInbox() {
  const configured = String(process.env.EVENT_INTAKE_EMAIL || '').trim();
  if (configured) return configured.toLowerCase();
  return supportEmail();
}

function escHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function row(label, value) {
  const v = String(value || '').trim();
  if (!v) return '';
  return (
    '<tr><td style="padding:4px 12px 4px 0;color:#666;vertical-align:top;">' +
    escHtml(label) +
    '</td><td style="padding:4px 0;vertical-align:top;">' +
    escHtml(v).replace(/\n/g, '<br>') +
    '</td></tr>'
  );
}

function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

function normalizeCountryCode(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .slice(0, 2);
}

function normalizeDate(raw) {
  const value = String(raw || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) return null;
  return value;
}

/** Optional local wall-clock time HH:MM or HH:MM:SS → HH:MM:SS for Postgres time. */
function normalizeLocalTime(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;
  const match = value.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = match[3] != null ? Number(match[3]) : 0;
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  return (
    String(hours).padStart(2, '0') +
    ':' +
    String(minutes).padStart(2, '0') +
    ':' +
    String(seconds).padStart(2, '0')
  );
}

function normalizeExternalUrl(raw) {
  // Same rules as Link Out: https booking page, or email / mailto: for “email to book”.
  const { normalizeExternalBookingUrl } = require('./connected-booking-util');
  const normalized = normalizeExternalBookingUrl(raw);
  return normalized || null;
}

function greetingName(contactName) {
  const name = String(contactName || '').trim();
  return name || 'there';
}

/**
 * True only when PostgREST/Postgres reports the relation itself is missing.
 * Do NOT treat every error that happens to mention the table name (column,
 * RLS, permission, constraint, network) as "run migrations".
 */
function isMissingInternationalEventListingsTable(error) {
  const code = String((error && error.code) || '').trim();
  const msg = String((error && error.message) || error || '');
  // Bare SQLSTATE with no message (rare) — only safe when we already queried this table.
  if (!msg && (code === '42P01' || code === 'PGRST205')) return true;
  // Require the table name so errors about other relations are not mis-attributed.
  if (!/international_event_listings/i.test(msg)) return false;
  if (code === '42P01' || code === 'PGRST205') return true;
  // Column-missing messages also say "schema cache" — require table-not-found wording.
  return (
    /could not find the table/i.test(msg) ||
    /relation ["']?public\.?international_event_listings["']? does not exist/i.test(msg) ||
    /table ["']?public\.?international_event_listings["']? (does not exist|not found)/i.test(msg)
  );
}

/**
 * True when the table exists but is still on the early 324 shape (description /
 * price_label) or is missing optional columns from 325/326.
 */
function isOutdatedInternationalEventListingsSchema(error) {
  const code = String((error && error.code) || '').trim();
  const msg = String((error && error.message) || error || '');
  if (!/international_event_listings/i.test(msg)) return false;
  if (isMissingInternationalEventListingsTable(error)) return false;
  if (code === '42703' || code === 'PGRST204') {
    return /organiser_name|organiser_website|starts_at_local|image_url|description/i.test(msg);
  }
  return (
    /column international_event_listings\.(organiser_name|organiser_website|starts_at_local|image_url|description) does not exist/i.test(
      msg
    ) ||
    /could not find the '(organiser_name|organiser_website|starts_at_local|image_url|description)' column of 'international_event_listings'/i.test(
      msg
    )
  );
}

function schemaOutdatedError() {
  const err = new Error(
    'Event listings schema is outdated — run migrations 326 and 327 in Supabase (organiser columns + description).'
  );
  err.code = 'events_schema_outdated';
  return err;
}

function normalizeInput(payload) {
  payload = payload || {};
  const allowedSources = new Set([
    'international_map',
    'international_home_cta',
    'international_events_section',
    'international_country_ie',
    'international_country_us',
    'admin_staff',
  ]);
  const sourceRaw = String(payload.source || '')
    .trim()
    .toLowerCase()
    .slice(0, 64);
  const parsed = {
    title: String(payload.title || payload.eventTitle || payload.event_title || '')
      .trim()
      .slice(0, 160),
    startsOn: normalizeDate(payload.startsOn || payload.starts_on || payload.date || payload.startDate),
    endsOn: normalizeDate(payload.endsOn || payload.ends_on || payload.endDate) || null,
    startsAtLocalRaw: String(
      payload.startsAtLocal || payload.starts_at_local || payload.startTime || payload.time || ''
    ).trim(),
    startsAtLocal: normalizeLocalTime(
      payload.startsAtLocal || payload.starts_at_local || payload.startTime || payload.time
    ),
    city: String(payload.city || payload.town || '')
      .trim()
      .slice(0, 120),
    countryCode: normalizeCountryCode(payload.countryCode || payload.country_code),
    countryName: String(payload.countryName || payload.country_name || '')
      .trim()
      .slice(0, 120),
    organiserName: String(
      payload.organiserName ||
        payload.organiser_name ||
        payload.groupName ||
        payload.group_name ||
        payload.organisation ||
        ''
    )
      .trim()
      .slice(0, 160),
    organiserWebsiteRaw: String(
      payload.organiserWebsite ||
        payload.organiser_website ||
        payload.groupWebsite ||
        payload.group_website ||
        ''
    ).trim(),
    organiserWebsite: normalizeExternalUrl(
      payload.organiserWebsite ||
        payload.organiser_website ||
        payload.groupWebsite ||
        payload.group_website
    ),
    description:
      String(payload.description || payload.blurb || payload.summary || '')
        .trim()
        .slice(0, 600) || null,
    imageUrlRaw: String(payload.imageUrl || payload.image_url || payload.photoUrl || payload.photo || '').trim(),
    imageUrl: normalizeExternalUrl(
      payload.imageUrl || payload.image_url || payload.photoUrl || payload.photo
    ),
    externalUrl: normalizeExternalUrl(
      payload.externalUrl || payload.external_url || payload.url || payload.link || payload.bookingUrl
    ),
    contactName: String(payload.name || payload.contactName || payload.contact_name || '')
      .trim()
      .slice(0, 120) || null,
    email: normalizeEmail(payload.email),
    website: String(payload.website_hp || '').trim(),
    source: allowedSources.has(sourceRaw) ? sourceRaw : 'international_map',
  };
  return normalizeOnlineFields(parsed);
}

function isOnlineCountry(code, name) {
  const iso = String(code || '')
    .trim()
    .toUpperCase();
  if (iso === ONLINE_COUNTRY_CODE) return true;
  const label = String(name || '')
    .trim()
    .toLowerCase();
  return label === 'online' || label === 'virtual' || label === 'worldwide online';
}

function normalizeOnlineFields(input) {
  if (!input || !isOnlineCountry(input.countryCode, input.countryName)) return input;
  input.countryCode = ONLINE_COUNTRY_CODE;
  input.countryName = ONLINE_COUNTRY_NAME;
  if (!input.city) input.city = ONLINE_COUNTRY_NAME;
  return input;
}

function validateInput(input) {
  if (input.website) {
    return { ok: true, honeypot: true };
  }
  if (!input.title) {
    return { ok: false, error: 'missing_title', message: 'Enter the event title.' };
  }
  if (!input.startsOn) {
    return { ok: false, error: 'invalid_date', message: 'Enter a valid start date (YYYY-MM-DD).' };
  }
  if (input.endsOn && input.endsOn < input.startsOn) {
    return {
      ok: false,
      error: 'invalid_end_date',
      message: 'End date must be on or after the start date.',
    };
  }
  if (input.startsAtLocalRaw && !input.startsAtLocal) {
    return {
      ok: false,
      error: 'invalid_time',
      message: 'Enter a valid local start time (HH:MM), or leave it blank.',
    };
  }
  normalizeOnlineFields(input);
  const online = isOnlineCountry(input.countryCode, input.countryName);
  if (!input.city) {
    return {
      ok: false,
      error: 'missing_city',
      message: online ? 'Enter Online or a host city / timezone note.' : 'Enter the city.',
    };
  }
  if (!input.countryCode || input.countryCode.length !== 2 || !input.countryName) {
    return { ok: false, error: 'invalid_country', message: 'Choose a country or Online.' };
  }
  if (input.countryCode === 'GB') {
    return {
      ok: false,
      error: 'use_uk_site',
      message:
        'For UK events, list on The Networker UK instead: https://www.thenetworkeruk.com/add-your-event',
    };
  }
  if (!online && UNAVAILABLE_COUNTRY_CODES.has(input.countryCode)) {
    return {
      ok: false,
      error: 'country_unavailable',
      message: 'We cannot list events in this country.',
    };
  }
  if (!input.organiserName) {
    return {
      ok: false,
      error: 'missing_organiser',
      message: 'Enter the organiser or group name.',
    };
  }
  if (input.organiserWebsiteRaw && !input.organiserWebsite) {
    return {
      ok: false,
      error: 'invalid_organiser_website',
      message: 'Enter a valid organiser website (https://…), or leave it blank.',
    };
  }
  if (!input.externalUrl) {
    return {
      ok: false,
      error: 'invalid_url',
      message: 'Enter a booking or info link (https://…) or an email address.',
    };
  }
  if (input.imageUrlRaw && !input.imageUrl) {
    return {
      ok: false,
      error: 'invalid_image_url',
      message: 'Enter a valid photo URL (https://…), or leave it blank.',
    };
  }
  if (!input.email || input.email.length > 254 || !EMAIL_RE.test(input.email)) {
    return { ok: false, error: 'invalid_email', message: 'Enter a valid email address.' };
  }
  return { ok: true };
}

function mapPublic(row) {
  return {
    id: row.id,
    title: row.title,
    startsOn: row.starts_on,
    endsOn: row.ends_on || null,
    startsAtLocal: row.starts_at_local || null,
    city: row.city,
    countryCode: row.country_code,
    countryName: row.country_name,
    organiserName: row.organiser_name || null,
    organiserWebsite: row.organiser_website || null,
    description: row.description || null,
    externalUrl: row.external_url,
    imageUrl: row.image_url || null,
    createdAt: row.created_at,
  };
}

function mapAdmin(row) {
  return {
    ...mapPublic(row),
    contactName: row.contact_name,
    email: row.email,
    status: row.status || 'pending',
    source: row.source || 'international_map',
    reviewedAt: row.reviewed_at || null,
    reviewedBy: row.reviewed_by || null,
  };
}

function buildStaffEmailHtml(input) {
  return (
    '<div style="font-family:DM Sans,Arial,sans-serif;line-height:1.5;color:#2d2636;">' +
    '<h2 style="margin:0 0 12px;font-size:18px;">International event to review</h2>' +
    '<p style="margin:0 0 16px;"><strong>' +
    escHtml(input.title) +
    '</strong> · ' +
    escHtml(input.city) +
    ', ' +
    escHtml(input.countryName) +
    '</p>' +
    '<table style="border-collapse:collapse;width:100%;max-width:560px;">' +
    row('Starts', input.startsOn) +
    row('Local start time', input.startsAtLocal) +
    row('Ends', input.endsOn) +
    row('City', input.city) +
    row('Country', input.countryName + ' (' + input.countryCode + ')') +
    row('Organiser / group', input.organiserName) +
    row('Organiser website', input.organiserWebsite) +
    row('Description', input.description) +
    row('Photo URL', input.imageUrl) +
    row('Link out', input.externalUrl) +
    row('Contact', input.contactName) +
    row('Email', input.email) +
    '</table>' +
    '<p style="margin:16px 0 0;color:#666;font-size:13px;">Approve in Admin → International leads before it appears on the public browse list.</p>' +
    '</div>'
  );
}

function buildConfirmationEmailHtml(input) {
  return (
    '<div style="font-family:DM Sans,Arial,sans-serif;line-height:1.55;color:#2d2636;max-width:560px;">' +
    '<p style="margin:0 0 12px;">Hi ' +
    escHtml(greetingName(input.contactName)) +
    ',</p>' +
    '<p style="margin:0 0 12px;">Thanks — we received <strong>' +
    escHtml(input.title) +
    '</strong> for ' +
    escHtml(input.city) +
    ', ' +
    escHtml(input.countryName) +
    '.</p>' +
    '<p style="margin:0 0 12px;">We list international events as link-outs only (people book on your site). We&rsquo;ll review it shortly and email you if we need anything else.</p>' +
    '<p style="margin:0;">The Networker International</p>' +
    '</div>'
  );
}

async function submitInternationalEventListing(payload) {
  if (!isSupabaseConfigured()) {
    const err = new Error(
      'Event submissions are not configured yet — email hi@thenetworkeruk.com with your event details.'
    );
    err.code = 'not_configured';
    throw err;
  }

  const input = normalizeInput(payload);
  const validation = validateInput(input);
  if (!validation.ok) return validation;
  if (validation.honeypot) {
    return {
      ok: true,
      message: 'Thanks — we will review your event and publish it if it looks right.',
    };
  }

  const sb = getSupabaseAdmin();
  const insertRes = await sb
    .from('international_event_listings')
    .insert({
      title: input.title,
      starts_on: input.startsOn,
      ends_on: input.endsOn,
      city: input.city,
      country_code: input.countryCode,
      country_name: input.countryName,
      organiser_name: input.organiserName,
      organiser_website: input.organiserWebsite,
      description: input.description,
      external_url: input.externalUrl,
      starts_at_local: input.startsAtLocal,
      image_url: input.imageUrl,
      contact_name: input.contactName,
      email: input.email,
      status: 'pending',
      source: input.source,
    })
    .select('id, created_at')
    .single();

  if (insertRes.error) {
    const dbMessage = String(insertRes.error.message || '');
    console.error('[international-event-listings-insert]', dbMessage);
    // Missing relation only → treat as not configured (migrations 324/325).
    if (isMissingInternationalEventListingsTable(insertRes.error)) {
      const err = new Error(
        'Event submissions are not configured yet — email hi@thenetworkeruk.com with your event details.'
      );
      err.code = 'not_configured';
      throw err;
    }
    if (isOutdatedInternationalEventListingsSchema(insertRes.error)) {
      throw schemaOutdatedError();
    }
    const err = new Error(insertRes.error.message || 'Could not save your event.');
    err.code = 'save_failed';
    throw err;
  }

  const to = staffInbox();
  const subject = 'International event — ' + input.title + ' (' + input.countryName + ')';

  try {
    await sendViaResend({
      to,
      subject,
      html: buildStaffEmailHtml(input),
      replyTo: input.email,
      skipAllowlist: true,
    });
  } catch (e) {
    console.error('[international-event-listings-staff-email]', e.message || e);
  }

  try {
    await sendViaResend({
      to: input.email,
      subject: 'We received your event — The Networker International',
      html: buildConfirmationEmailHtml(input),
      replyTo: to,
      skipAllowlist: true,
    });
  } catch (e) {
    console.error('[international-event-listings-confirm-email]', e.message || e);
  }

  return {
    ok: true,
    id: insertRes.data && insertRes.data.id,
    message: 'Thanks — we will review your event and publish it if it looks right.',
  };
}

function normalizeCountryCodeList(raw) {
  const fromArray = Array.isArray(raw) ? raw : null;
  const fromString = String(raw || '')
    .split(/[\s,]+/)
    .map(function (part) {
      return normalizeCountryCode(part);
    })
    .filter(Boolean);
  const list = fromArray
    ? fromArray.map(normalizeCountryCode).filter(Boolean)
    : fromString;
  const unique = [];
  list.forEach(function (code) {
    if (code.length === 2 && unique.indexOf(code) === -1) unique.push(code);
  });
  return unique;
}

async function listPublicInternationalEventListings(options) {
  options = options || {};
  if (!isSupabaseConfigured()) {
    return { ok: true, configured: false, events: [], total: 0 };
  }

  const sb = getSupabaseAdmin();
  const max = Math.min(Math.max(Number(options.limit) || 100, 1), 200);
  const countryCodes = normalizeCountryCodeList(
    options.countryCodes ||
      options.countries ||
      options.countryCode ||
      options.country_code
  );
  const today = new Date().toISOString().slice(0, 10);

  let query = sb
    .from('international_event_listings')
    .select(PUBLIC_SELECT)
    .eq('status', 'approved')
    .gte('starts_on', today)
    .order('starts_on', { ascending: true })
    .limit(max);

  if (countryCodes.length === 1) {
    query = query.eq('country_code', countryCodes[0]);
  } else if (countryCodes.length > 1) {
    query = query.in('country_code', countryCodes);
  }

  const res = await query;
  if (res.error) {
    if (isMissingInternationalEventListingsTable(res.error)) {
      return { ok: true, configured: false, events: [], total: 0 };
    }
    if (isOutdatedInternationalEventListingsSchema(res.error)) {
      return { ok: true, configured: false, events: [], total: 0, schemaOutdated: true };
    }
    throw new Error(res.error.message || 'Could not load events.');
  }

  const events = (res.data || []).map(mapPublic);
  return { ok: true, configured: true, events: events, total: events.length };
}

async function listAdminInternationalEventListings(limit, status) {
  const sb = getSupabaseAdmin();
  const max = Math.min(Math.max(Number(limit) || 200, 1), 500);
  const statusFilter = String(status || '').trim().toLowerCase();

  let query = sb
    .from('international_event_listings')
    .select(ADMIN_SELECT)
    .order('created_at', { ascending: false })
    .limit(max);

  if (statusFilter && statusFilter !== 'all') {
    query = query.eq('status', statusFilter);
  }

  const res = await query;
  if (res.error) {
    if (isMissingInternationalEventListingsTable(res.error)) {
      const err = new Error('events_table_missing');
      err.code = 'events_table_missing';
      throw err;
    }
    if (isOutdatedInternationalEventListingsSchema(res.error)) {
      throw schemaOutdatedError();
    }
    throw new Error(res.error.message);
  }

  const events = (res.data || []).map(mapAdmin);
  const pendingCount = events.filter(function (row) {
    return row.status === 'pending';
  }).length;

  return { events: events, pendingCount: pendingCount, total: events.length };
}

async function updateInternationalEventListingStatus(id, status, session) {
  const allowed = { pending: true, approved: true, rejected: true, spam: true };
  const next = String(status || '').trim().toLowerCase();
  if (!allowed[next]) {
    const err = new Error('invalid_status');
    err.code = 'invalid_status';
    throw err;
  }

  const sb = getSupabaseAdmin();
  const patch = {
    status: next,
    reviewed_at: next === 'pending' ? null : new Date().toISOString(),
    reviewed_by:
      next === 'pending'
        ? null
        : String((session && (session.email || session.userEmail || session.sub)) || 'admin').trim(),
  };

  const { data, error } = await sb
    .from('international_event_listings')
    .update(patch)
    .eq('id', id)
    .select(ADMIN_SELECT)
    .single();

  if (error) {
    if (isOutdatedInternationalEventListingsSchema(error)) {
      throw schemaOutdatedError();
    }
    throw new Error(error.message);
  }
  return { ok: true, event: mapAdmin(data) };
}

/**
 * Staff-seeded link-out event (Admin → International). Skips public emails.
 * Defaults to approved so it appears on public browse immediately.
 */
async function createAdminInternationalEventListing(payload, session) {
  const sessionEmail = normalizeEmail(
    (session && (session.email || session.userEmail || session.sub)) || ''
  );
  const body = Object.assign({}, payload || {}, {
    source: 'admin_staff',
    email: normalizeEmail((payload && payload.email) || '') || sessionEmail || staffInbox(),
  });

  const input = normalizeInput(body);
  input.source = 'admin_staff';
  const validation = validateInput(input);
  if (!validation.ok) return validation;

  if (!isSupabaseConfigured()) {
    const err = new Error('Supabase is not configured.');
    err.code = 'not_configured';
    throw err;
  }

  const statusRaw = String((payload && payload.status) || 'approved')
    .trim()
    .toLowerCase();
  const status = statusRaw === 'pending' ? 'pending' : 'approved';
  const reviewer = String(
    (session && (session.email || session.userEmail || session.sub)) || 'admin'
  ).trim();

  const sb = getSupabaseAdmin();
  const insertRes = await sb
    .from('international_event_listings')
    .insert({
      title: input.title,
      starts_on: input.startsOn,
      ends_on: input.endsOn,
      city: input.city,
      country_code: input.countryCode,
      country_name: input.countryName,
      organiser_name: input.organiserName,
      organiser_website: input.organiserWebsite,
      description: input.description,
      external_url: input.externalUrl,
      starts_at_local: input.startsAtLocal,
      image_url: input.imageUrl,
      contact_name: input.contactName,
      email: input.email,
      status: status,
      source: 'admin_staff',
      reviewed_at: status === 'approved' ? new Date().toISOString() : null,
      reviewed_by: status === 'approved' ? reviewer : null,
    })
    .select(ADMIN_SELECT)
    .single();

  if (insertRes.error) {
    if (isMissingInternationalEventListingsTable(insertRes.error)) {
      const err = new Error(
        'Event listings table is missing — run migrations 324 and 325 in Supabase.'
      );
      err.code = 'events_table_missing';
      throw err;
    }
    if (isOutdatedInternationalEventListingsSchema(insertRes.error)) {
      throw schemaOutdatedError();
    }
    const err = new Error(insertRes.error.message || 'Could not save event.');
    err.code = 'save_failed';
    throw err;
  }

  return {
    ok: true,
    event: mapAdmin(insertRes.data),
    message:
      status === 'approved'
        ? 'Event added and published to International browse.'
        : 'Event saved as pending for review.',
  };
}

module.exports = {
  normalizeInput,
  validateInput,
  normalizeLocalTime,
  isMissingInternationalEventListingsTable,
  isOutdatedInternationalEventListingsSchema,
  submitInternationalEventListing,
  createAdminInternationalEventListing,
  listPublicInternationalEventListings,
  listAdminInternationalEventListings,
  updateInternationalEventListingStatus,
  UNAVAILABLE_COUNTRY_CODES,
  ONLINE_COUNTRY_CODE,
  ONLINE_COUNTRY_NAME,
  isOnlineCountry,
};
