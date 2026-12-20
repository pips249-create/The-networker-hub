/**
 * Kick off the default /events/ listings request before the long deferred
 * script chain finishes parsing — shaves ~0.5–1s off first paint of cards.
 * Consumed by events-browse-api.js when the first fetch matches.
 */
(function () {
  try {
    if (typeof fetch !== 'function') return;
    var path = String(location.pathname || '');
    if (!/\/events\/?$/i.test(path) && path.indexOf('/events/') === -1) return;
    // Only plain /events/ — city hubs and filtered URLs gather different params.
    if (!/^\/events\/?$/i.test(path)) return;
    var search = String(location.search || '');
    if (search && search.length > 1) {
      var qs = new URLSearchParams(search);
      // Allow empty or only tracking params; skip real browse filters.
      var skipKeys = [
        'q',
        'location',
        'types',
        'type',
        'format',
        'mode',
        'niche',
        'dateFrom',
        'dateTo',
        'free',
        'sort',
        'page',
        'lat',
        'lng',
        'outcodes',
      ];
      for (var i = 0; i < skipKeys.length; i++) {
        var v = qs.get(skipKeys[i]);
        if (v != null && String(v).trim() !== '') return;
      }
    }

    var key = 'hub_browse_sort_seed';
    var seed = null;
    try {
      seed = sessionStorage.getItem(key);
      if (!seed) {
        seed = String(Date.now()) + '_' + Math.random().toString(36).slice(2, 10);
        sessionStorage.setItem(key, seed);
      }
    } catch (e) {
      seed = String(Date.now());
    }

    var params = new URLSearchParams({
      page: '1',
      limit: '12',
      meta: '1',
      sort: 'recommended',
      inPerson: '1',
      online: '1',
      free: '0',
      fiveStars: '0',
      sortSeed: seed,
    });
    var url = '/api/hub-listings?' + params.toString();
    var promise = fetch(url, { credentials: 'same-origin' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    });

    window.__hubBrowsePrefetch = {
      url: url,
      promise: promise,
      startedAt: Date.now(),
    };
  } catch (err) {
    /* ignore — browse scripts will fetch normally */
  }
})();
