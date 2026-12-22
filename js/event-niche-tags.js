/**
 * Optional niche tags for events (industry + audience).
 * Keep in sync with api/_lib/event-niche-tags.js.
 */
(function (global) {
  var EVENT_NICHE_TAGS = [
    { id: 'marketing', label: 'Marketing', kind: 'industry' },
    { id: 'tech', label: 'Tech', kind: 'industry' },
    { id: 'property', label: 'Property', kind: 'industry' },
    { id: 'construction', label: 'Construction', kind: 'industry' },
    { id: 'hr', label: 'HR', kind: 'industry' },
    { id: 'finance-legal', label: 'Finance', kind: 'industry' },
    { id: 'legal', label: 'Legal', kind: 'industry' },
    { id: 'aviation-aerospace', label: 'Aviation & Aerospace', kind: 'industry' },
    { id: 'hospitality-food', label: 'Hospitality & Food', kind: 'industry' },
    { id: 'sports-golf', label: 'Sports & Golf', kind: 'industry' },
    { id: 'women-only', label: 'Women only', kind: 'audience' },
    { id: 'young-professionals', label: 'Young professionals', kind: 'audience' },
    { id: 'active-outdoor', label: 'Active & Outdoor', kind: 'format' },
  ];

  var BY_ID = {};
  var BY_LABEL = {};
  EVENT_NICHE_TAGS.forEach(function (t) {
    BY_ID[t.id] = t;
    BY_LABEL[t.label.toLocaleLowerCase('en-GB')] = t;
  });

  var ALIASES = {
    marketing: 'marketing',
    tech: 'tech',
    technology: 'tech',
    cybersecurity: 'tech',
    cyber: 'tech',
    'cyber security': 'tech',
    infosec: 'tech',
    'information security': 'tech',
    'ethical hacking': 'tech',
    property: 'property',
    prop: 'property',
    'real estate': 'property',
    'property & construction': 'property',
    construction: 'construction',
    'construction & property': 'construction',
    building: 'construction',
    hr: 'hr',
    recruitment: 'hr',
    finance: 'finance-legal',
    accountancy: 'finance-legal',
    accounting: 'finance-legal',
    'accountancy & finance': 'finance-legal',
    'finance & legal': 'finance-legal',
    legal: 'legal',
    law: 'legal',
    solicitor: 'legal',
    solicitors: 'legal',
    barrister: 'legal',
    barristers: 'legal',
    lawyer: 'legal',
    lawyers: 'legal',
    'law society': 'legal',
    aviation: 'aviation-aerospace',
    aerospace: 'aviation-aerospace',
    'aviation & aerospace': 'aviation-aerospace',
    'aerospace & aviation': 'aviation-aerospace',
    space: 'aviation-aerospace',
    hospitality: 'hospitality-food',
    food: 'hospitality-food',
    beverage: 'hospitality-food',
    beverages: 'hospitality-food',
    'food & beverage': 'hospitality-food',
    'food and beverage': 'hospitality-food',
    'f&b': 'hospitality-food',
    'f & b': 'hospitality-food',
    catering: 'hospitality-food',
    restaurant: 'hospitality-food',
    restaurants: 'hospitality-food',
    hotel: 'hospitality-food',
    hotels: 'hospitality-food',
    leisure: 'hospitality-food',
    'hospitality & food': 'hospitality-food',
    'food & hospitality': 'hospitality-food',
    'retail, hospitality & leisure': 'hospitality-food',
    'sports & golf': 'sports-golf',
    'golf & sport': 'sports-golf',
    'golf & sports': 'sports-golf',
    golf: 'sports-golf',
    sport: 'sports-golf',
    sports: 'sports-golf',
    'sports-hobbies': 'sports-golf',
    'sports / hobbies': 'sports-golf',
    'sports hobbies': 'sports-golf',
    padel: 'sports-golf',
    'women only': 'women-only',
    women: 'women-only',
    womens: 'women-only',
    'young professionals': 'young-professionals',
    'young professional': 'young-professionals',
    'early career': 'young-professionals',
    'early careers': 'young-professionals',
    'next gen': 'young-professionals',
    'next generation': 'young-professionals',
    'future leaders': 'young-professionals',
    graduates: 'young-professionals',
    'active & outdoor': 'active-outdoor',
    'active and outdoor': 'active-outdoor',
    netwalk: 'active-outdoor',
    netwalking: 'active-outdoor',
    'walk and talk': 'active-outdoor',
    'walk & talk': 'active-outdoor',
    hike: 'active-outdoor',
    hiking: 'active-outdoor',
    'run club': 'active-outdoor',
    yoga: 'active-outdoor',
    pilates: 'active-outdoor',
    sweatworking: 'active-outdoor',
  };

  function nicheTagById(id) {
    return BY_ID[String(id || '').trim().toLowerCase()] || null;
  }

  function nicheTagFromRaw(raw) {
    var trimmed = String(raw || '').trim();
    if (!trimmed) return null;
    var lower = trimmed.toLocaleLowerCase('en-GB');
    if (BY_LABEL[lower]) return BY_LABEL[lower];
    if (BY_ID[lower]) return BY_ID[lower];
    var aliasId = ALIASES[lower];
    if (aliasId) return BY_ID[aliasId] || null;
    return null;
  }

  function fillNicheTagSelect(selectEl, selectedId) {
    if (!selectEl) return;
    var current = String(selectedId || '').trim().toLowerCase();
    var html =
      '<option value="">Any niche</option>' +
      EVENT_NICHE_TAGS.map(function (t) {
        var sel = t.id === current ? ' selected' : '';
        return (
          '<option value="' +
          t.id.replace(/"/g, '&quot;') +
          '"' +
          sel +
          '>' +
          t.label.replace(/</g, '&lt;') +
          '</option>'
        );
      }).join('');
    selectEl.innerHTML = html;
  }

  /** Autocomplete matches for the events search bar (city-style). */
  function searchEventNiches(query, limit) {
    var q = String(query || '').trim().toLocaleLowerCase('en-GB');
    var max = Math.max(1, Number(limit) || 6);
    if (!q || q.length < 2) return [];
    var scored = [];
    EVENT_NICHE_TAGS.forEach(function (t) {
      var label = String(t.label || '').toLocaleLowerCase('en-GB');
      var id = String(t.id || '').toLowerCase();
      var score = 0;
      if (label === q || id === q || ALIASES[q] === id) score = 100;
      else if (label.indexOf(q) === 0 || id.indexOf(q) === 0) score = 80;
      else if (label.indexOf(q) !== -1 || id.indexOf(q) !== -1) score = 50;
      else if (q.indexOf('propert') === 0 && id === 'property') score = 90;
      else if ((q === 'prop' || q.indexOf('prop') === 0) && id === 'property' && q.length <= 7) score = 85;
      else if ((q === 'women' || q === 'woman') && id === 'women-only') score = 85;
      else if ((q.indexOf('young') === 0 || q === 'yp' || q.indexOf('graduate') === 0) && id === 'young-professionals') score = 85;
      else if (
        (q.indexOf('hospital') === 0 ||
          q.indexOf('food') === 0 ||
          q.indexOf('beverage') === 0 ||
          q === 'f&b' ||
          q === 'catering' ||
          q.indexOf('hotel') === 0 ||
          q.indexOf('restaurant') === 0) &&
        id === 'hospitality-food'
      ) {
        score = 85;
      } else if (
        (q.indexOf('golf') === 0 ||
          q === 'sport' ||
          q === 'sports' ||
          q.indexOf('padel') === 0) &&
        id === 'sports-golf'
      ) {
        score = 85;
      } else if (
        (q.indexOf('netwalk') === 0 ||
          q.indexOf('hik') === 0 ||
          q.indexOf('walk') === 0 ||
          q.indexOf('yoga') === 0 ||
          q.indexOf('pilates') === 0 ||
          q.indexOf('outdoor') === 0) &&
        id === 'active-outdoor'
      ) {
        score = 85;
      } else if ((q.indexOf('construct') === 0 || q === 'building') && id === 'construction') {
        score = 85;
      } else if (
        (q.indexOf('cyber') === 0 || q === 'infosec' || q.indexOf('hacking') !== -1) &&
        id === 'tech'
      ) {
        score = 85;
      } else if (
        (q === 'legal' ||
          q === 'law' ||
          q.indexOf('solicitor') === 0 ||
          q.indexOf('barrister') === 0 ||
          q.indexOf('lawyer') === 0) &&
        id === 'legal'
      ) {
        score = 90;
      } else if ((q.indexOf('financ') === 0 || q.indexOf('account') === 0) && id === 'finance-legal') {
        score = 85;
      }
      if (score > 0) {
        scored.push({
          kind: 'niche',
          id: t.id,
          name: t.label,
          nicheKind: t.kind,
          score: score,
        });
      }
    });
    scored.sort(function (a, b) {
      return b.score - a.score || a.name.localeCompare(b.name);
    });
    return scored.slice(0, max);
  }

  global.HubEventNicheTags = {
    EVENT_NICHE_TAGS: EVENT_NICHE_TAGS,
    nicheTagById: nicheTagById,
    nicheTagFromRaw: nicheTagFromRaw,
    fillNicheTagSelect: fillNicheTagSelect,
    searchEventNiches: searchEventNiches,
  };
})(typeof window !== 'undefined' ? window : globalThis);
