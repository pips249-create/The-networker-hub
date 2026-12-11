/**
 * Optional niche tags for events (industry + audience).
 * Keep in sync with api/_lib/event-niche-tags.js.
 */
(function (global) {
  var EVENT_NICHE_TAGS = [
    { id: 'marketing', label: 'Marketing', kind: 'industry' },
    { id: 'tech', label: 'Tech', kind: 'industry' },
    { id: 'property', label: 'Property', kind: 'industry' },
    { id: 'hr', label: 'HR', kind: 'industry' },
    { id: 'finance-legal', label: 'Finance & Legal', kind: 'industry' },
    { id: 'aviation-aerospace', label: 'Aviation & Aerospace', kind: 'industry' },
    { id: 'women-only', label: 'Women only', kind: 'audience' },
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
    property: 'property',
    prop: 'property',
    'real estate': 'property',
    construction: 'property',
    hr: 'hr',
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
    women: 'women-only',
    womens: 'women-only',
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
