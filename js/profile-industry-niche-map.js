/**
 * Map hub profile industries (account creation) → event niche tag ids for quiz matching.
 * Keep in sync with api/_lib/profile-industry-niche-map.js.
 */
(function (global) {
  var PROFILE_INDUSTRY_TO_NICHE_ID = {
    'Accountancy & Finance': 'finance-legal',
    'Banking & Insurance': 'finance-legal',
    Legal: 'finance-legal',
    'Marketing, PR & Media': 'marketing',
    'IT, Software & Technology': 'tech',
    'Property & Real Estate': 'property',
    'Construction & Trades': 'property',
    'Recruitment & HR': 'hr',
  };

  function normalizeIndustry(raw) {
    if (global.HubProfileIndustries && global.HubProfileIndustries.normalizeIndustry) {
      return global.HubProfileIndustries.normalizeIndustry(raw);
    }
    return String(raw || '').trim();
  }

  function nicheTagFromRaw(raw) {
    if (global.HubEventNicheTags && global.HubEventNicheTags.nicheTagFromRaw) {
      return global.HubEventNicheTags.nicheTagFromRaw(raw);
    }
    return null;
  }

  function nicheTagById(id) {
    if (global.HubEventNicheTags && global.HubEventNicheTags.nicheTagById) {
      return global.HubEventNicheTags.nicheTagById(id);
    }
    return null;
  }

  function profileIndustryToNicheIds(raw) {
    var normalized = normalizeIndustry(raw);
    if (!normalized) return [];
    var lower = normalized.toLocaleLowerCase('en-GB');
    if (lower === 'other') return [];

    var direct = PROFILE_INDUSTRY_TO_NICHE_ID[normalized];
    if (direct) {
      if (!global.HubEventNicheTags || nicheTagById(direct)) return [direct];
    }

    var fromRaw = nicheTagFromRaw(normalized);
    if (fromRaw && fromRaw.kind === 'industry') return [fromRaw.id];

    return [];
  }

  global.HubProfileIndustryNicheMap = {
    PROFILE_INDUSTRY_TO_NICHE_ID: PROFILE_INDUSTRY_TO_NICHE_ID,
    profileIndustryToNicheIds: profileIndustryToNicheIds,
  };
})(typeof window !== 'undefined' ? window : globalThis);
