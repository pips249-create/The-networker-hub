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
    { id: 'women-only', label: 'Women only', kind: 'audience' },
  ];

  var BY_ID = {};
  var BY_LABEL = {};
  EVENT_NICHE_TAGS.forEach(function (t) {
    BY_ID[t.id] = t;
    BY_LABEL[t.label.toLocaleLowerCase('en-GB')] = t;
  });

  function nicheTagById(id) {
    return BY_ID[String(id || '').trim().toLowerCase()] || null;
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

  global.HubEventNicheTags = {
    EVENT_NICHE_TAGS: EVENT_NICHE_TAGS,
    nicheTagById: nicheTagById,
    fillNicheTagSelect: fillNicheTagSelect,
  };
})(typeof window !== 'undefined' ? window : globalThis);
