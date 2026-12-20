/**
 * Score upcoming events against the events-page shortlist quiz answers.
 */
const { getSupabaseAdmin, isSupabaseConfigured } = require('./supabase');
const { fetchBrowseEventsPage, londonHourFromStartsAt } = require('./browse-events-query');
const { haversineMiles } = require('./uk-outcode');
const { nicheTagById, nicheTagFromRaw, EVENT_NICHE_TAGS } = require('./event-niche-tags');
const { normalizeIndustry } = require('./hub-profile-industries');
const { profileIndustryToNicheIds } = require('./profile-industry-niche-map');
const { eventPublicUrl, siteBase } = require('./hub-email-urls');

const DAY_IDS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const TIME_IDS = ['early-morning', 'morning', 'afternoon', 'evening'];
const BUDGET_IDS = ['free', 'under20', 'mid', 'premium'];
const FORMAT_IDS = ['in-person', 'online'];
const DISTANCE_IDS = ['near', 'short', 'medium', 'anywhere'];
const GOAL_IDS = ['connections', 'learn', 'both'];

/** Browse type_tab values that lean networking vs learning. */
const CONNECTION_TYPES = new Set(['meeting', 'events', 'exhibition', 'awards']);
const LEARN_TYPES = new Set(['workshop', 'seminar', 'masterclass', 'conference', 'webinar']);

const DISTANCE_MILES = {
  near: 10,
  short: 15,
  medium: 40,
  anywhere: null,
};

const MAX_RESULTS = 8;
const CANDIDATE_LIMIT = 48;

function uniqStrings(list, allowed) {
  const allow = allowed ? new Set(allowed) : null;
  const out = [];
  const seen = new Set();
  (Array.isArray(list) ? list : []).forEach((raw) => {
    const id = String(raw || '')
      .trim()
      .toLowerCase();
    if (!id || seen.has(id)) return;
    if (allow && !allow.has(id)) return;
    seen.add(id);
    out.push(id);
  });
  return out;
}

function normalizePreferences(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const days = uniqStrings(input.days, DAY_IDS);
  const times = uniqStrings(input.times || input.timeOfDay, TIME_IDS);
  const niches = uniqStrings(input.niches || input.industries);
  const budgets = uniqStrings(input.budgets || input.budget, BUDGET_IDS);
  const formats = uniqStrings(input.formats || input.format, FORMAT_IDS);
  const distances = uniqStrings(input.distances || input.distance, DISTANCE_IDS);
  const location = String(input.location || '')
    .trim()
    .slice(0, 120);
  let profileIndustry = normalizeIndustry(
    input.profileIndustry || input.profile_industry || input.businessSector || ''
  );
  if (profileIndustry.toLocaleLowerCase('en-GB') === 'other') profileIndustry = '';

  // Link account-creation industry → event niche tags for matching.
  const mappedFromProfile = profileIndustryToNicheIds(profileIndustry);
  const industryIds = [];
  const seenIndustry = new Set();
  function pushIndustryId(id) {
    const nicheId = String(id || '')
      .trim()
      .toLowerCase();
    if (!nicheId || seenIndustry.has(nicheId) || !nicheTagById(nicheId)) return;
    if (nicheTagById(nicheId).kind !== 'industry') return;
    seenIndustry.add(nicheId);
    industryIds.push(nicheId);
  }
  mappedFromProfile.forEach(pushIndustryId);
  niches.forEach((id) => {
    if (
      id === 'any' ||
      id === 'open' ||
      id === 'open-to-any' ||
      id === 'not-bothered' ||
      id === 'prefer-not' ||
      id === 'sports-hobbies' ||
      id === 'sports' ||
      id === 'women-only'
    ) {
      return;
    }
    // Niche id from client, or legacy/profile label left in niches.
    if (nicheTagById(id)) {
      pushIndustryId(id);
      return;
    }
    profileIndustryToNicheIds(id).forEach(pushIndustryId);
  });
  const mixRaw = String(input.industryMix || input.industry_mix || '')
    .trim()
    .toLowerCase();
  let industryMix =
    mixRaw === 'open' || mixRaw === 'specific' || mixRaw === 'both' ? mixRaw : '';
  if (!industryMix) {
    industryMix = industryIds.length || profileIndustry ? 'both' : 'open';
  }
  // Open events only — ignore industry for niche affinity.
  if (industryMix === 'open') {
    industryIds.length = 0;
    seenIndustry.clear();
    profileIndustry = '';
  }
  const openToAnyNiche = industryMix === 'open' || !industryIds.length;

  const wantsSportsHobby =
    niches.includes('sports-hobbies') ||
    niches.includes('sports') ||
    niches.includes('sports-golf') ||
    niches.includes('golf');
  const wantsWomenOnly = niches.includes('women-only');

  const nicheLabels = industryIds
    .map((id) => {
      const tag = nicheTagById(id);
      return tag ? tag.label : '';
    })
    .filter(Boolean);

  let preferredRadiusMi = null;
  let anywhere = distances.includes('anywhere') || !distances.length;
  if (!anywhere) {
    distances.forEach((id) => {
      const mi = DISTANCE_MILES[id];
      if (mi == null) return;
      preferredRadiusMi = preferredRadiusMi == null ? mi : Math.max(preferredRadiusMi, mi);
    });
    if (preferredRadiusMi == null) anywhere = true;
  }

  const wantsInPerson = !formats.length || formats.includes('in-person');
  const wantsOnline = !formats.length || formats.includes('online');

  const goals = uniqStrings(input.goals || input.goal, GOAL_IDS);
  const goal = goals[0] || 'both';

  const nicheIds = industryIds.slice();
  if (wantsSportsHobby && !nicheIds.includes('sports-hobbies')) nicheIds.push('sports-hobbies');
  if (wantsWomenOnly && !nicheIds.includes('women-only')) nicheIds.push('women-only');

  return {
    days,
    times,
    niches: nicheLabels,
    nicheIds,
    profileIndustry,
    openToAnyNiche,
    industryMix,
    wantsSportsHobby,
    wantsWomenOnly,
    budgets,
    formats,
    distances,
    location,
    preferredRadiusMi,
    anywhere,
    wantsInPerson,
    wantsOnline,
    goal,
  };
}

function eventTypeSlug(ev) {
  const raw = String(ev.typeTab || ev.type_tab || ev.eventType || ev.type || '')
    .trim()
    .toLowerCase();
  return raw || 'meeting';
}

function londonWeekdayId(startsAt) {
  if (!startsAt) return null;
  const d = new Date(startsAt);
  if (Number.isNaN(d.getTime())) return null;
  try {
    const weekday = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      weekday: 'short',
    }).format(d);
    const map = {
      Mon: 'mon',
      Tue: 'tue',
      Wed: 'wed',
      Thu: 'thu',
      Fri: 'fri',
      Sat: 'sat',
      Sun: 'sun',
    };
    return map[weekday] || null;
  } catch {
    return null;
  }
}

function timeBucketFromHour(hour) {
  if (!Number.isFinite(hour)) return null;
  // Early = before 8am (covers typical pre-7:30 breakfast starts).
  if (hour >= 5 && hour < 8) return 'early-morning';
  if (hour >= 8 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour <= 23) return 'evening';
  return null;
}

const SPORTS_HOBBY_RE =
  /\b(golf|padel|tennis|run(?:ning)?|trail|sport|hobby|hobbies|fitness|cycling|walk(?:ing)?|football|cricket|yoga|pickleball)\b/i;

/**
 * Exclusive / specialist-room language. Industry tag alone is NOT enough —
 * a Property-tagged mixer that’s open to all should still match “Not bothered”.
 */
const GATED_NICHE_SIGNALS = [
  {
    id: 'property',
    re: /\b(property\s+investor|property\s+investors|property\s+deal\s+network|\bpdn\b|landlord(?:s)?\b|buy[\s-]?to[\s-]?let|b2l\b|btl\b|real\s+estate\s+investor|for\s+property\s+investor|investors\s+only)\b/i,
  },
  {
    id: 'construction',
    re: /\b(for\s+construction\s+(?:professionals|only)|construction\s+(?:summit|expo|professionals\s+only)|builders?\s+only|contractors?\s+only)\b/i,
  },
  {
    id: 'sports-golf',
    re: /\b(golf\s+(?:networking|business\s+networking|day)|on[\s-]course\s+networking|for\s+golfers?\s+only|sports?\s+networking\s+only)\b/i,
  },
  {
    id: 'women-only',
    re: /\b(women[\s-]?only|women'?s\s+networking|ladies\s+networking|female\s+founders|women\s+in\s+business)\b/i,
  },
  {
    id: 'tech',
    re: /\b(saas\s+founders|tech\s+founders|startup\s+founders\s+only|for\s+founders\s+in\s+tech|developers?\s+only|cyber(?:\s|-)?security\s+(?:only|professionals)|for\s+(?:cisos?|infosec)|infosec\s+(?:only|professionals))\b/i,
  },
  {
    id: 'finance-legal',
    re: /\b(for\s+accountants|finance\s+professionals\s+only|accountancy\s+networking\s+only)\b/i,
  },
  {
    id: 'legal',
    re: /\b(for\s+(?:solicitors|lawyers|barristers)|legal\s+networking\s+only|law\s+society\s+(?:only|members))\b/i,
  },
  {
    id: 'aviation-aerospace',
    re: /\b(for\s+(?:aviation|aerospace)\s+(?:professionals|only)|aviation\s+networking\s+only|aerospace\s+(?:only|professionals\s+only))\b/i,
  },
  {
    id: 'hospitality-food',
    re: /\b(for\s+(?:hospitality|chefs?|hoteliers|restaurateurs)\s+(?:professionals|only)|hospitality\s+networking\s+only|food\s+(?:&|and)\s+beverage\s+(?:only|professionals)|f\s*&\s*b\s+(?:only|professionals))\b/i,
  },
  {
    id: 'hr',
    re: /\b(hr\s+(?:directors|leaders)\s+only|people\s+leaders\s+only|for\s+hr\s+professionals)\b/i,
  },
  {
    id: 'marketing',
    re: /\b(for\s+marketers\s+only|marketing\s+leaders\s+only|cm?os?\s+only)\b/i,
  },
];

const OPEN_TO_ALL_RE =
  /\b(open\s+to\s+all|all\s+welcome|everyone\s+welcome|all\s+industr(?:y|ies)|cross[\s-]industry|any\s+industry|open\s+networking|not\s+just\s+property)\b/i;

function eventTextHaystack(ev) {
  return [ev.title, ev.description, ev.summary, ev.industry, ev.eventType, ev.type, ev.search, ev.organiser]
    .map((v) => String(v || ''))
    .join('\n');
}

function looksLikeSportsHobby(ev) {
  return SPORTS_HOBBY_RE.test(eventTextHaystack(ev));
}

/** Soft affinity from industry field / niche tags — theme, not a closed door. */
function taggedNicheIds(ev) {
  const ids = new Set();
  const fromIndustry = nicheTagFromRaw(ev.industry);
  if (fromIndustry) ids.add(fromIndustry.id);

  const rawTags =
    ev.nicheTags ||
    ev.niche_tags ||
    ev.tags ||
    ev.industries ||
    [];
  if (Array.isArray(rawTags)) {
    rawTags.forEach((tag) => {
      const parsed = nicheTagFromRaw(tag);
      if (parsed) ids.add(parsed.id);
    });
  } else if (rawTags) {
    const parsed = nicheTagFromRaw(rawTags);
    if (parsed) ids.add(parsed.id);
  }
  return Array.from(ids);
}

/**
 * Hard gates: organiser audience_scope when set, else exclusive copy / audience tags.
 * Explicit “open to all” clears industry gates but not audience gates.
 */
function gatedNicheIds(ev) {
  const ids = new Set();
  const scope = String(ev.audienceScope || ev.audience_scope || '')
    .trim()
    .toLowerCase();

  // Organiser-set open networking wins over title/description inference.
  if (scope === 'open') {
    taggedNicheIds(ev).forEach((id) => {
      const tag = nicheTagById(id);
      if (tag && tag.kind === 'audience') ids.add(id);
    });
    return Array.from(ids);
  }

  // Organiser marked industry-focused: treat tagged industries as gated.
  if (scope === 'industry') {
    taggedNicheIds(ev).forEach((id) => ids.add(id));
  }

  const hay = eventTextHaystack(ev);
  GATED_NICHE_SIGNALS.forEach((signal) => {
    if (signal.re.test(hay)) ids.add(signal.id);
  });

  taggedNicheIds(ev).forEach((id) => {
    const tag = nicheTagById(id);
    if (tag && tag.kind === 'audience') ids.add(id);
  });

  if (scope !== 'industry' && OPEN_TO_ALL_RE.test(hay)) {
    Array.from(ids).forEach((id) => {
      const tag = nicheTagById(id);
      if (!tag || tag.kind !== 'audience') ids.delete(id);
    });
  }

  return Array.from(ids);
}

function priceBand(ev) {
  if (!ev) return 'enquire';
  if (ev.isMembersOnlyEvent || ev.priceKey === 'members_only') return 'members';
  if (ev.priceKey === 'enquire') return 'enquire';
  const n = Number(ev.priceNum);
  if (!Number.isFinite(n) || n <= 0 || ev.priceKey === 'free') return 'free';
  if (n <= 20) return 'under20';
  if (n <= 100) return 'mid';
  return 'premium';
}

function formatSlug(ev) {
  const raw = String(ev.formatSlug || ev.format || '')
    .trim()
    .toLowerCase();
  if (raw === 'online' || raw.indexOf('online') !== -1) return 'online';
  return 'in-person';
}

function selectedNicheIds(prefs) {
  return (prefs.nicheIds || []).filter(
    (id) =>
      id &&
      id !== 'sports-hobbies' &&
      id !== 'sports' &&
      id !== 'not-bothered'
  );
}

function industryMatches(ev, prefs) {
  const tagged = taggedNicheIds(ev);
  const gated = gatedNicheIds(ev);
  const affinity = Array.from(new Set(tagged.concat(gated)));
  const sportsHit = prefs.wantsSportsHobby && looksLikeSportsHobby(ev);
  const wanted = selectedNicheIds(prefs).filter((id) => id !== 'women-only');
  const nicheHit = wanted.some((id) => affinity.includes(id));
  const womenHit = prefs.wantsWomenOnly && gated.includes('women-only');
  const mix = prefs.industryMix || (prefs.openToAnyNiche ? 'open' : 'both');

  if (sportsHit) return { ok: true, soft: false };
  if (womenHit) return { ok: true, soft: false };

  // Women-only rooms stay out unless that extra was ticked.
  if (gated.includes('women-only') && !prefs.wantsWomenOnly) {
    return { ok: false, soft: false, reason: 'niche_women_only', exclude: true };
  }

  // Specialist / gated rooms (e.g. property-investor groups).
  if (gated.length) {
    if (mix === 'open') {
      return { ok: false, soft: false, reason: nicheSpecificReason(gated), exclude: true };
    }
    if (nicheHit) return { ok: true, soft: false };
    if (!wanted.length) {
      return { ok: false, soft: false, reason: nicheSpecificReason(gated), exclude: true };
    }
    return { ok: false, soft: false, reason: nicheSpecificReason(gated) };
  }

  // Industry-focused only: skip plain open networking.
  if (mix === 'specific') {
    if (nicheHit) return { ok: true, soft: false };
    return { ok: false, soft: false, reason: 'not_industry_specific', exclude: true };
  }

  // Open networking only, or both: untagged / open events are fine.
  if (mix === 'open' || mix === 'both' || prefs.openToAnyNiche) {
    if (nicheHit) return { ok: true, soft: false };
    return { ok: true, soft: false };
  }

  if (nicheHit) return { ok: true, soft: false };
  if (tagged.length) return { ok: false, soft: true, reason: 'not_industry_specific' };
  return { ok: false, soft: true, reason: 'not_industry_specific' };
}

function nicheSpecificReason(ids) {
  if (ids.includes('property')) return 'niche_property';
  if (ids.includes('construction')) return 'niche_construction';
  if (ids.includes('sports-golf')) return 'niche_sports';
  if (ids.includes('women-only')) return 'niche_women_only';
  if (ids.includes('tech')) return 'niche_tech';
  if (ids.includes('legal')) return 'niche_legal';
  if (ids.includes('finance-legal')) return 'niche_finance';
  if (ids.includes('aviation-aerospace')) return 'niche_aviation';
  if (ids.includes('hospitality-food')) return 'niche_hospitality';
  if (ids.includes('hr')) return 'niche_hr';
  if (ids.includes('marketing')) return 'niche_marketing';
  return 'niche_specific';
}

function budgetMatches(ev, prefs) {
  if (!prefs.budgets.length) return { ok: true, soft: false };
  const band = priceBand(ev);
  if (band === 'enquire' || band === 'members') {
    return { ok: false, soft: true, reason: 'price_unclear' };
  }
  if (prefs.budgets.includes(band)) return { ok: true, soft: false };
  return { ok: false, soft: false, reason: 'outside_budget' };
}

function dayMatches(ev, prefs) {
  if (!prefs.days.length) return { ok: true, soft: false };
  const day = londonWeekdayId(ev.dateRaw || ev.starts_at || ev.nextDate);
  if (!day) return { ok: false, soft: true, reason: 'day_unclear' };
  if (prefs.days.includes(day)) return { ok: true, soft: false };
  return { ok: false, soft: false, reason: 'different_day' };
}

function timeMatches(ev, prefs) {
  if (!prefs.times.length) return { ok: true, soft: false };
  const hour = londonHourFromStartsAt(ev.dateRaw || ev.starts_at || ev.nextDate);
  const bucket = timeBucketFromHour(hour);
  if (!bucket) return { ok: false, soft: true, reason: 'time_unclear' };
  if (prefs.times.includes(bucket)) return { ok: true, soft: false };
  return { ok: false, soft: false, reason: 'different_time' };
}

function formatMatches(ev, prefs) {
  const fmt = formatSlug(ev);
  if (fmt === 'online') {
    return prefs.wantsOnline
      ? { ok: true, soft: false }
      : { ok: false, soft: false, reason: 'online_only' };
  }
  return prefs.wantsInPerson
    ? { ok: true, soft: false }
    : { ok: false, soft: false, reason: 'in_person_only' };
}

function goalMatches(ev, prefs) {
  if (!prefs.goal || prefs.goal === 'both') return { ok: true, soft: false };
  const type = eventTypeSlug(ev);
  if (prefs.goal === 'connections') {
    if (CONNECTION_TYPES.has(type)) return { ok: true, soft: false };
    if (LEARN_TYPES.has(type)) {
      return { ok: false, soft: true, reason: 'more_learning' };
    }
    return { ok: true, soft: false };
  }
  if (prefs.goal === 'learn') {
    if (LEARN_TYPES.has(type)) return { ok: true, soft: false };
    if (CONNECTION_TYPES.has(type)) {
      return { ok: false, soft: true, reason: 'more_networking' };
    }
    return { ok: true, soft: false };
  }
  return { ok: true, soft: false };
}

function distanceMatches(ev, prefs, origin) {
  if (prefs.anywhere || formatSlug(ev) === 'online') {
    return { ok: true, soft: false, miles: null };
  }
  if (!origin || !Number.isFinite(origin.lat) || !Number.isFinite(origin.lng)) {
    return { ok: true, soft: true, miles: null };
  }
  const lat = Number(ev.lat ?? ev.latitude);
  const lng = Number(ev.lng ?? ev.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, soft: true, reason: 'location_unclear', miles: null };
  }
  const miles = haversineMiles(origin.lat, origin.lng, lat, lng);
  const preferred = prefs.preferredRadiusMi;
  if (preferred == null || miles <= preferred) {
    return { ok: true, soft: false, miles };
  }
  return { ok: false, soft: false, reason: 'further_away', miles };
}

function reasonLabel(code) {
  const map = {
    not_industry_specific: 'Not tagged to your industry',
    different_industry: 'Different industry than you picked',
    niche_specific: 'Aimed at a specialist audience',
    niche_property: 'Aimed at property investors',
    niche_construction: 'Aimed at construction professionals',
    niche_sports: 'Aimed at golf / sports networking',
    niche_women_only: 'Women-only event',
    niche_tech: 'Aimed at a tech / founder audience',
    niche_finance: 'Aimed at finance professionals',
    niche_legal: 'Aimed at legal professionals',
    niche_hr: 'Aimed at HR / people leaders',
    niche_marketing: 'Aimed at marketers',
    niche_aviation: 'Aimed at aviation / aerospace professionals',
    niche_hospitality: 'Aimed at hospitality / food & beverage',
    outside_budget: 'Outside your budget',
    price_unclear: 'Price not listed yet (enquire)',
    different_day: 'Falls on a different day',
    day_unclear: 'Day unclear',
    different_time: 'Different time of day',
    time_unclear: 'Time unclear',
    online_only: 'Online — you asked for in person',
    in_person_only: 'In person — you asked for online',
    further_away: 'Further away than you asked',
    location_unclear: 'Location unclear',
    more_networking: 'More of a networking meeting than a learn session',
    more_learning: 'More of a workshop / seminar than open networking',
  };
  return map[code] || code;
}

function scoreEvent(ev, prefs, origin) {
  const checks = [
    goalMatches(ev, prefs),
    dayMatches(ev, prefs),
    timeMatches(ev, prefs),
    industryMatches(ev, prefs),
    budgetMatches(ev, prefs),
    formatMatches(ev, prefs),
    distanceMatches(ev, prefs, origin),
  ];

  // Specialist rooms (e.g. property-investor groups) stay out of open “anyone” shortlists.
  if (checks.some((check) => check && check.exclude)) return null;

  const hardMisses = [];
  const softMisses = [];
  checks.forEach((check) => {
    if (check.ok) return;
    if (check.soft) softMisses.push(check.reason);
    else hardMisses.push(check.reason);
  });

  let tier = 'exact';
  if (hardMisses.length === 0 && softMisses.length === 0) tier = 'exact';
  else if (hardMisses.length <= 1) tier = 'close';
  else if (hardMisses.length === 2) tier = 'stretch';
  else return null;

  const reasons = hardMisses.concat(softMisses).map(reasonLabel);
  const dist = checks[checks.length - 1];
  const score =
    (tier === 'exact' ? 300 : tier === 'close' ? 200 : 100) -
    hardMisses.length * 25 -
    softMisses.length * 8 -
    (dist && Number.isFinite(dist.miles) ? Math.min(40, dist.miles) : 0);

  return {
    tier,
    score,
    reasons,
    miles: dist && Number.isFinite(dist.miles) ? Math.round(dist.miles) : null,
  };
}

function shortDescription(ev) {
  const raw = String(ev.description || ev.summary || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return '';
  return raw.length > 140 ? raw.slice(0, 137) + '…' : raw;
}

function dateShortLabel(startsAt) {
  if (!startsAt) return '';
  const d = new Date(startsAt);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      day: 'numeric',
      month: 'short',
    }).format(d);
  } catch {
    return '';
  }
}

function normalizeTitleKey(title) {
  return String(title || '')
    .toLocaleLowerCase('en-GB')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 80);
}

/** One shortlist slot per recurring group / same organiser title. */
function quizSeriesKey(ev) {
  if (!ev) return '';
  const seriesGroupId = String(ev.seriesGroupId || ev.series_group_id || '').trim();
  if (seriesGroupId) return 'sg:' + seriesGroupId;
  const organiserId = String(
    ev.organiserId || ev.organiser_id || ev.organiserGroupId || ''
  ).trim();
  const titleKey = normalizeTitleKey(ev.title);
  if (organiserId && titleKey) return 'ot:' + organiserId + '\0' + titleKey;
  if (titleKey) {
    const city = String(ev.city || '')
      .toLocaleLowerCase('en-GB')
      .trim();
    return 'tc:' + titleKey + '\0' + city;
  }
  return 'id:' + String(ev.id || '');
}

function startsAtMs(ev) {
  const raw = ev && (ev.dateRaw || ev.starts_at || ev.nextDate);
  const ms = raw ? new Date(raw).getTime() : NaN;
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
}

function dedupeScoredBySeries(scored) {
  const bestByKey = new Map();
  (scored || []).forEach((row) => {
    const key = quizSeriesKey(row.ev) || 'id:' + String(row.ev && row.ev.id);
    const existing = bestByKey.get(key);
    if (!existing) {
      bestByKey.set(key, row);
      return;
    }
    // Prefer better tier/score; on a tie keep the soonest date (next meeting).
    if (row.result.score > existing.result.score) {
      bestByKey.set(key, row);
      return;
    }
    if (
      row.result.score === existing.result.score &&
      startsAtMs(row.ev) < startsAtMs(existing.ev)
    ) {
      bestByKey.set(key, row);
    }
  });
  return Array.from(bestByKey.values());
}

function publicMatchCard(ev, scored, siteUrl, { reveal }) {
  const starts = ev.dateRaw || ev.starts_at || ev.nextDate;
  const hour = londonHourFromStartsAt(starts);
  const seriesCount = Number(ev.seriesOccurrenceCount || 0);
  const base = {
    // Ids are safe in the teaser — unlock reuses them so we don’t rematch the catalogue.
    // Group/organiser and title stay locked until reveal (email unlock or signed-in).
    id: ev.id,
    tier: scored.tier,
    city: String(ev.city || ev.locationShort || '').trim() || 'UK',
    weekday: londonWeekdayId(starts),
    timeBucket: timeBucketFromHour(hour),
    dateShort: dateShortLabel(starts),
    format: formatSlug(ev),
    priceBand: priceBand(ev),
    reasons: scored.reasons,
    recurring: seriesCount > 1 || Boolean(ev.seriesGroupId || ev.series_group_id),
  };
  if (!reveal) return base;
  const image = String(ev.photo || ev.image_url || ev.photo_url || '').trim();
  return {
    ...base,
    organiser: String(ev.organiser || '').trim(),
    slug: ev.slug,
    title: ev.title,
    dateLine: ev.dateLine || ev.date || '',
    price: ev.price || '',
    url: eventPublicUrl(ev, siteUrl),
    miles: scored.miles,
    image: image || '',
    description: shortDescription(ev),
    industry: String(ev.industry || '').trim(),
  };
}

async function fetchCandidateEvents(prefs) {
  const query = {
    limit: CANDIDATE_LIMIT,
    page: 1,
    meta: '0',
    sort: 'date',
    inPerson: prefs.wantsInPerson ? '1' : '0',
    online: prefs.wantsOnline ? '1' : '0',
  };

  if (prefs.location && !prefs.anywhere) {
    query.location = prefs.location;
    // Fetch wider than preferred so "further away" close-matches can appear.
    const fetchRadius =
      prefs.preferredRadiusMi == null
        ? 50
        : Math.min(50, Math.max(prefs.preferredRadiusMi * 2, prefs.preferredRadiusMi + 15));
    query.radius = String(fetchRadius);
  } else if (prefs.location && prefs.anywhere) {
    query.location = prefs.location;
    query.radius = '50';
  }

  const sb = getSupabaseAdmin();
  const page = await fetchBrowseEventsPage(sb, query);
  return Array.isArray(page.events) ? page.events : [];
}

/** Fast unlock path — hydrate the teaser ids instead of browsing the catalogue again. */
async function fetchEventsByIds(ids) {
  const unique = [
    ...new Set(
      (Array.isArray(ids) ? ids : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    ),
  ].slice(0, MAX_RESULTS);
  if (!unique.length) return [];
  const sb = getSupabaseAdmin();
  const { BROWSE_VIEW } = require('./browse-events-query');
  const { eventsFromPublishedRows } = require('./supabase-events');
  const { data, error } = await sb.from(BROWSE_VIEW).select('*').in('id', unique);
  if (error) throw new Error(error.message || 'Could not load matched events.');
  const byId = new Map((data || []).map((row) => [String(row.id), row]));
  const ordered = unique.map((id) => byId.get(id)).filter(Boolean);
  if (!ordered.length) return [];
  // Quiz cards don’t need ranking snapshots — skip that extra round-trip.
  return eventsFromPublishedRows(sb, ordered, null, {
    browseList: true,
    skipRankings: true,
  });
}

function originFromEvents(events, prefs) {
  if (!prefs.location || prefs.anywhere) return null;
  // Browse already geofilters; approximate origin from nearest in-person pin if present.
  const pins = (events || []).filter(
    (ev) =>
      formatSlug(ev) !== 'online' &&
      Number.isFinite(Number(ev.lat)) &&
      Number.isFinite(Number(ev.lng))
  );
  if (!pins.length) return null;
  // Prefer using event distances relative to a centroid of nearby results.
  let lat = 0;
  let lng = 0;
  pins.slice(0, 12).forEach((ev) => {
    lat += Number(ev.lat);
    lng += Number(ev.lng);
  });
  const n = Math.min(12, pins.length);
  return { lat: lat / n, lng: lng / n };
}

async function resolveOrigin(prefs, events) {
  if (!prefs.location || prefs.anywhere) return null;
  try {
    const { geocodeUkLocation } = require('./postcode-geocode');
    const geo = await geocodeUkLocation(prefs.location);
    if (
      geo &&
      Number.isFinite(Number(geo.latitude)) &&
      Number.isFinite(Number(geo.longitude))
    ) {
      return { lat: Number(geo.latitude), lng: Number(geo.longitude) };
    }
  } catch {
    /* fall through */
  }
  return originFromEvents(events, prefs);
}

function summarize(matches) {
  const summary = { total: matches.length, exact: 0, close: 0, stretch: 0 };
  matches.forEach((m) => {
    if (m.tier === 'exact') summary.exact += 1;
    else if (m.tier === 'close') summary.close += 1;
    else if (m.tier === 'stretch') summary.stretch += 1;
  });
  return summary;
}

/**
 * @param {object} rawPrefs
 * @param {{ reveal?: boolean, matchIds?: string[] }} options
 */
async function runEventQuizMatch(rawPrefs, options = {}) {
  if (!isSupabaseConfigured()) {
    const err = new Error('Supabase is not configured.');
    err.code = 'not_configured';
    throw err;
  }

  const prefs = normalizePreferences(rawPrefs);
  // Location is optional — empty location is treated as UK-wide / anywhere.
  if (!prefs.location && !prefs.anywhere) {
    prefs.anywhere = true;
    prefs.preferredRadiusMi = null;
  }
  if (!prefs.wantsInPerson && !prefs.wantsOnline) {
    const err = new Error('Choose online, in person, or both.');
    err.code = 'format_required';
    throw err;
  }

  const matchIds = Array.isArray(options.matchIds) ? options.matchIds : [];
  const events =
    matchIds.length > 0 ? await fetchEventsByIds(matchIds) : await fetchCandidateEvents(prefs);
  // Hydrate-by-id unlock should stay fast — skip external geocode (centroid is enough).
  const origin = matchIds.length
    ? originFromEvents(events, prefs)
    : await resolveOrigin(prefs, events);
  const siteUrl = siteBase(process.env.SITE_URL);
  const reveal = options.reveal === true;

  let scored = [];
  events.forEach((ev) => {
    const result = scoreEvent(ev, prefs, origin);
    if (!result) return;
    scored.push({ ev, result });
  });

  // Never shortlist multiple dates of the same recurring group.
  scored = dedupeScoredBySeries(scored);

  if (matchIds.length) {
    // Keep the teaser order the guest already saw.
    const order = new Map(matchIds.map((id, i) => [String(id), i]));
    scored.sort((a, b) => {
      const ai = order.has(String(a.ev.id)) ? order.get(String(a.ev.id)) : 999;
      const bi = order.has(String(b.ev.id)) ? order.get(String(b.ev.id)) : 999;
      return ai - bi;
    });
  } else {
    scored.sort((a, b) => {
      const tierRank = { exact: 0, close: 1, stretch: 2 };
      const tr = (tierRank[a.result.tier] ?? 9) - (tierRank[b.result.tier] ?? 9);
      if (tr !== 0) return tr;
      return b.result.score - a.result.score;
    });
  }

  const top = scored
    .slice(0, MAX_RESULTS)
    .map((row) => publicMatchCard(row.ev, row.result, siteUrl, { reveal }));
  const summary = summarize(top);

  return {
    preferences: prefs,
    summary,
    matches: top,
  };
}

function quizNicheOptions() {
  return EVENT_NICHE_TAGS.filter((t) => t.kind === 'industry' || t.id === 'women-only').map((t) => ({
    id: t.id,
    label: t.label,
  }));
}

module.exports = {
  DAY_IDS,
  TIME_IDS,
  BUDGET_IDS,
  FORMAT_IDS,
  DISTANCE_IDS,
  DISTANCE_MILES,
  normalizePreferences,
  runEventQuizMatch,
  quizNicheOptions,
  reasonLabel,
};
