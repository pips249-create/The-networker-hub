/**
 * Allow-listed niche landing pages (/networking/industry/:slug).
 * nicheId must match an id in api/_lib/event-niche-tags.js.
 * Keep the browser copy in js/networking-niches.js in sync.
 */

const NETWORKING_NICHES = {
  property: {
    nicheId: 'property',
    name: 'Property',
    heading: 'Property networking events',
    kicker: 'Your property community',
    tagline:
      'Investor meet-ups, landlord forums, developer breakfasts and property conferences across the UK.',
    audience: 'property investors, landlords, developers, agents, surveyors and lenders',
  },
  construction: {
    nicheId: 'construction',
    name: 'Construction',
    heading: 'Construction networking events',
    kicker: 'Your construction community',
    tagline:
      'Trade shows, CPD seminars, site visits, industry breakfasts and built environment socials across the UK.',
    audience: 'contractors, architects, engineers, surveyors, housebuilders and suppliers',
  },
  women: {
    nicheId: 'women-only',
    name: "Women's",
    heading: "Women's networking events",
    kicker: 'Your women in business community',
    tagline:
      'Women in business breakfasts, founder circles, leadership lunches and women-only networking groups across the UK.',
    audience: 'women business owners, founders, leaders and professionals',
  },
  'sports-golf': {
    nicheId: 'sports-golf',
    name: 'Sports & golf',
    heading: 'Sports & golf networking events',
    kicker: 'Network on the course and in the stands',
    tagline:
      'Golf days, hospitality at matches, charity sports events and club networking across the UK.',
    audience: 'business owners, sales leaders and professionals who like to do business over sport',
  },
  marketing: {
    nicheId: 'marketing',
    name: 'Marketing',
    heading: 'Marketing networking events',
    kicker: 'Your marketing community',
    tagline:
      'Marketing meetups, digital and social media workshops, PR breakfasts and creative industry conferences across the UK.',
    audience: 'marketers, agency owners, PR and content specialists and founders',
  },
};

const NETWORKING_NICHE_SLUGS = Object.keys(NETWORKING_NICHES);

function networkingNichePath(slug) {
  return '/networking/industry/' + slug;
}

function getNetworkingNiche(slug) {
  const key = String(slug || '')
    .trim()
    .toLowerCase();
  const niche = NETWORKING_NICHES[key];
  if (!niche) return null;
  return { slug: key, path: networkingNichePath(key), ...niche };
}

function listNetworkingNiches() {
  return NETWORKING_NICHE_SLUGS.map(getNetworkingNiche);
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function lowerName(niche) {
  return niche.slug === 'women' ? "women's" : niche.name.toLowerCase();
}

function buildNetworkingNicheAnswer(niche, eventCount) {
  const count =
    eventCount > 0
      ? eventCount + ' upcoming ' + lowerName(niche) + ' ' + (eventCount === 1 ? 'event' : 'events')
      : 'Upcoming ' + lowerName(niche) + ' events';
  return (
    count +
    ' for ' +
    niche.audience +
    '. ' +
    niche.tagline +
    ' Filter by location, date and price, then book with the organiser.'
  );
}

function buildNetworkingNicheFaqs(niche, eventCount) {
  const lower = lowerName(niche);
  const countLine =
    eventCount > 0
      ? 'There are currently ' + eventCount + ' upcoming ' + lower + ' events listed on this page.'
      : 'Upcoming ' + lower + ' events are listed on this page as soon as organisers publish them.';
  return [
    {
      question: 'Where can I find ' + lower + ' networking events in the UK?',
      answer:
        countLine +
        ' ' +
        niche.tagline +
        ' Add your town or postcode to see what is near you, or switch on Online to include webinars.',
    },
    {
      question: 'Are there free ' + lower + ' networking events?',
      answer:
        'Yes. Many ' +
        lower +
        ' events are free to attend, including trade shows, meetups and guest visits to regular groups. Tick Free only in the filters to see them, then open a listing to confirm how to book.',
    },
    {
      question: 'Who goes to ' + lower + ' networking events?',
      answer:
        'These events are aimed at ' +
        niche.audience +
        '. Each listing shows the format, date, location and price so you can pick the rooms that suit you.',
    },
    {
      question: 'How do I list my ' + lower + ' event?',
      answer:
        'Claim a free organiser page, then publish your event from the organiser dashboard and tag it ' +
        niche.name +
        '. It will appear here and in local city pages so the right people can find it and book. Start at /for-organisers.',
    },
  ];
}

function buildNetworkingNicheFaqSchema(faqs, canonical) {
  if (!faqs || !faqs.length) return null;
  return {
    '@type': 'FAQPage',
    '@id': canonical + '#faq',
    mainEntity: faqs.map(function (item) {
      return {
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: { '@type': 'Answer', text: item.answer },
      };
    }),
  };
}

function buildNetworkingNicheFaqHtml(faqs, niche) {
  if (!faqs || !faqs.length) return '';
  const items = faqs
    .map(function (item) {
      return (
        '<details class="networking-region-faq-item">' +
        '<summary class="networking-region-faq-q">' +
        '<span class="networking-region-faq-q-text">' +
        escapeHtml(item.question) +
        '</span>' +
        '</summary>' +
        '<div class="networking-region-faq-a-wrap">' +
        '<p class="networking-region-faq-a">' +
        escapeHtml(item.answer) +
        '</p>' +
        '</div>' +
        '</details>'
      );
    })
    .join('');
  return (
    '<section class="networking-region-faq" id="networking-region-faq" data-hub-ssr-faq="1" aria-labelledby="networking-region-faq-heading">' +
    '<div class="networking-region-faq-inner">' +
    '<div class="networking-region-faq-head">' +
    '<p class="networking-region-kicker">Common questions</p>' +
    '<h2 id="networking-region-faq-heading">' +
    escapeHtml(niche.heading) +
    ': FAQ</h2>' +
    '</div>' +
    '<div class="networking-region-faq-list" id="networking-region-faq-list">' +
    items +
    '</div>' +
    '</div>' +
    '</section>'
  );
}

function buildNetworkingNicheSeoCopy(niche, eventCount) {
  const faqs = buildNetworkingNicheFaqs(niche, eventCount);
  return {
    answerText: buildNetworkingNicheAnswer(niche, eventCount),
    faqs,
    faqHtml: buildNetworkingNicheFaqHtml(faqs, niche),
  };
}

module.exports = {
  NETWORKING_NICHES,
  NETWORKING_NICHE_SLUGS,
  networkingNichePath,
  getNetworkingNiche,
  listNetworkingNiches,
  buildNetworkingNicheSeoCopy,
  buildNetworkingNicheFaqSchema,
};
