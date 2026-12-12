/**
 * Map hub profile industries (account creation) → event niche tag ids for quiz matching.
 * Keep in sync with js/profile-industry-niche-map.js.
 */
const { normalizeIndustry } = require('./hub-profile-industries');
const { nicheTagFromRaw, nicheTagById } = require('./event-niche-tags');

/** Canonical profile labels that have a dedicated event niche room. */
const PROFILE_INDUSTRY_TO_NICHE_ID = {
  'Accountancy & Finance': 'finance-legal',
  'Banking & Insurance': 'finance-legal',
  Legal: 'finance-legal',
  'Marketing, PR & Media': 'marketing',
  'IT, Software & Technology': 'tech',
  'Property & Real Estate': 'property',
  'Construction & Trades': 'property',
  'Recruitment & HR': 'hr',
};

function profileIndustryToNicheIds(raw) {
  const normalized = normalizeIndustry(raw);
  if (!normalized) return [];
  const lower = normalized.toLocaleLowerCase('en-GB');
  if (lower === 'other') return [];

  const direct = PROFILE_INDUSTRY_TO_NICHE_ID[normalized];
  if (direct && nicheTagById(direct)) return [direct];

  // Free-text / Other custom values (e.g. Aerospace) → niche aliases.
  const fromRaw = nicheTagFromRaw(normalized);
  if (fromRaw && fromRaw.kind === 'industry') return [fromRaw.id];

  return [];
}

module.exports = {
  PROFILE_INDUSTRY_TO_NICHE_ID,
  profileIndustryToNicheIds,
};
