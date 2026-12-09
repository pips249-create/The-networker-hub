/**
 * Crawlable field payloads for event / organiser detail pages.
 * Consumed by middleware to fill the HTML shell before JavaScript hydrates.
 */
const { siteOrigin } = require('./hubert-seo');
const { publicEventSlug } = require('./event-slug');
const { isVenueTbcText, cityFromVenueTbcLabel, eventIsVenueTbc } = require('./venue-tbc');
const { getNetworkingRegion } = require('./networking-regions');

function networkingBrowseUrlForCity(origin, city) {
  const key = String(city || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-');
  if (!key) return '';
  const region = getNetworkingRegion(key);
  return region ? absoluteUrl(origin, region.path) : '';
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function trimText(text, max) {
  const raw = String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return '';
  if (!max || raw.length <= max) return raw;
  return raw.slice(0, max - 1).trim() + '…';
}

function absoluteUrl(origin, path) {
  const base = siteOrigin(origin);
  const p = String(path || '');
  if (/^https?:\/\//i.test(p)) return p;
  return base + (p.startsWith('/') ? p : '/' + p);
}

function priceLabel(ev) {
  if (ev.priceKey === 'enquire') return 'Enquire for price';
  if (ev.priceKey === 'free' || ev.price === 'Free' || ev.hasFreeTickets) return 'Free';
  if (ev.price && String(ev.price).trim()) {
    // Match normalizeExternalPriceLabel — "Fro £455" → "From £455"
    return String(ev.price)
      .trim()
      .replace(/^fro(?:m)?(\s+)/i, 'From$1');
  }
  if (ev.priceNum != null && Number(ev.priceNum) > 0) {
    return '£' + Number(ev.priceNum).toFixed(2);
  }
  return '';
}

function isPlaceholderLocationText(raw) {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!s) return true;
  return (
    s === 'tbc' ||
    s === 'tba' ||
    s === 'tbd' ||
    s === 'venue tbc' ||
    s === 'location tbc' ||
    s === 'venue tba' ||
    s === 'location tba' ||
    s === 'to be confirmed' ||
    s === 'to be announced' ||
    s === 'coming soon'
  );
}

function firstRealLocationPart(parts) {
  for (let i = 0; i < (parts || []).length; i++) {
    const part = String(parts[i] || '').trim();
    if (part && !isPlaceholderLocationText(part)) return part;
  }
  return '';
}

function buildEventDetailSsr(ev, origin) {
  if (!ev || !ev.title) return null;
  const slug = ev.slug || publicEventSlug(ev);
  const organiserSlug = ev.organiserSlug || '';
  const about = trimText(ev.description, 600);
  const venueTbc =
    ev.venueTbc === true ||
    eventIsVenueTbc(ev) ||
    [ev.venue, ev.venueName, ev.location, ev.locationShort, ev.location_label].some(isVenueTbcText);
  const city =
    firstRealLocationPart([ev.city, ev.outcode]) ||
    cityFromVenueTbcLabel(ev.venue) ||
    cityFromVenueTbcLabel(ev.location) ||
    firstRealLocationPart([ev.locationShort, ev.location]);
  const venue = venueTbc
    ? city || 'Venue TBC'
    : firstRealLocationPart([ev.venue, ev.venueName, ev.location, ev.locationShort, ev.city]);
  const address = venueTbc
    ? 'Venue TBC'
    : firstRealLocationPart([
        [ev.address, ev.city, ev.postcode].filter(Boolean).join(', '),
        ev.venueAddress,
        ev.location,
      ]);
  const locationLine = venueTbc
    ? city || 'Venue TBC'
    : firstRealLocationPart([[venue, city, ev.postcode].filter(Boolean).join(', '), ev.location]) ||
      city;
  const dateLine = String(ev.date || ev.dateLine || '').trim();
  const timeLine = String(ev.time || '').trim();
  const ended = Boolean(ev.isEventPast || ev.salesClosedReason === 'ended');
  const hostUrl = organiserSlug
    ? absoluteUrl(origin, '/organisers/' + encodeURIComponent(organiserSlug))
    : '';
  const cityForHub = city || String(ev.locationShort || '').trim();
  const cityHubUrl = networkingBrowseUrlForCity(origin, cityForHub);

  return {
    title: String(ev.title || '').trim(),
    trail: String(ev.title || '').trim(),
    date: dateLine,
    time: timeLine,
    city: cityForHub,
    venue: venue,
    address: address,
    locationLine: locationLine,
    price: priceLabel(ev),
    category: String(ev.category || ev.eventType || ev.typeTab || '').trim(),
    format: String(ev.format || ev.formatTab || ev.attendanceMode || '').trim(),
    about: about,
    hostName: String(ev.organiser || '').trim(),
    hostUrl: hostUrl,
    imageUrl: ev.photo
      ? ev.photo.startsWith('http')
        ? ev.photo
        : absoluteUrl(origin, ev.photo.startsWith('/') ? ev.photo : '/' + ev.photo)
      : '',
    ended: ended,
    endedTitle: ended ? 'This event has ended' : '',
    endedText: ended
      ? cityHubUrl
        ? `Tickets are no longer available. Browse upcoming networking in ${cityForHub} or across The Networker UK.`
        : 'Tickets are no longer available. Browse upcoming events from this organiser or across The Networker UK.'
      : '',
    browseEventsUrl: cityHubUrl || absoluteUrl(origin, '/events/'),
    canonical: slug
      ? absoluteUrl(origin, '/events/' + encodeURIComponent(slug))
      : absoluteUrl(origin, '/events/'),
  };
}

const OPPORTUNITY_TYPE_LABELS = {
  franchise: 'Franchise',
  'side-hustle': 'Side hustle',
  partnership: 'Partnership',
  affiliate: 'Affiliate',
  networking: 'Networking group / Ambassador',
  'network-marketing': 'Network marketing',
  'business-opportunity': 'Business opportunity',
  distributorship: 'Distributorship / Reseller',
};

const PROXY_IMAGE_HOSTS = new Set([
  'www.franchiselocal.co.uk',
  'franchiselocal.co.uk',
  'www.franchiseinfo.co.uk',
  'franchiseinfo.co.uk',
  'www.franchise-uk.co.uk',
  'franchise-uk.co.uk',
]);

function publicImageUrl(raw, origin) {
  const cover = String(raw || '').trim();
  if (!cover) return '';
  if (/^\/api\/public-image\?/i.test(cover)) return absoluteUrl(origin, cover);
  let absolute = cover;
  if (!/^https?:\/\//i.test(cover)) {
    absolute = absoluteUrl(origin, cover.startsWith('/') ? cover : '/' + cover);
  }
  try {
    const parsed = new URL(absolute);
    if (PROXY_IMAGE_HOSTS.has(String(parsed.hostname || '').toLowerCase())) {
      return absoluteUrl(origin, '/api/public-image?url=' + encodeURIComponent(parsed.toString()));
    }
  } catch {
    /* keep absolute */
  }
  return absolute;
}

function buildOpportunityDetailSsr(item, origin) {
  if (!item || !item.title) return null;
  const cover = String(
    item.displayCoverUrl || item.imageUrl || item.image_url || item.logoUrl || item.logo_url || ''
  ).trim();
  const imageUrl = publicImageUrl(cover, origin);
  const typeKey = String(item.type || '').trim();
  return {
    title: String(item.title || '').trim(),
    trail: trimText(item.title, 48),
    hostName: String(item.host || '').trim(),
    typeLabel: OPPORTUNITY_TYPE_LABELS[typeKey] || 'Business opportunity',
    about: trimText(item.desc || item.description, 600),
    imageUrl: imageUrl,
  };
}

function buildOrganiserDetailSsr(org, origin, upcomingEvents) {
  if (!org || !org.name) return null;
  const slug = org.slug || '';
  const description = trimText(org.description, 800);
  const events = Array.isArray(upcomingEvents) ? upcomingEvents : [];
  const upcomingHtml = events.length
    ? '<ul class="hub-ssr-upcoming">' +
      events
        .map(function (ev) {
          const evSlug = publicEventSlug(ev) || ev.slug;
          const href = evSlug ? '/events/' + encodeURIComponent(evSlug) : '/events/';
          const meta = [ev.date || ev.starts_at, ev.city || ev.venue || ev.location]
            .filter(Boolean)
            .join(' · ');
          return (
            '<li><a href="' +
            escapeHtml(href) +
            '">' +
            escapeHtml(ev.title || 'Upcoming event') +
            '</a>' +
            (meta ? ' — ' + escapeHtml(String(meta)) : '') +
            '</li>'
          );
        })
        .join('') +
      '</ul>'
    : '<p>No upcoming listings right now. <a href="/events/">Browse all events</a>.</p>';

  return {
    name: String(org.name || '').trim(),
    description: description,
    website: String(org.website || '').trim(),
    city: String(org.city || org.location || '').trim(),
    photoUrl: org.photoUrl || '',
    upcomingHtml: upcomingHtml,
    profileUrl: slug
      ? absoluteUrl(origin, '/organisers/' + encodeURIComponent(slug))
      : absoluteUrl(origin, '/events/?mode=organisers'),
  };
}

function setElementTextById(html, id, text, options) {
  const allowEmpty = options && options.allowEmpty;
  if (!allowEmpty && (text == null || text === '')) return html;
  const safeId = String(id || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    '(<(?:h1|h2|h3|span|div|p|strong|a)[^>]*\\bid=["\']' +
      safeId +
      '["\'][^>]*>)([\\s\\S]*?)(</(?:h1|h2|h3|span|div|p|strong|a)>)',
    'i'
  );
  if (!re.test(html)) return html;
  return html.replace(re, '$1' + escapeHtml(text == null ? '' : String(text)) + '$3');
}

function unhideElementById(html, id) {
  const safeId = String(id || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    '(<[^>]*\\bid=["\']' + safeId + '["\'][^>]*?)\\s*\\bhidden\\b([^>]*>)',
    'i'
  );
  return html.replace(re, '$1$2');
}

function hideElementById(html, id) {
  const safeId = String(id || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(<[^>]*\\bid=["\']' + safeId + '["\'][^>]*)(>)', 'i');
  if (!re.test(html)) return html;
  return html.replace(re, function (_m, before, close) {
    if (/\bhidden\b/i.test(before)) return before + close;
    return before + ' hidden' + close;
  });
}

function addClassToElementById(html, id, className) {
  const safeId = String(id || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const safeClass = String(className || '').trim();
  if (!safeClass) return html;
  const re = new RegExp('(<[^>]*\\bid=["\']' + safeId + '["\'][^>]*)(>)', 'i');
  if (!re.test(html)) return html;
  return html.replace(re, function (_m, before, close) {
    let tag = before;
    let trailingSlash = '';
    if (/\/\s*$/.test(tag)) {
      tag = tag.replace(/\/\s*$/, '');
      trailingSlash = ' /';
    }
    if (new RegExp('\\b' + safeClass.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(tag)) {
      return tag + trailingSlash + close;
    }
    if (/\bclass=["'][^"']*["']/i.test(tag)) {
      tag = tag.replace(/\bclass=["']([^"']*)["']/i, function (_cm, existing) {
        return 'class="' + existing + ' ' + safeClass + '"';
      });
    } else {
      tag += ' class="' + safeClass + '"';
    }
    return tag + trailingSlash + close;
  });
}

function addClassToBody(html, className) {
  const safeClass = String(className || '').trim();
  if (!safeClass) return html;
  return String(html || '').replace(/<body([^>]*)>/i, function (_m, attrs) {
    if (new RegExp('\\b' + safeClass.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(attrs)) {
      return '<body' + attrs + '>';
    }
    if (/\bclass=["'][^"']*["']/i.test(attrs)) {
      return (
        '<body' +
        attrs.replace(/\bclass=["']([^"']*)["']/i, function (_cm, existing) {
          return 'class="' + existing + ' ' + safeClass + '"';
        }) +
        '>'
      );
    }
    return '<body' + attrs + ' class="' + safeClass + '">';
  });
}

function setImgSrcById(html, id, src, alt) {
  if (!src && !alt) return html;
  const safeId = String(id || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(<img[^>]*\\bid=["\']' + safeId + '["\'][^>]*)(>)', 'i');
  if (!re.test(html)) return html;
  return html.replace(re, function (_m, before, close) {
    let tag = before;
    if (src) {
      if (/\bsrc=["'][^"']*["']/i.test(tag)) {
        tag = tag.replace(/\bsrc=["'][^"']*["']/i, 'src="' + escapeHtml(src) + '"');
      } else {
        tag += ' src="' + escapeHtml(src) + '"';
      }
    }
    if (alt) {
      if (/\balt=["'][^"']*["']/i.test(tag)) {
        tag = tag.replace(/\balt=["'][^"']*["']/i, 'alt="' + escapeHtml(alt) + '"');
      } else {
        tag += ' alt="' + escapeHtml(alt) + '"';
      }
    }
    return tag + close;
  });
}

/** Keep in sync with middleware.js injectEventDetailContent. */
function injectEventDetailContent(html, meta) {
  const ssr = meta && meta.detailSsr;
  if (!ssr || !ssr.title) return html;

  let out = String(html || '');
  out = setElementTextById(out, 'ev-title', ssr.title);
  out = setElementTextById(out, 'ev-trail-current', ssr.trail || ssr.title);
  out = setElementTextById(out, 'ev-meta-starts', ssr.date);
  if (ssr.time) {
    out = unhideElementById(out, 'ev-meta-time-row');
    out = setElementTextById(out, 'ev-meta-time', ssr.time);
  }
  out = setElementTextById(out, 'ev-meta-city', ssr.city || ssr.locationLine);
  out = setElementTextById(out, 'ev-about-lead', ssr.about || meta.description || '');
  out = setElementTextById(out, 'ev-host-name', ssr.hostName);
  out = setElementTextById(out, 'ev-venue-name', ssr.venue || ssr.locationLine);
  out = setElementTextById(out, 'ev-venue-addr', ssr.address || ssr.locationLine);
  out = setElementTextById(out, 'ev-price', ssr.price);
  out = setElementTextById(out, 'ev-category', ssr.category);
  out = setElementTextById(out, 'ev-format', ssr.format);
  if (ssr.imageUrl) {
    out = setImgSrcById(out, 'ev-hero-img', ssr.imageUrl, ssr.title);
  } else if (ssr.title) {
    // Placeholder hero still needs a real alt (Bing flags empty alt="").
    // Soft landings: leave the frame empty (gradient only) — never Hub brand OG.
    out = setImgSrcById(out, 'ev-hero-img', '', ssr.title);
    if (ssr.softLandingCheckout) {
      out = addClassToElementById(out, 'ev-hero-img', 'is-soft-landing-empty');
    }
  }
  if (ssr.hostUrl) {
    out = out.replace(
      /(<a[^>]*\bid=["']ev-host-profile-link["'][^>]*)(>)/i,
      function (_m, before, close) {
        let tag = before.replace(/\bhidden\b/i, '');
        if (/\bhref=["'][^"']*["']/i.test(tag)) {
          tag = tag.replace(/\bhref=["'][^"']*["']/i, 'href="' + escapeHtml(ssr.hostUrl) + '"');
        } else {
          tag += ' href="' + escapeHtml(ssr.hostUrl) + '"';
        }
        return tag + close;
      }
    );
    out = setElementTextById(out, 'ev-host-profile-link', 'View organiser page →');
  }
  if (ssr.ended) {
    if (ssr.softLandingCheckout) {
      out = unhideElementById(out, 'ticket-soft-landing');
      out = setElementTextById(
        out,
        'ticket-soft-landing-title',
        ssr.endedTitle || 'This event has ended'
      );
      out = setElementTextById(out, 'ticket-soft-landing-text', ssr.endedText || '');
      out = addClassToElementById(out, 'tickets', 'is-soft-landing');
      out = addClassToElementById(out, 'tickets', 'is-unavailable');
      out = addClassToBody(out, 'is-soft-landing');
      out = hideElementById(out, 'ev-ended-banner');
    } else {
      out = unhideElementById(out, 'ev-ended-banner');
      out = setElementTextById(out, 'ev-ended-banner-title', ssr.endedTitle || 'This event has ended');
      out = setElementTextById(out, 'ev-ended-banner-text', ssr.endedText || '');
    }
  }

  // Strip any legacy crawl-only facts block from older deploys / cached HTML.
  out = out.replace(
    /<section[^>]*id=["']hub-ssr-event-facts["'][^>]*>[\s\S]*?<\/section>\s*/i,
    ''
  );

  return out;
}

/** Keep in sync with middleware.js injectOpportunityDetailContent. */
function injectOpportunityDetailContent(html, meta) {
  const ssr = meta && meta.detailSsr;
  if (!ssr || !ssr.title) return html;

  let out = String(html || '');
  out = setElementTextById(out, 'opp-title', ssr.title);
  out = setElementTextById(out, 'opp-trail-current', ssr.trail || ssr.title);
  out = setElementTextById(out, 'opp-host-name', ssr.hostName);
  out = setElementTextById(out, 'opp-type-badge', ssr.typeLabel);
  out = setElementTextById(out, 'opp-desc', ssr.about || meta.description || '');
  out = setElementTextById(out, 'opp-poster-name', ssr.hostName);
  if (ssr.imageUrl) {
    out = setImgSrcById(out, 'opp-detail-cover-img', ssr.imageUrl, ssr.title);
    out = unhideElementById(out, 'opp-detail-cover');
  }

  // Reveal the listing shell for crawlers / no-JS; client still hydrates fully.
  out = unhideElementById(out, 'opp-detail-layout');
  out = hideElementById(out, 'opp-not-found');
  // Crawlers often ignore `hidden` — never leave "Opportunity not found" in the HTML body.
  out = setElementTextById(out, 'opp-not-found-title', '', { allowEmpty: true });
  out = setElementTextById(out, 'opp-not-found-text', '', { allowEmpty: true });

  return out;
}

/** Keep in sync with middleware.js injectOrganiserDetailContent. */
function injectOrganiserDetailContent(html, meta) {
  const ssr = meta && meta.detailSsr;
  if (!ssr || !ssr.name) return html;

  let out = String(html || '');
  // Remove legacy duplicate SSR header (name/description shown twice).
  out = out.replace(
    /<section[^>]*id=["']hub-ssr-organiser["'][^>]*>[\s\S]*?<\/section>\s*/i,
    ''
  );

  out = setElementTextById(out, 'org-name', ssr.name);
  out = setElementTextById(out, 'org-description', ssr.description || meta.description || '');
  if (ssr.website) {
    out = out.replace(
      /(<a[^>]*\bid=["']org-website["'][^>]*)(>)/i,
      function (_m, before, close) {
        let tag = before.replace(/\bhidden\b/i, '');
        if (/\bhref=["'][^"']*["']/i.test(tag)) {
          tag = tag.replace(/\bhref=["'][^"']*["']/i, 'href="' + escapeHtml(ssr.website) + '"');
        } else {
          tag += ' href="' + escapeHtml(ssr.website) + '"';
        }
        return tag + close;
      }
    );
  }

  // Upcoming links go into the existing list slot; JS replaces this on hydrate.
  if (ssr.upcomingHtml) {
    const upcoming = String(ssr.upcomingHtml);
    if (/id=["']org-events["']/i.test(out)) {
      out = out.replace(
        /(<div class="org-events-list" id="org-events">)([\s\S]*?)(<\/div>)/i,
        '$1' + upcoming + '$3'
      );
    }
  }

  out = unhideElementById(out, 'org-profile-content');

  return out;
}

module.exports = {
  escapeHtml,
  buildEventDetailSsr,
  buildOrganiserDetailSsr,
  buildOpportunityDetailSsr,
  injectEventDetailContent,
  injectOrganiserDetailContent,
  injectOpportunityDetailContent,
};
