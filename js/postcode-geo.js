/**
 * UK postcode geocoding via postcodes.io (cached).
 */
(function () {
  var cache = Object.create(null);
  var UK_POSTCODE_RE = /\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/i;

  function normalizePostcode(pc) {
    return String(pc || '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, ' ');
  }

  function extractPostcode(ev) {
    if (ev.postcode) return normalizePostcode(ev.postcode);
    var hay = [ev.location, ev.venue].filter(Boolean).join(' ');
    var m = hay.match(UK_POSTCODE_RE);
    return m ? normalizePostcode(m[1]) : '';
  }

  function haversineMiles(lat1, lon1, lat2, lon2) {
    var R = 3958.8;
    var dLat = ((lat2 - lat1) * Math.PI) / 180;
    var dLon = ((lon2 - lon1) * Math.PI) / 180;
    var a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  window.hubExtractPostcode = extractPostcode;

  window.hubGeocodePostcode = function (pc) {
    var key = normalizePostcode(pc);
    if (!key) return Promise.resolve(null);
    if (cache[key] !== undefined) return Promise.resolve(cache[key]);

    return fetch(
      'https://api.postcodes.io/postcodes/' + encodeURIComponent(key.replace(/\s/g, ''))
    )
      .then(function (res) {
        return res.json();
      })
      .then(function (data) {
        if (data.status === 200 && data.result) {
          var coords = [data.result.latitude, data.result.longitude];
          cache[key] = coords;
          return coords;
        }
        return fetch(
          'https://api.postcodes.io/postcodes/' + encodeURIComponent(key)
        )
          .then(function (r) {
            return r.json();
          })
          .then(function (d2) {
            if (d2.status === 200 && d2.result) {
              var c2 = [d2.result.latitude, d2.result.longitude];
              cache[key] = c2;
              return c2;
            }
            cache[key] = null;
            return null;
          });
      })
      .catch(function () {
        cache[key] = null;
        return null;
      });
  };

  function enrichEventCoords(events) {
    var list = events || [];
    var needed = [];
    list.forEach(function (ev) {
      if (ev.mapLat != null && ev.mapLng != null) return;
      if (Number.isFinite(ev.lat) && Number.isFinite(ev.lng)) {
        ev.mapLat = ev.lat;
        ev.mapLng = ev.lng;
        return;
      }
      var pc = extractPostcode(ev);
      if (pc) needed.push({ ev: ev, pc: pc });
    });

    var byPc = {};
    needed.forEach(function (item) {
      if (!byPc[item.pc]) byPc[item.pc] = [];
      byPc[item.pc].push(item.ev);
    });

    var postcodes = Object.keys(byPc);
    if (!postcodes.length) return Promise.resolve();

    var batches = [];
    for (var i = 0; i < postcodes.length; i += 100) {
      batches.push(postcodes.slice(i, i + 100));
    }

    return batches
      .reduce(function (chain, chunk) {
        return chain.then(function () {
          var uncached = chunk.filter(function (pc) {
            return cache[pc] === undefined;
          });
          if (!uncached.length) return;
          var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
          var timer = controller
            ? setTimeout(function () {
                controller.abort();
              }, 8000)
            : null;
          return fetch('https://api.postcodes.io/postcodes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ postcodes: uncached }),
            signal: controller ? controller.signal : undefined,
          })
            .then(function (res) {
              if (timer) clearTimeout(timer);
              return res.json();
            })
            .then(function (data) {
              (data.result || []).forEach(function (row) {
                var q = normalizePostcode(row.query || '');
                if (row.result) {
                  cache[q] = [row.result.latitude, row.result.longitude];
                } else {
                  cache[q] = null;
                }
              });
            })
            .catch(function () {
              if (timer) clearTimeout(timer);
              uncached.forEach(function (pc) {
                cache[pc] = null;
              });
            });
        });
      }, Promise.resolve())
      .then(function () {
        postcodes.forEach(function (pc) {
          var coords = cache[pc];
          if (!coords) return;
          byPc[pc].forEach(function (ev) {
            ev.mapLat = coords[0];
            ev.mapLng = coords[1];
          });
        });
      });
  }

  window.hubEnrichEventCoords = function (events, options) {
    options = options || {};
    var work = enrichEventCoords(events);
    if (options.noTimeout) return work;
    return Promise.race([
      work,
      new Promise(function (resolve) {
        setTimeout(resolve, 4000);
      }),
    ]);
  };

  window.hubDistanceMiles = haversineMiles;

  window.hubUserCoords = null;

  window.hubGeocodeUserPostcode = function (pc) {
    return window.hubGeocodePostcode(pc).then(function (coords) {
      window.hubUserCoords = coords;
      return coords;
    });
  };

  var locationQueryCache = Object.create(null);

  var PLACE_GEO_FALLBACKS = {
    bridlington: [54.0844, -0.1932],
    scarborough: [54.2816, -0.4022],
    hull: [53.7446, -0.3326],
    'kingston upon hull': [53.7446, -0.3326],
    beverley: [53.8416, -0.4322],
    york: [53.962, -1.0837],
    leeds: [53.8007, -1.5503],
    whitby: [54.4858, -0.6136],
    filey: [54.2077, -0.2938],
    driffield: [54.0057, -0.4401],
    carlisle: [54.8926, -2.933],
    goole: [53.7048, -0.8745],
  };

  var PLACE_GEO_ALIASES = {
    hull: 'kingston upon hull',
    brum: 'birmingham',
    mcr: 'manchester',
  };

  function normalisePlaceGeoQuery(raw) {
    return String(raw || '')
      .split(',')[0]
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\s'.-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function pickBestPlaceRow(rows, query) {
    var needle = String(query || '').replace(/[^a-z0-9]+/g, '');
    if (!needle) return null;
    var typeRank = { city: 0, town: 1, 'suburban area': 2, village: 3, hamlet: 4 };
    var best = null;
    var bestScore = Infinity;
    (rows || []).forEach(function (row, index) {
      if (!row || row.latitude == null || row.longitude == null) return;
      var nameKey = String(row.name_1 || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '');
      if (!nameKey) return;
      var exact = nameKey === needle;
      var prefix = !exact && nameKey.indexOf(needle) === 0;
      if (!exact && !prefix) return;
      var type = String(row.local_type || '').toLowerCase();
      var score = (exact ? 0 : 20) + (typeRank[type] != null ? typeRank[type] : 5) * 2 + index * 0.01;
      if (score < bestScore) {
        bestScore = score;
        best = row;
      }
    });
    return best;
  }

  /** Geocode a postcode or town/city name (postcodes.io postcodes + places). */
  window.hubGeocodeLocationQuery = function (input) {
    var raw = String(input || '').trim();
    if (!raw) return Promise.resolve(null);
    if (locationQueryCache[raw] !== undefined) {
      return Promise.resolve(locationQueryCache[raw]);
    }

    function cacheAndReturn(coords) {
      locationQueryCache[raw] = coords;
      return coords;
    }

    return window.hubGeocodePostcode(raw).then(function (coords) {
      if (coords) return cacheAndReturn(coords);

      // Fuzzy postcode search (e.g. partial codes) — not town names.
      return fetch(
        'https://api.postcodes.io/postcodes?q=' + encodeURIComponent(raw) + '&limit=1'
      )
        .then(function (res) {
          return res.json();
        })
        .then(function (data) {
          if (data.status === 200 && data.result && data.result.length && data.result[0]) {
            var row = data.result[0];
            return cacheAndReturn([row.latitude, row.longitude]);
          }

          // Town / city names: Bridlington, Scarborough, Hull…
          var placeQ = normalisePlaceGeoQuery(raw);
          var aliased = PLACE_GEO_ALIASES[placeQ] || placeQ;
          if (aliased.length < 3) return cacheAndReturn(null);

          return fetch(
            'https://api.postcodes.io/places?q=' + encodeURIComponent(aliased) + '&limit=10'
          )
            .then(function (res2) {
              return res2.json();
            })
            .then(function (placeData) {
              var best = pickBestPlaceRow(placeData && placeData.result, aliased);
              if (best) return cacheAndReturn([Number(best.latitude), Number(best.longitude)]);
              var fallback = PLACE_GEO_FALLBACKS[aliased] || PLACE_GEO_FALLBACKS[placeQ];
              return cacheAndReturn(fallback ? fallback.slice() : null);
            })
            .catch(function () {
              var fallback2 = PLACE_GEO_FALLBACKS[aliased] || PLACE_GEO_FALLBACKS[placeQ];
              return cacheAndReturn(fallback2 ? fallback2.slice() : null);
            });
        })
        .catch(function () {
          var placeQ2 = normalisePlaceGeoQuery(raw);
          var aliased2 = PLACE_GEO_ALIASES[placeQ2] || placeQ2;
          var fallback3 = PLACE_GEO_FALLBACKS[aliased2] || PLACE_GEO_FALLBACKS[placeQ2];
          return cacheAndReturn(fallback3 ? fallback3.slice() : null);
        });
    });
  };

  window.hubLocationFilterCoords = null;
  /** Location string the current hubLocationFilterCoords were resolved for. */
  window.hubLocationFilterCoordsQuery = '';

  var placeExpandCache = Object.create(null);

  /** Static town → county/region synonyms when the places API is slow or offline. */
  var PLACE_EXPAND_FALLBACKS = {
    ripon: ['north yorkshire', 'yorkshire', 'hg4'],
    harrogate: ['north yorkshire', 'yorkshire', 'hg1', 'hg2', 'hg3'],
    knaresborough: ['north yorkshire', 'yorkshire', 'hg5'],
    york: ['north yorkshire', 'yorkshire', 'yo1', 'yo10', 'yo24', 'yo31'],
    scarborough: ['north yorkshire', 'yorkshire', 'yo11', 'yo12'],
    bridlington: ['east yorkshire', 'yorkshire', 'yo15', 'yo16', 'scarborough'],
    filey: ['north yorkshire', 'yorkshire', 'yo14', 'scarborough'],
    driffield: ['east yorkshire', 'yorkshire', 'yo25'],
    hull: ['east yorkshire', 'yorkshire', 'hu1', 'hu2', 'hu3'],
    'kingston upon hull': ['east yorkshire', 'yorkshire', 'hu1', 'hu2', 'hu3'],
    whitby: ['north yorkshire', 'yorkshire', 'yo21', 'yo22'],
    selby: ['north yorkshire', 'yorkshire', 'yo8'],
    leeds: ['west yorkshire', 'yorkshire', 'ls1'],
    bradford: ['west yorkshire', 'yorkshire', 'bd1'],
    halifax: ['west yorkshire', 'yorkshire', 'hx1'],
    huddersfield: ['west yorkshire', 'yorkshire', 'hd1'],
    sheffield: ['south yorkshire', 'yorkshire', 's1'],
    doncaster: ['south yorkshire', 'yorkshire', 'dn1'],
    barnsley: ['south yorkshire', 'yorkshire', 's70'],
    manchester: ['greater manchester', 'north west'],
    liverpool: ['merseyside', 'north west'],
    newcastle: ['tyne and wear', 'north east'],
    durham: ['county durham', 'north east'],
  };

  function uniqueLowerTerms(list) {
    var out = [];
    var seen = Object.create(null);
    (list || []).forEach(function (term) {
      var t = String(term || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');
      if (!t || seen[t]) return;
      seen[t] = true;
      out.push(t);
    });
    return out;
  }

  /**
   * Expand a city/town query into related place terms (county, region, outcode)
   * so "Ripon" also matches listings labelled "North Yorkshire".
   */
  window.hubExpandLocationQueryTerms = function (input) {
    var raw = String(input || '').trim();
    if (!raw) return Promise.resolve([]);
    var key = raw.toLowerCase();
    if (placeExpandCache[key] !== undefined) {
      return Promise.resolve(placeExpandCache[key]);
    }

    var fallback = uniqueLowerTerms([key].concat(PLACE_EXPAND_FALLBACKS[key] || []));
    if (raw.length < 3) {
      placeExpandCache[key] = fallback;
      return Promise.resolve(fallback);
    }

    /* Seed cache with local synonyms so Ripon → North Yorkshire works immediately. */
    if (PLACE_EXPAND_FALLBACKS[key] && placeExpandCache[key] === undefined) {
      placeExpandCache[key] = fallback;
    }

    var pending = fetch('https://api.postcodes.io/places?q=' + encodeURIComponent(raw) + '&limit=5')
      .then(function (res) {
        return res.json();
      })
      .then(function (data) {
        var terms = [key];
        var rows = (data && data.result) || [];
        var needle = key.replace(/[^a-z0-9]+/g, '');
        rows.forEach(function (row) {
          if (!row) return;
          var name = String(row.name_1 || '')
            .trim()
            .toLowerCase();
          var nameKey = name.replace(/[^a-z0-9]+/g, '');
          /* Prefer exact / prefix matches so short queries do not expand via unrelated places. */
          if (nameKey && nameKey !== needle && nameKey.indexOf(needle) !== 0 && needle.indexOf(nameKey) !== 0) {
            return;
          }
          terms.push(name);
          terms.push(row.county_unitary);
          terms.push(row.district_borough);
          terms.push(row.region);
          terms.push(row.outcode);
        });
        var merged = uniqueLowerTerms(terms.concat(PLACE_EXPAND_FALLBACKS[key] || []));
        placeExpandCache[key] = merged;
        return merged;
      })
      .catch(function () {
        placeExpandCache[key] = fallback;
        return fallback;
      });

    if (placeExpandCache[key] !== undefined) {
      return Promise.resolve(placeExpandCache[key]);
    }
    return pending;
  };
})();
