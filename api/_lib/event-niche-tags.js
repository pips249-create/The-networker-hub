/**
 * Optional niche tags for events (industry + audience).
 * Sparse by design — most open networking stays untagged.
 * Keep in sync with js/event-niche-tags.js.
 */

const EVENT_NICHE_TAGS = [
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
  // How the event runs, not who it is for: never a quiz audience gate or industry page.
  { id: 'active-outdoor', label: 'Active & Outdoor', kind: 'format' },
];

const BY_ID = new Map(EVENT_NICHE_TAGS.map((t) => [t.id, t]));
const BY_LABEL = new Map(
  EVENT_NICHE_TAGS.map((t) => [t.label.toLocaleLowerCase('en-GB'), t])
);

const ALIASES = {
  marketing: 'marketing',
  'digital marketing': 'marketing',
  tech: 'tech',
  technology: 'tech',
  'it & tech': 'tech',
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
  'human resources': 'hr',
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
  "women's": 'women-only',
  "women's networking": 'women-only',
  'women-only': 'women-only',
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
  return BY_ID.get(String(id || '').trim().toLowerCase()) || null;
}

function nicheTagFromRaw(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const lower = trimmed.toLocaleLowerCase('en-GB');
  if (BY_LABEL.has(lower)) return BY_LABEL.get(lower);
  if (BY_ID.has(lower)) return BY_ID.get(lower);
  const aliasId = ALIASES[lower];
  if (aliasId) return BY_ID.get(aliasId) || null;
  return null;
}

/** @returns {string[]} canonical labels */
function normalizeEventNicheTags(raw) {
  const list = Array.isArray(raw) ? raw : raw != null && raw !== '' ? [raw] : [];
  const out = [];
  const seen = new Set();
  list.forEach((item) => {
    const tag = nicheTagFromRaw(item);
    if (!tag || seen.has(tag.label)) return;
    seen.add(tag.label);
    out.push(tag.label);
  });
  return out;
}

function nicheTagIdsFromLabels(labels) {
  return normalizeEventNicheTags(labels)
    .map((label) => {
      const tag = BY_LABEL.get(label.toLocaleLowerCase('en-GB'));
      return tag ? tag.id : '';
    })
    .filter(Boolean);
}

/** Match a free-text search token to a niche tag (for browse OR). */
function nicheTagMatchingSearchTerm(term) {
  const t = String(term || '').trim().toLocaleLowerCase('en-GB');
  if (!t || t.length < 2) return null;
  if (BY_LABEL.has(t)) return BY_LABEL.get(t);
  if (BY_ID.has(t)) return BY_ID.get(t);
  if (ALIASES[t]) return BY_ID.get(ALIASES[t]) || null;
  // Partial: "women" → Women only; "prop" → Property (alias); skip ambiguous stems
  if (t === 'women' || t === 'woman') return BY_ID.get('women-only');
  if (t.indexOf('young') === 0 || t === 'yp' || t === 'graduate') return BY_ID.get('young-professionals');
  if (t === 'prop' || t.indexOf('propert') === 0) return BY_ID.get('property');
  if (t.indexOf('aviation') === 0 || t.indexOf('aerospace') === 0 || t === 'space') {
    return BY_ID.get('aviation-aerospace');
  }
  if (
    t.indexOf('hospital') === 0 ||
    t.indexOf('food') === 0 ||
    t.indexOf('beverage') === 0 ||
    t === 'f&b' ||
    t.indexOf('cater') === 0 ||
    t.indexOf('hotel') === 0 ||
    t.indexOf('restaurant') === 0
  ) {
    return BY_ID.get('hospitality-food');
  }
  if (t.indexOf('golf') === 0 || t === 'sport' || t === 'sports' || t.indexOf('padel') === 0) {
    return BY_ID.get('sports-golf');
  }
  if (t.indexOf('netwalk') === 0 || t.indexOf('hik') === 0 || t === 'outdoor' || t === 'outdoors') {
    return BY_ID.get('active-outdoor');
  }
  if (t.indexOf('construct') === 0 || t === 'building') {
    return BY_ID.get('construction');
  }
  if (t.indexOf('cyber') === 0 || t === 'infosec' || t.indexOf('hacking') !== -1) {
    return BY_ID.get('tech');
  }
  if (
    t === 'legal' ||
    t === 'law' ||
    t.indexOf('solicitor') === 0 ||
    t.indexOf('barrister') === 0 ||
    t.indexOf('lawyer') === 0
  ) {
    return BY_ID.get('legal');
  }
  if (t.indexOf('financ') === 0 || t.indexOf('account') === 0) {
    return BY_ID.get('finance-legal');
  }
  return null;
}

module.exports = {
  EVENT_NICHE_TAGS,
  nicheTagById,
  nicheTagFromRaw,
  normalizeEventNicheTags,
  nicheTagIdsFromLabels,
  nicheTagMatchingSearchTerm,
};
