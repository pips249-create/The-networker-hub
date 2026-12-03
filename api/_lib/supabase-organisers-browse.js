/**
 * Public organiser browse API — directory of published / verified organiser profiles.
 */
const { getSupabaseAdmin, isSupabaseConfigured, supabaseConfig } = require('./supabase');
const { publicOrganiserSlug } = require('./organiser-slug');
const { fetchPublishedEventRows, isPublicEvent, fetchAllPaged } = require('./supabase-events');
const { getGroupRankingsForOrganiser } = require('./organiser-group-ranking');
const { getOrganiserRankingHistory } = require('./organiser-ranking-snapshot');
const { reviewerDisplayName } = require('./reviewer-display-name');
const { isFeaturedUntilActive } = require('./admin-featured-until');

/** Slim columns for directory counts / regional location matching — never select *. */
const DIRECTORY_EVENT_SELECT =
  'id, organiser_id, title, slug, starts_at, city, postcode, outcode, location_label, venue, meeting_type, approval_status, status';
/**
 * Directory cards only. Avoid select * — refund copy, Stripe ids, claim tokens,
 * and social URLs (profile page only) inflate the catalogue read.
 */
const DIRECTORY_ORG_SELECT =
  'id, name, slug, description, photo_url, industries, meeting_formats, average_rating, review_count, complimentary_visits_allowed, featured, featured_until, founding_organiser_at, founding_homepage_until, listing_status, verification_status, ownership_claim_status, outcode';
/** Upcoming events only — “Has live listings” and city matching use current meetings. */
const DIRECTORY_EVENT_QUERY = { select: DIRECTORY_EVENT_SELECT, upcomingOnly: true };
const MAX_LOCATIONS_PER_ORG = 16;
const ORG_PAGE_SIZE = 1000;
/** Keep warm across overlapping browse tabs; CDN s-maxage covers cold instances. */
const DIRECTORY_CACHE_MS = 180_000;
/** Card blurbs are ~140 characters; keep a little extra for search snippets. */
const DIRECTORY_DESCRIPTION_MAX = 280;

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

/** Match public RLS: Verified or published listing, but never when admin/organiser-unpublished. */
function isPublicOrganiser(row) {
  if (!row || !row.id) return false;
  if (!String(row.name || '').trim()) return false;
  const status = String(row.listing_status || 'draft').toLowerCase();
  if (status === 'unpublished') return false;
  const verified = row.verification_status === 'Verified';
  const published = status === 'published';
  return verified || published;
}

/**
 * Apply the same visibility rules as organiser browse.
 * PostgREST-safe equivalent of isPublicOrganiser (excludes unpublished even if Verified).
 */
function applyPublicOrganiserBrowseFilter(query) {
  return query
    .not('name', 'is', null)
    .neq('name', '')
    .or(
      [
        'listing_status.eq.published',
        'and(verification_status.eq.Verified,listing_status.is.null)',
        'and(verification_status.eq.Verified,listing_status.eq.draft)',
        'and(verification_status.eq.Verified,listing_status.eq.published)',
      ].join(',')
    );
}

function isOrganiserClaimable(row) {
  if (!isPublicOrganiser(row)) return false;
  const status = String(row.ownership_claim_status || '').toLowerCase();
  return status !== 'claimed';
}

function resolvePhotoUrl(raw) {
  const url = String(raw || '').trim();
  if (!url) return '';

  if (/^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();
      const path = parsed.pathname.toLowerCase();
      // Profile / share pages mistaken for logo files — browsers CORB-block the HTML response.
      if (
        /(^|\.)(linkedin|facebook|instagram|twitter|x)\.com$/i.test(host) &&
        !/\.(jpe?g|png|gif|webp|svg)(\?|$)/i.test(path)
      ) {
        return '';
      }
      if (/(^|\.)(drive|docs)\.google\.com$/i.test(host)) {
        return '';
      }
    } catch {
      return '';
    }
    return url;
  }

  if (url.startsWith('/')) return url;

  const { url: base } = supabaseConfig();
  if (!base) return url;
  const clean = url.replace(/^\/+/, '');
  if (clean.startsWith('storage/v1/')) return `${base.replace(/\/$/, '')}/${clean}`;
  return `${base.replace(/\/$/, '')}/storage/v1/object/public/organiser-assets/${clean}`;
}

/** Local cropped marks for logos that ship with heavy padding in the source file. */
const ORGANISER_LOGO_OVERRIDES = {
  '2139f600-1c38-4a18-84b4-a4c0de03d9e9':
    '/assets/marketing/get-connected-logo.png?v=20260820',
  'get-connected': '/assets/marketing/get-connected-logo.png?v=20260820',
};

function organiserDisplayPhotoUrl(row) {
  const id = String((row && row.id) || '')
    .trim()
    .toLowerCase();
  const slug = String((row && (row.slug || publicOrganiserSlug(row))) || '')
    .trim()
    .toLowerCase();
  const name = String((row && row.name) || '')
    .trim()
    .toLowerCase();
  const override =
    ORGANISER_LOGO_OVERRIDES[id] ||
    ORGANISER_LOGO_OVERRIDES[slug] ||
    (name === 'get connected' ? ORGANISER_LOGO_OVERRIDES['get-connected'] : '');
  if (override) return override;
  return resolvePhotoUrl(row && row.photo_url);
}

function rowToPublicOrganiser(row, eventCount, options) {
  options = options || {};
  const listCard = Boolean(options.listCard);
  const industries = Array.isArray(row.industries) ? row.industries.filter(Boolean) : [];
  const meetingFormats = Array.isArray(row.meeting_formats)
    ? row.meeting_formats.filter(Boolean)
    : [];
  const industry = industries[0] || '';
  const rating = row.average_rating != null ? Number(row.average_rating) : 0;
  const reviews = Number(row.review_count) || 0;
  const name = String(row.name || 'Untitled organiser').trim();
  let description = String(row.description || '').trim();
  if (listCard && description.length > DIRECTORY_DESCRIPTION_MAX) {
    description = description.slice(0, DIRECTORY_DESCRIPTION_MAX - 1).trim() + '…';
  }
  const slug = publicOrganiserSlug(row) || '';
  const locations = Array.isArray(options.locations) ? options.locations : [];

  const base = {
    id: row.id,
    slug,
    name,
    description,
    photoUrl: organiserDisplayPhotoUrl(row),
    industries,
    industry,
    industrySlug: slugIndustry(industry),
    meetingFormats,
    formatSlugs: meetingFormats.map(slugFormat).filter(Boolean),
    rating: Number.isFinite(rating) ? rating : 0,
    reviews,
    eventCount: Number(eventCount) || 0,
    locations,
    guestVisitsAllowed: Math.min(3, Math.max(0, Number(row.complimentary_visits_allowed) || 0)),
    featured: isFeaturedUntilActive(row),
    foundingOrganiser: Boolean(row.founding_organiser_at),
    foundingHomepage: Boolean(
      row.founding_homepage_until && new Date(row.founding_homepage_until).getTime() > Date.now()
    ),
    claimable: isOrganiserClaimable(row),
  };

  // Profile detail keeps social links. Directory cards never render them, and the
  // prebuilt `search` blob duplicated description (~400KB+) across 1k+ groups.
  if (!listCard) {
    base.website = String(row.website || '').trim();
    base.instagramUrl = String(row.instagram_url || '').trim();
    base.facebookUrl = String(row.facebook_url || '').trim();
    base.linkedinUrl = String(row.linkedin_url || '').trim();
    base.xUrl = String(row.x_url || '').trim();
    base.search = [
      name,
      description,
      industry,
      industries.join(' '),
      meetingFormats.join(' '),
      locations
        .map((location) =>
          [location.city, location.postcode, location.outcode].filter(Boolean).join(' ')
        )
        .join(' '),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
  }

  if (options.membershipPlan && options.membershipPlan.offered) {
    base.membershipPlan = {
      offered: true,
      vatTreatment: options.membershipPlan.vatTreatment || 'included',
      monthly: options.membershipPlan.monthly
        ? {
            amountPounds: options.membershipPlan.monthly.amountPounds,
            membershipVat: options.membershipPlan.monthly.membershipVat,
            membershipGross: options.membershipPlan.monthly.membershipGross,
            fee: options.membershipPlan.monthly.fee,
            feeVat: options.membershipPlan.monthly.feeVat,
            total: options.membershipPlan.monthly.total,
            interval: 'month',
            label: 'Monthly',
          }
        : null,
      annual: options.membershipPlan.annual
        ? {
            amountPounds: options.membershipPlan.annual.amountPounds,
            membershipVat: options.membershipPlan.annual.membershipVat,
            membershipGross: options.membershipPlan.annual.membershipGross,
            fee: options.membershipPlan.annual.fee,
            feeVat: options.membershipPlan.annual.feeVat,
            total: options.membershipPlan.annual.total,
            interval: 'year',
            label: 'Annually',
          }
        : null,
      feeLabel: options.membershipPlan.feeLabel,
      feeVatLabel: options.membershipPlan.feeVatLabel,
      feeExplanation: options.membershipPlan.feeExplanation,
    };
  }

  if (options.includeEvents && Array.isArray(options.events)) {
    base.events = options.events;
  }

  if (options.includeReviews && Array.isArray(options.reviewItems)) {
    base.reviewItems = options.reviewItems;
  }

  if (options.ranking && options.ranking.label) {
    base.ranking = {
      rank: options.ranking.rank,
      totalRanked: options.ranking.totalRanked,
      tier: options.ranking.tier,
      label: options.ranking.label,
      periodLabel: options.ranking.periodLabel || '',
      displayLabel: options.ranking.displayLabel || options.ranking.label,
      cardLabel: options.ranking.cardLabel || options.ranking.displayLabel,
    };
  }

  if (Array.isArray(options.rankingHistory) && options.rankingHistory.length) {
    base.rankingHistory = options.rankingHistory.map((row) => ({
      rank: row.rank,
      totalRanked: row.totalRanked,
      tier: row.tier,
      label: row.label,
      periodLabel: row.periodLabel || '',
      periodKey: row.periodKey || '',
      displayLabel: row.displayLabel || row.label,
      cardLabel: row.cardLabel || row.displayLabel || row.label,
    }));
  }

  return base;
}

async function fetchPublicOrganiserRows(sb, options = {}) {
  const select = options.select || '*';
  const rows = await fetchAllPaged(
    sb,
    (from, to) => {
      let query = sb.from('organisers').select(select);
      if (options.publicOnly) query = applyPublicOrganiserBrowseFilter(query);
      return query.order('name').range(from, to);
    },
    { pageSize: ORG_PAGE_SIZE }
  );
  return rows.filter(isPublicOrganiser);
}

function eventStartsMs(event) {
  const raw = event && (event.starts_at || event.next_date);
  const ms = raw ? new Date(raw).getTime() : 0;
  return Number.isFinite(ms) ? ms : 0;
}

function rememberLocation(list, seen, event) {
  if (list.length >= MAX_LOCATIONS_PER_ORG) return;
  const city = String(event.city || '').trim();
  const postcode = String(event.postcode || '').trim();
  const outcode = String(event.outcode || '').trim();
  const location = String(event.location_label || '').trim();
  const venue = String(event.venue || '').trim();
  if (!city && !postcode && !outcode && !location && !venue) return;
  const key = [outcode, city, postcode].join('|').toLowerCase();
  if (seen.has(key)) return;
  seen.add(key);
  list.push({ city, postcode, outcode, location, venue });
}

/**
 * Count public upcoming listings and keep the newest venues (cap 16).
 * Walking oldest-first used to fill the cap with historical cities, so a group
 * now meeting in Manchester never matched that city page.
 * `eventRows` must already be the public event set (approved, published).
 */
function indexPublicOrganiserEvents(organisers, eventRows) {
  const orgById = new Map();
  (organisers || []).forEach((org) => {
    if (org && org.id) orgById.set(org.id, org);
  });
  const ordered = (eventRows || []).slice().sort((a, b) => eventStartsMs(a) - eventStartsMs(b));
  const counts = new Map();
  const locationsByOrg = new Map();
  const seenByOrg = new Map();

  for (let i = ordered.length - 1; i >= 0; i--) {
    const event = ordered[i];
    const org = event.organiser_id ? orgById.get(event.organiser_id) : null;
    if (!org || !isPublicEvent(event, org)) continue;
    counts.set(org.id, (counts.get(org.id) || 0) + 1);
    if (!locationsByOrg.has(org.id)) {
      locationsByOrg.set(org.id, []);
      seenByOrg.set(org.id, new Set());
    }
    rememberLocation(locationsByOrg.get(org.id), seenByOrg.get(org.id), event);
  }

  return { counts, locationsByOrg };
}

async function loadPublishedEventIndex(sb, options = {}) {
  const organiserId = String(options.organiserId || '').trim() || null;
  // Profile “Upcoming listings” must match directory browse: future starts_at only.
  // Without upcomingOnly, past occurrences sort first (ascending) under that heading.
  const eventRows = await fetchPublishedEventRows(sb, {
    select: DIRECTORY_EVENT_SELECT,
    organiserId,
    upcomingOnly: options.upcomingOnly !== false,
  });

  let orgById = new Map();
  if (organiserId) {
    const { data: org, error: orgErr } = await sb
      .from('organisers')
      .select('*')
      .eq('id', organiserId)
      .maybeSingle();
    if (orgErr) throw new Error(orgErr.message);
    if (org) orgById.set(org.id, org);
  } else {
    const orgIds = [...new Set((eventRows || []).map((e) => e.organiser_id).filter(Boolean))];
    for (let i = 0; i < orgIds.length; i += 80) {
      const chunk = orgIds.slice(i, i + 80);
      const { data: orgs, error: orgErr } = await sb.from('organisers').select('*').in('id', chunk);
      if (orgErr) throw new Error(orgErr.message);
      (orgs || []).forEach((o) => orgById.set(o.id, o));
    }
  }

  const visibleEvents = (eventRows || []).filter((row) => {
    const org = row.organiser_id ? orgById.get(row.organiser_id) : null;
    return isPublicEvent(row, org) && isPublicOrganiser(org);
  });

  const counts = new Map();
  visibleEvents.forEach((row) => {
    if (!row.organiser_id) return;
    counts.set(row.organiser_id, (counts.get(row.organiser_id) || 0) + 1);
  });

  return { visibleEvents, counts, orgById };
}

function summariseEvent(row, organiser) {
  const startsAt = row.starts_at || row.next_date || null;
  const d = startsAt ? new Date(startsAt) : null;
  const dateLine =
    d && !Number.isNaN(d.getTime())
      ? d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
      : 'Date TBC';
  return {
    id: row.id,
    slug: row.slug || '',
    title: row.title || 'Event',
    startsAt,
    dateLine,
    city: row.city || '',
    meetingType: row.meeting_type || '',
    organiserId: row.organiser_id || organiser?.id || null,
  };
}

function eventsForOrganiser(organiserId, visibleEvents, orgById) {
  return (visibleEvents || [])
    .filter((ev) => ev.organiser_id === organiserId)
    .map((ev) => summariseEvent(ev, orgById.get(organiserId)))
    .sort((a, b) => {
      const ta = a.startsAt ? new Date(a.startsAt).getTime() : Infinity;
      const tb = b.startsAt ? new Date(b.startsAt).getTime() : Infinity;
      return ta - tb;
    });
}

/** Fallback when a group has no event venues yet — use enriched organisers.outcode. */
function locationFromOrganiserOutcode(org) {
  const outcode = String((org && org.outcode) || '').trim();
  if (!outcode) return null;
  return { city: '', postcode: '', outcode, location: '', venue: '' };
}

function locationsForOrganiser(organiserId, visibleEvents, org) {
  const mine = (visibleEvents || []).filter((event) => event.organiser_id === organiserId);
  const { locationsByOrg } = indexPublicOrganiserEvents(
    [org && org.id ? org : { id: organiserId, listing_status: 'published' }],
    mine
  );
  let locations = locationsByOrg.get(organiserId) || [];
  if (!locations.length) {
    const fallback = locationFromOrganiserOutcode(org);
    if (fallback) locations = [fallback];
  }
  return locations;
}

async function fetchOrganiserReviews(sb, organiserId) {
  async function run(select) {
    const { data, error } = await sb
      .from('reviews')
      .select(select)
      .eq('organiser_id', organiserId)
      .order('created_at', { ascending: false })
      .limit(12);
    if (error) throw new Error(error.message);
    return data || [];
  }

  const withEvent =
    'id, rating, review_text, organiser_response, created_at, provenance, event_id, events ( title ), attendees(name, email, public_review_name)';
  const withEventNoPublicName =
    'id, rating, review_text, organiser_response, created_at, provenance, event_id, events ( title ), attendees(name, email)';
  const legacy =
    'id, rating, review_text, organiser_response, created_at, provenance, attendees(name, email, public_review_name)';

  let data = [];
  try {
    data = await run(withEvent);
  } catch (err) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('events') || msg.includes('event_id')) {
      try {
        data = await run(legacy);
      } catch (errLegacy) {
        const msgL = String(errLegacy?.message || '').toLowerCase();
        if (msgL.includes('public_review_name')) {
          data = await run(
            'id, rating, review_text, organiser_response, created_at, provenance, attendees(name, email)'
          );
        } else if (msgL.includes('provenance')) {
          data = await run(
            'id, rating, review_text, organiser_response, created_at, attendees(name, email)'
          );
        } else {
          throw errLegacy;
        }
      }
    } else if (msg.includes('provenance')) {
      try {
        data = await run(
          'id, rating, review_text, organiser_response, created_at, event_id, events ( title ), attendees(name, email, public_review_name)'
        );
      } catch (err2) {
        const msg2 = String(err2?.message || '').toLowerCase();
        if (msg2.includes('public_review_name')) {
          data = await run(
            'id, rating, review_text, organiser_response, created_at, event_id, events ( title ), attendees(name, email)'
          );
        } else {
          throw err2;
        }
      }
    } else if (msg.includes('public_review_name')) {
      data = await run(withEventNoPublicName);
    } else {
      throw err;
    }
  }

  return data
    .map((row) => {
      const eventJoin = row.events;
      const eventTitle = String(
        (eventJoin && !Array.isArray(eventJoin) && eventJoin.title) ||
          (Array.isArray(eventJoin) && eventJoin[0] && eventJoin[0].title) ||
          ''
      ).trim();
      return {
        id: row.id,
        rating: Number(row.rating) || 0,
        text: String(row.review_text || '').trim(),
        reply: String(row.organiser_response || '').trim() || null,
        name: reviewerDisplayName(row.attendees),
        provenance: String(row.provenance || 'verified'),
        badge:
          String(row.provenance || '') === 'organiser_confirmed'
            ? 'Organiser confirmed'
            : 'Verified attendee',
        eventId: row.event_id || null,
        eventTitle: eventTitle || null,
        date: row.created_at
          ? new Date(row.created_at).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            })
          : '',
      };
    })
    .filter((item) => item.rating > 0);
}

let directoryCache = { expires: 0, payload: null, inflight: null };

function clearPublicOrganiserDirectoryCache() {
  directoryCache = { expires: 0, payload: null, inflight: null };
}

async function buildPublicOrganiserDirectory(sb) {
  const organisersPromise = fetchPublicOrganiserRows(sb, {
    select: DIRECTORY_ORG_SELECT,
    publicOnly: true,
  });
  const eventsPromise = fetchPublishedEventRows(sb, DIRECTORY_EVENT_QUERY);
  const organisers = await organisersPromise;
  const rankingsPromise = getGroupRankingsForOrganiser(organisers.map((org) => org.id)).catch(() => ({}));
  const eventRows = await eventsPromise;
  const { counts, locationsByOrg } = indexPublicOrganiserEvents(organisers, eventRows);
  const rankings = await rankingsPromise;

  return organisers
    .map((org) => {
      let locations = locationsByOrg.get(org.id) || [];
      if (!locations.length) {
        const fallback = locationFromOrganiserOutcode(org);
        if (fallback) locations = [fallback];
      }
      return rowToPublicOrganiser(org, counts.get(org.id) || 0, {
        ranking: rankings[org.id] || null,
        locations,
        listCard: true,
      });
    })
    .sort((a, b) => {
      if (a.featured !== b.featured) return a.featured ? -1 : 1;
      if (b.rating !== a.rating) return b.rating - a.rating;
      return String(a.name).localeCompare(String(b.name));
    });
}

async function listPublicOrganisers() {
  if (!isSupabaseConfigured()) return [];
  if (directoryCache.payload && directoryCache.expires > Date.now()) {
    return directoryCache.payload;
  }
  if (directoryCache.inflight) return directoryCache.inflight;

  const sb = getSupabaseAdmin();
  const inflight = buildPublicOrganiserDirectory(sb)
    .then((payload) => {
      directoryCache.payload = payload;
      directoryCache.expires = Date.now() + DIRECTORY_CACHE_MS;
      return payload;
    })
    .finally(() => {
      directoryCache.inflight = null;
    });
  directoryCache.inflight = inflight;
  return inflight;
}

async function enrichPublicOrganiserDetail(sb, row) {
  const { visibleEvents, orgById } = await loadPublishedEventIndex(sb, { organiserId: row.id });
  const events = eventsForOrganiser(row.id, visibleEvents, orgById);
  const reviewItems = await fetchOrganiserReviews(sb, row.id);
  let rankings = {};
  try {
    rankings = await getGroupRankingsForOrganiser([row.id]);
  } catch {
    rankings = {};
  }
  let rankingHistory = [];
  try {
    rankingHistory = await getOrganiserRankingHistory(row.id, { limit: 18 });
  } catch {
    rankingHistory = [];
  }

  let membershipPlan = null;
  try {
    const { getMembershipPlanForOrganiser } = require('./membership-billing');
    membershipPlan = await getMembershipPlanForOrganiser(row.id);
    if (membershipPlan && !membershipPlan.offered) membershipPlan = null;
  } catch {
    membershipPlan = null;
  }

  return rowToPublicOrganiser(row, events.length, {
    includeEvents: true,
    events,
    includeReviews: true,
    reviewItems,
    ranking: rankings[row.id] || null,
    rankingHistory,
    membershipPlan,
    locations: locationsForOrganiser(row.id, visibleEvents, row),
  });
}

async function resolvePublicOrganiserRowBySlug(sb, slug) {
  const s = String(slug || '').trim();
  if (!s) return null;
  const slugLower = s.toLowerCase();

  let row = null;
  const { data: byStored, error } = await sb.from('organisers').select('*').eq('slug', s).maybeSingle();
  if (error) throw new Error(error.message);
  if (byStored && isPublicOrganiser(byStored)) row = byStored;

  if (!row) {
    // Fallback for legacy title-derived slugs — paginated, not a single unbounded select.
    const rows = await fetchPublicOrganiserRows(sb);
    row =
      rows.find((candidate) => {
        const pub = publicOrganiserSlug(candidate);
        return pub && String(pub).toLowerCase() === slugLower;
      }) || null;
  }

  if (!row || !isPublicOrganiser(row)) return null;
  return row;
}

async function getPublicOrganiserBySlug(slug) {
  const s = String(slug || '').trim();
  if (!s) return null;
  if (!isSupabaseConfigured()) return null;
  const sb = getSupabaseAdmin();
  const row = await resolvePublicOrganiserRowBySlug(sb, s);
  if (!row) return null;
  return enrichPublicOrganiserDetail(sb, row);
}

/**
 * Lightweight public organiser for /api/seo — name, slug, description, photo,
 * ratings only. Skips reviews, rankings, membership, and full event index that
 * were pushing seo-meta past the serverless timeout.
 */
async function getPublicOrganiserForSeo(slug) {
  const s = String(slug || '').trim();
  if (!s) return null;
  if (!isSupabaseConfigured()) return null;
  const sb = getSupabaseAdmin();
  const row = await resolvePublicOrganiserRowBySlug(sb, s);
  if (!row) return null;
  return rowToPublicOrganiser(row, 0, {});
}

/**
 * Other public organiser pages sharing the same contact email (Email 2 path B sidebar).
 * Returns lightweight cards — not full event payloads.
 */
async function listPublicSiblingOrganisersByEmail(email, excludeId) {
  const em = String(email || '')
    .trim()
    .toLowerCase();
  if (!em.includes('@') || !isSupabaseConfigured()) return [];
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from('organisers')
    .select('id, name, slug, photo_url, listing_status, verification_status, contact_email, email')
    .or('contact_email.eq.' + em + ',email.eq.' + em)
    .order('name');
  if (error) throw new Error(error.message);
  const skip = String(excludeId || '').trim();
  return (data || [])
    .filter((row) => isPublicOrganiser(row) && String(row.id) !== skip)
    .map((row) => ({
      id: row.id,
      name: String(row.name || '').trim(),
      slug: publicOrganiserSlug(row) || '',
      photoUrl: organiserDisplayPhotoUrl(row),
    }))
    .filter((row) => row.name && row.slug);
}

async function getPublicOrganiserById(id) {
  const recordId = String(id || '').trim();
  if (!recordId) return null;
  if (!isSupabaseConfigured()) return null;
  const sb = getSupabaseAdmin();

  const { data: row, error } = await sb.from('organisers').select('*').eq('id', recordId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!row || !isPublicOrganiser(row)) return null;

  return enrichPublicOrganiserDetail(sb, row);
}

module.exports = {
  listPublicOrganisers,
  getPublicOrganiserBySlug,
  getPublicOrganiserForSeo,
  getPublicOrganiserById,
  listPublicSiblingOrganisersByEmail,
  rowToPublicOrganiser,
  fetchOrganiserReviews,
  resolvePhotoUrl,
  organiserDisplayPhotoUrl,
  isPublicOrganiser,
  isOrganiserClaimable,
  applyPublicOrganiserBrowseFilter,
  indexPublicOrganiserEvents,
  clearPublicOrganiserDirectoryCache,
  DIRECTORY_ORG_SELECT,
  DIRECTORY_EVENT_QUERY,
};
