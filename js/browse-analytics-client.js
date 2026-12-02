/**
 * Shared anonymised browse search/filter logging (consent-gated).
 * Used by events, organisers, and opportunities browse pages.
 */
(function (global) {
  var ANALYTICS_PATH = '/api/browse-analytics';
  var lastLoggedSignature = '';
  var lastLoggedAt = 0;

  function hasAnalyticsConsent() {
    if (global.HubCookieConsent && typeof global.HubCookieConsent.hasAnalyticsConsent === 'function') {
      return global.HubCookieConsent.hasAnalyticsConsent();
    }
    return false;
  }

  function normalizeQueryForLog(raw) {
    var q = String(raw || '')
      .trim()
      .replace(/\s+/g, ' ');
    // Match server MIN_QUERY_CHARS — skip 1–2 letter keystroke noise.
    if (q.length > 0 && q.length < 3) return '';
    return q;
  }

  function logBrowseSearch(payload) {
    try {
      if (!hasAnalyticsConsent()) return;
      var body = payload && typeof payload === 'object' ? Object.assign({}, payload) : {};
      var source = String(body.source || 'events_browse').trim() || 'events_browse';
      body.q = normalizeQueryForLog(body.q || body.query || body.queryText || '');
      delete body.query;
      delete body.queryText;
      var resultCount = Number(body.resultCount) || 0;
      var hasOtherSignal =
        Boolean(body.location || body.locationText) ||
        Boolean(body.regionSlug || body.region) ||
        Boolean(body.types) ||
        body.inPerson === true ||
        body.inPerson === '1' ||
        body.online === true ||
        body.online === '1' ||
        body.free === true ||
        body.free === '1' ||
        body.fiveStars === true ||
        body.fiveStars === '1' ||
        Boolean(body.dateFrom || body.dateTo) ||
        Boolean(body.priceMin || body.priceMax) ||
        Boolean(body.tab && body.tab !== 'all') ||
        body.hasListings === true ||
        body.guestVisits === true ||
        Boolean(body.category) ||
        Boolean(body.invest && body.invest !== 'all') ||
        Boolean(body.commitment);
      if (!body.q && !hasOtherSignal) return;
      var signature =
        source +
        '|' +
        String(body.q || '') +
        '|' +
        String(body.location || '') +
        '|' +
        String(body.regionSlug || body.region || '') +
        '|' +
        String(body.types || '') +
        '|' +
        String(body.tab || '') +
        '|' +
        String(body.category || '') +
        '|' +
        String(body.invest || '') +
        '|' +
        String(body.commitment || '') +
        '|' +
        String(body.sort || '') +
        '|' +
        String(resultCount);
      var now = Date.now();
      if (signature === lastLoggedSignature && now - lastLoggedAt < 15000) return;
      lastLoggedSignature = signature;
      lastLoggedAt = now;

      fetch(ANALYTICS_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          Object.assign(
            {
              action: 'record_search',
              source: source,
              resultCount: resultCount,
            },
            body
          )
        ),
        keepalive: true,
      }).catch(function () {});
    } catch (e) {
      /* ignore analytics failures */
    }
  }

  global.HubBrowseAnalytics = {
    logSearch: logBrowseSearch,
    hasConsent: hasAnalyticsConsent,
  };
})(typeof window !== 'undefined' ? window : globalThis);
