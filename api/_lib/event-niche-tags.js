/**
 * Optional niche tags for events (industry + audience).
 * Sparse by design — most open networking stays untagged.
 * Keep in sync with js/event-niche-tags.js.
 */

const EVENT_NICHE_TAGS = [
  { id: 'marketing', label: 'Marketing', kind: 'industry' },
  { id: 'tech', label: 'Tech', kind: 'industry' },
  { id: 'property', label: 'Property', kind: 'industry' },
  { id: 'hr', label: 'HR', kind: 'industry' },
  { id: 'finance-legal', label: 'Finance & Legal', kind: 'industry' },
  { id: 'aviation-aerospace', label: 'Aviation & Aerospace', kind: 'industry' },
  { id: 'women-only', label: 'Women only', kind: 'audience' },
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
  property: 'property',
  prop: 'property',
  'real estate': 'property',
  construction: 'property',
  'property & construction': 'property',
  hr: 'hr',
  'human resources': 'hr',
  recruitment: 'hr',
  finance: 'finance-legal',
  legal: 'finance-legal',
  'finance & legal': 'finance-legal',
  aviation: 'aviation-aerospace',
  aerospace: 'aviation-aerospace',
  'aviation & aerospace': 'aviation-aerospace',
  'aerospace & aviation': 'aviation-aerospace',
  space: 'aviation-aerospace',
  'women only': 'women-only',
  "women's": 'women-only',
  "women's networking": 'women-only',
  'women-only': 'women-only',
  womens: 'women-only',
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
  if (t === 'prop' || t.indexOf('propert') === 0) return BY_ID.get('property');
  if (t.indexOf('aviation') === 0 || t.indexOf('aerospace') === 0 || t === 'space') {
    return BY_ID.get('aviation-aerospace');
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
