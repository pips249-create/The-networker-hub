/**
 * City-specific editorial blocks for /networking/:slug (Manchester first).
 * Scene copy, curated organiser write-ups, and district hubs.
 */
function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const CITY_EDITORIAL = {
  manchester: {
    scene:
      'Manchester’s business scene runs from tech and digital teams around MediaCityUK and Spinningfields to property, finance and creative agencies across the Northern Quarter and Deansgate. Some people want a structured weekly referral room. Others want an after-work drink with no pitch. The right format matters more than the postcode.',
    organisersHeading: 'Organisers who meet in Manchester',
    hubsHeading: 'Where groups meet',
    organisers: [
      {
        name: 'Greater Manchester Chamber of Commerce',
        slug: 'greater-manchester-chamber-of-commerce',
        blurb:
          'The region’s largest independent business membership body. Leaders’ lunches, women’s network sessions, clinics and member events across Manchester.',
      },
      {
        name: 'BNI Spinningfields (Manchester - Mid Morning)',
        slug: 'bni-spinningfields-manchester-mid-morning',
        blurb:
          'Weekly mid-morning referral chapter in Spinningfields. Structured visitor meetings for local businesses that want consistent B2B introductions.',
      },
      {
        name: 'Institute of Directors - North West',
        slug: 'institute-of-directors-north-west',
        blurb:
          'Director-level networking and events for Greater Manchester and the wider North West — festive socials, city mixers and members’ sessions.',
      },
      {
        name: 'Ladies in Business',
        slug: 'ladies-in-business',
        blurb:
          'A Manchester community for women in business — entrepreneurs and professionals — with social and business sessions, including padel networking.',
      },
      {
        name: 'Pro 5 Networking Manchester',
        slug: 'pro-5-networking-manchester',
        blurb:
          'Golf-led business networking for founders, directors and senior decision-makers meeting in the Manchester area.',
      },
    ],
    hubs: [
      {
        name: 'Deansgate',
        blurb: 'Hotel breakfasts and centre-of-town rooms.',
      },
      {
        name: 'Spinningfields',
        blurb: 'Lunch forums, referral chapters and professional services.',
      },
      {
        name: 'Northern Quarter',
        blurb: 'Creative open nights and coworking mixers.',
      },
      {
        name: 'Salford Quays / MediaCityUK',
        blurb: 'Tech, digital and founder rooms.',
      },
    ],
  },
  glasgow: {
    scene:
      'Glasgow’s calendar runs from Merchant City and the city centre to Finnieston, the West End and rooms along the Clyde (including the SEC). Weekly referral chapters sit next to founder coffees, chamber lunches and FSB mixers. Pick the format first — structured breakfast, open mixer, or sector room — then the neighbourhood.',
    organisersHeading: 'Organisers who meet in Glasgow',
    hubsHeading: 'Where groups meet',
    organisers: [
      {
        name: 'Chamber of Commerce — Glasgow',
        slug: 'chamber-of-trade-glasgow',
        blurb:
          'Independent membership body for Glasgow business. Lunches, forums and member sessions across the city.',
      },
      {
        name: 'Founders Coffee Club Glasgow',
        slug: 'founders-coffee-club-glasgow',
        blurb:
          'Monthly coffee meetup for founders, freelancers and small business owners — conversation-led, not pitch-heavy.',
      },
      {
        name: 'BNI Nexus Glasgow',
        slug: 'bni-nexus-glasgow',
        blurb:
          'Weekly BNI chapter in Bellahouston. Structured visitor mornings for local owners exchanging referrals.',
      },
      {
        name: 'Scottish Women in Business (SWIB)',
        slug: 'scottish-women-in-business-swib',
        blurb:
          'Scotland’s network for women in business — Glasgow socials, festive parties and collaborative sessions.',
      },
      {
        name: 'Glasgow Business Club',
        slug: 'glasgow-business-club',
        blurb:
          'Established Glasgow network with speaker lunches and guest-friendly sessions in city venues.',
      },
      {
        name: 'FSB Scotland',
        slug: 'fsb-federation-of-small-businesses-scotland',
        blurb:
          'Federation of Small Businesses Connect sessions in Glasgow and across Scotland for owners and the self-employed.',
      },
    ],
    hubs: [
      {
        name: 'Merchant City / city centre',
        blurb: 'Breakfast chapters, chamber lunches and after-work mixers.',
      },
      {
        name: 'Finnieston / West End',
        blurb: 'Founder coffees and evening rooms west of the centre.',
      },
      {
        name: 'Clyde / SEC',
        blurb: 'Larger conferences, exhibitions and waterfront networking.',
      },
      {
        name: 'Southside / Bellahouston',
        blurb: 'Weekly referral chapters and local owner breakfasts.',
      },
    ],
  },
};

function getCityEditorial(slug) {
  const key = String(slug || '')
    .trim()
    .toLowerCase();
  return CITY_EDITORIAL[key] || null;
}

function monthListingsHeading(date) {
  const d = date instanceof Date ? date : new Date();
  try {
    return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(d);
  } catch (e) {
    return d.getFullYear() + '';
  }
}

function organiserInitials(name) {
  const parts = String(name || '')
    .replace(/[()–—-].*$/, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
}

function buildOrganiserCardHtml(org, logoUrl) {
  const href = '/organisers/' + encodeURIComponent(org.slug);
  const name = escapeHtml(org.name);
  const blurb = escapeHtml(org.blurb);
  const logo = String(logoUrl || '').trim();
  const media = logo
    ? '<img class="networking-region-org-logo" src="' +
      escapeHtml(logo) +
      '" alt="" width="72" height="72" loading="lazy" decoding="async">'
    : '<span class="networking-region-org-fallback" aria-hidden="true">' +
      escapeHtml(organiserInitials(org.name)) +
      '</span>';

  return (
    '<article class="networking-region-org-card">' +
    '<a class="networking-region-org-media" href="' +
    escapeHtml(href) +
    '">' +
    media +
    '</a>' +
    '<div class="networking-region-org-body">' +
    '<h3 class="networking-region-org-name"><a href="' +
    escapeHtml(href) +
    '">' +
    name +
    '</a></h3>' +
    '<p class="networking-region-org-blurb">' +
    blurb +
    '</p>' +
    '</div>' +
    '</article>'
  );
}

function buildHubsHtml(hubs, heading) {
  if (!hubs || !hubs.length) return '';
  const items = hubs
    .map(function (hub) {
      return (
        '<li class="networking-region-hub-item">' +
        '<strong class="networking-region-hub-name">' +
        escapeHtml(hub.name) +
        '</strong>' +
        '<span class="networking-region-hub-blurb">' +
        escapeHtml(hub.blurb) +
        '</span>' +
        '</li>'
      );
    })
    .join('');

  return (
    '<section class="networking-region-hubs" id="networking-region-hubs" data-hub-ssr-editorial="1" aria-labelledby="networking-region-hubs-heading">' +
    '<h2 class="networking-region-editorial-heading" id="networking-region-hubs-heading">' +
    escapeHtml(heading || 'Where groups meet') +
    '</h2>' +
    '<ul class="networking-region-hub-list">' +
    items +
    '</ul>' +
    '</section>'
  );
}

function buildOrganisersHtml(editorial, logoBySlug) {
  const organisers = editorial && editorial.organisers;
  if (!organisers || !organisers.length) return '';
  const logos = logoBySlug || {};
  const cards = organisers
    .map(function (org) {
      return buildOrganiserCardHtml(org, logos[org.slug]);
    })
    .join('');

  return (
    '<section class="networking-region-organisers" id="networking-region-organisers" data-hub-ssr-editorial="1" aria-labelledby="networking-region-organisers-heading">' +
    '<h2 class="networking-region-editorial-heading" id="networking-region-organisers-heading">' +
    escapeHtml(editorial.organisersHeading || 'Organisers') +
    '</h2>' +
    '<div class="networking-region-org-list">' +
    cards +
    '</div>' +
    '</section>'
  );
}

function buildSceneHtml(editorial) {
  if (!editorial || !editorial.scene) return '';
  return (
    '<section class="networking-region-scene" id="networking-region-scene" data-hub-ssr-editorial="1">' +
    '<p class="networking-region-scene-copy">' +
    escapeHtml(editorial.scene) +
    '</p>' +
    '</section>'
  );
}

async function loadOrganiserLogosBySlug(sb, slugs) {
  const out = {};
  const list = (slugs || []).map(String).filter(Boolean);
  if (!sb || !list.length) return out;
  try {
    const { data, error } = await sb
      .from('organisers')
      .select('slug, photo_url')
      .in('slug', list);
    if (error || !data) return out;
    data.forEach(function (row) {
      const slug = String(row && row.slug || '').trim();
      const photo = String(row && row.photo_url || '').trim();
      if (slug && photo) out[slug] = photo;
    });
  } catch (e) {
    /* logos are optional */
  }
  return out;
}

async function buildCityEditorialBlocks(slug, sb) {
  const editorial = getCityEditorial(slug);
  if (!editorial) {
    return {
      sceneHtml: '',
      organisersHtml: '',
      hubsHtml: '',
      listingsHeading: '',
    };
  }

  const logoBySlug = await loadOrganiserLogosBySlug(
    sb,
    (editorial.organisers || []).map(function (o) {
      return o.slug;
    })
  );

  return {
    sceneHtml: buildSceneHtml(editorial),
    organisersHtml: buildOrganisersHtml(editorial, logoBySlug),
    hubsHtml: buildHubsHtml(editorial.hubs, editorial.hubsHeading),
    listingsHeading: monthListingsHeading(new Date()),
  };
}

module.exports = {
  CITY_EDITORIAL,
  getCityEditorial,
  monthListingsHeading,
  organiserInitials,
  buildSceneHtml,
  buildOrganisersHtml,
  buildHubsHtml,
  buildCityEditorialBlocks,
  loadOrganiserLogosBySlug,
};
