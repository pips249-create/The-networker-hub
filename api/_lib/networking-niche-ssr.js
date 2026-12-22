/**
 * Server-rendered event listings for /networking/industry/:slug pages (SEO crawlers).
 * Mirrors the client default on niche landings: UK-wide, in person + online, niche filter on.
 */
const { getNetworkingNiche } = require('./networking-niches');
const { getSupabaseAdmin, isSupabaseConfigured } = require('./supabase');
const { fetchBrowseEventsPage } = require('./browse-events-query');
const { publicEventSlug } = require('./event-slug');
const { siteOrigin } = require('./hubert-seo');
const { buildItemListSchema, organiserNamesFromEvents, SSR_LIMIT } = require('./networking-region-ssr');

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function eventDetailPath(ev) {
  const slug = publicEventSlug(ev) || ev.slug;
  if (!slug) return '/events/';
  return '/events/' + encodeURIComponent(slug);
}

function eventMetaLine(ev) {
  const where = [ev.city, ev.location || ev.locationShort, ev.venue].filter(Boolean)[0] || '';
  return [ev.date, where, ev.price].filter(Boolean).join(' · ');
}

function buildNicheListingsHtml(events, origin, niche, total) {
  const label = escapeHtml(niche.heading.toLowerCase());
  if (!events.length) {
    return (
      '<div class="event-listings hub-region-ssr-listings" id="event-listings" data-hub-ssr-listings="1">' +
      '<p class="hub-region-ssr-empty">No upcoming ' +
      label +
      ' yet. <a href="/for-organisers">List your event</a> or <a href="/events/?browse=all">browse all UK events</a>.</p>' +
      '</div>'
    );
  }

  const items = events
    .map(function (ev) {
      const meta = escapeHtml(eventMetaLine(ev));
      return (
        '<li class="hub-region-ssr-item">' +
        '<article class="hub-region-ssr-card">' +
        '<h3 class="hub-region-ssr-title"><a href="' +
        escapeHtml(eventDetailPath(ev)) +
        '">' +
        escapeHtml(ev.title || 'Networking event') +
        '</a></h3>' +
        (meta ? '<p class="hub-region-ssr-meta">' + meta + '</p>' : '') +
        '</article></li>'
      );
    })
    .join('');

  const count = Number(total) || events.length;
  const allUrl = escapeHtml(siteOrigin(origin) + '/events/?niche=' + encodeURIComponent(niche.nicheId));
  return (
    '<div class="event-listings hub-region-ssr-listings" id="event-listings" data-hub-ssr-listings="1">' +
    '<ul class="hub-region-ssr-events" aria-label="Upcoming ' +
    label +
    '">' +
    items +
    '</ul>' +
    (count > events.length
      ? '<p class="hub-region-ssr-more"><a href="' + allUrl + '">View all ' + count + ' ' + label + '</a></p>'
      : '') +
    '</div>'
  );
}

async function buildNetworkingNicheSsr(slug, origin) {
  const niche = getNetworkingNiche(slug);
  const empty = { listingsHtml: '', total: 0, dateTotal: 0, itemList: null, organiserNames: [] };
  if (!niche) return empty;
  if (!isSupabaseConfigured()) {
    return { ...empty, listingsHtml: buildNicheListingsHtml([], origin, niche, 0) };
  }

  try {
    const payload = await fetchBrowseEventsPage(getSupabaseAdmin(), {
      niche: niche.nicheId,
      limit: SSR_LIMIT,
      page: 1,
      meta: '0',
      sort: 'date',
      inPerson: '1',
      online: '1',
    });
    const events = (payload.events || []).slice();
    const pagination = payload.pagination || {};
    const listingTotal = Number(pagination.listingTotal);
    const dateTotalRaw = Number(pagination.total);
    const total =
      Number.isFinite(listingTotal) && listingTotal >= 0
        ? listingTotal
        : Number.isFinite(dateTotalRaw)
          ? dateTotalRaw
          : events.length;
    const dateTotal = Number.isFinite(dateTotalRaw) && dateTotalRaw >= 0 ? dateTotalRaw : total;
    return {
      listingsHtml: buildNicheListingsHtml(events, origin, niche, total),
      total,
      dateTotal,
      itemList: buildItemListSchema(events, origin, siteOrigin(origin) + niche.path),
      organiserNames: organiserNamesFromEvents(events),
    };
  } catch (e) {
    console.error('networking_niche_ssr_failed', e && e.message ? e.message : e);
    return { ...empty, listingsHtml: buildNicheListingsHtml([], origin, niche, 0) };
  }
}

module.exports = { buildNetworkingNicheSsr };
