/**
 * Curated UK networking region directory — browser allow-list (cities + counties).
 * Keep in sync with api/_lib/networking-regions.js and api/_lib/networking-county-sectors.js.
 */
(function (global) {
  var REGIONS = {
    'central-london': { name: 'Central London', location: 'Central London', areaType: 'London area' },
    'north-london': { name: 'North London', location: 'North London', areaType: 'London area' },
    'south-london': { name: 'South London', location: 'South London', areaType: 'London area' },
    'east-london': { name: 'East London', location: 'East London', areaType: 'London area' },
    'west-london': { name: 'West London', location: 'West London', areaType: 'London area' },
    manchester: { name: 'Manchester', location: 'Manchester', areaType: 'city' },
    birmingham: { name: 'Birmingham', location: 'Birmingham', areaType: 'city' },
    glasgow: { name: 'Glasgow', location: 'Glasgow', areaType: 'city' },
    edinburgh: { name: 'Edinburgh', location: 'Edinburgh', areaType: 'city' },
    leeds: { name: 'Leeds', location: 'Leeds', areaType: 'city' },
    liverpool: { name: 'Liverpool', location: 'Liverpool', areaType: 'city' },
    newcastle: { name: 'Newcastle', location: 'Newcastle', areaType: 'city' },
    bristol: { name: 'Bristol', location: 'Bristol', areaType: 'city' },
    sheffield: { name: 'Sheffield', location: 'Sheffield', areaType: 'city' },
    nottingham: { name: 'Nottingham', location: 'Nottingham', areaType: 'city' },
    cardiff: { name: 'Cardiff', location: 'Cardiff', areaType: 'city' },
    brighton: { name: 'Brighton', location: 'Brighton', areaType: 'city' },
    cambridge: { name: 'Cambridge', location: 'Cambridge', areaType: 'city' },
    oxford: { name: 'Oxford', location: 'Oxford', areaType: 'city' },
    chester: { name: 'Chester', location: 'Chester', areaType: 'city' },
    belfast: { name: 'Belfast', location: 'Belfast', areaType: 'city' },
    reading: { name: 'Reading', location: 'Reading', areaType: 'city' },
    leicester: { name: 'Leicester', location: 'Leicester', areaType: 'city' },
    bournemouth: { name: 'Bournemouth', location: 'Bournemouth', areaType: 'city' },
    york: { name: 'York', location: 'York', areaType: 'city' },
    cheshire: { name: 'Cheshire', location: 'Cheshire', areaType: 'county', cities: ['chester'] },
    surrey: { name: 'Surrey', location: 'Surrey', areaType: 'county', cities: [] },
    kent: { name: 'Kent', location: 'Kent', areaType: 'county', cities: [] },
    hampshire: { name: 'Hampshire', location: 'Hampshire', areaType: 'county', cities: [] },
    lancashire: { name: 'Lancashire', location: 'Lancashire', areaType: 'county', cities: [] },
    essex: { name: 'Essex', location: 'Essex', areaType: 'county', cities: [] },
    hertfordshire: { name: 'Hertfordshire', location: 'Hertfordshire', areaType: 'county', cities: [] },
    berkshire: { name: 'Berkshire', location: 'Berkshire', areaType: 'county', cities: ['reading'] },
    oxfordshire: { name: 'Oxfordshire', location: 'Oxfordshire', areaType: 'county', cities: ['oxford'] },
    buckinghamshire: {
      name: 'Buckinghamshire',
      location: 'Buckinghamshire',
      areaType: 'county',
      cities: [],
    },
    cambridgeshire: {
      name: 'Cambridgeshire',
      location: 'Cambridgeshire',
      areaType: 'county',
      cities: ['cambridge'],
    },
    sussex: { name: 'Sussex', location: 'Sussex', areaType: 'county', cities: ['brighton'] },
    shropshire: { name: 'Shropshire', location: 'Shropshire', areaType: 'county', cities: [] },
    devon: { name: 'Devon', location: 'Devon', areaType: 'county', cities: [] },
    dorset: { name: 'Dorset', location: 'Dorset', areaType: 'county', cities: ['bournemouth'] },
    norfolk: { name: 'Norfolk', location: 'Norfolk', areaType: 'county', cities: [] },
    suffolk: { name: 'Suffolk', location: 'Suffolk', areaType: 'county', cities: [] },
    staffordshire: { name: 'Staffordshire', location: 'Staffordshire', areaType: 'county', cities: [] },
    warwickshire: { name: 'Warwickshire', location: 'Warwickshire', areaType: 'county', cities: [] },
    yorkshire: {
      name: 'Yorkshire',
      location: 'Yorkshire',
      areaType: 'county',
      cities: ['leeds', 'sheffield', 'york'],
    },
  };

  var ALIASES = {
    london: 'central-london',
    hants: 'hampshire',
    lancs: 'lancashire',
    herts: 'hertfordshire',
    berks: 'berkshire',
    oxon: 'oxfordshire',
    bucks: 'buckinghamshire',
    cambs: 'cambridgeshire',
    'east sussex': 'sussex',
    'west sussex': 'sussex',
    salop: 'shropshire',
    staffs: 'staffordshire',
    warks: 'warwickshire',
    'north yorkshire': 'yorkshire',
    'south yorkshire': 'yorkshire',
    'east yorkshire': 'yorkshire',
    'west yorkshire': 'yorkshire',
    'east riding': 'yorkshire',
  };

  // Keep in sync with api/_lib/networking-city-counties.js
  var CITY_NEARBY_COUNTIES = {
    manchester: ['lancashire', 'cheshire'],
    birmingham: ['warwickshire', 'staffordshire'],
    leeds: ['yorkshire'],
    sheffield: ['yorkshire'],
    york: ['yorkshire'],
    liverpool: ['lancashire', 'cheshire'],
    brighton: ['sussex'],
    cambridge: ['cambridgeshire'],
    oxford: ['oxfordshire'],
    chester: ['cheshire'],
    reading: ['berkshire'],
    bournemouth: ['dorset'],
  };

  function nearbyCountiesForCity(slug) {
    var key = normalize(slug);
    var list = CITY_NEARBY_COUNTIES[key];
    if (!list || !list.length) return [];
    return list
      .map(function (countySlug) {
        var region = getRegion(countySlug);
        if (!region) return null;
        return {
          slug: countySlug,
          name: region.name,
          path: regionPath(countySlug),
        };
      })
      .filter(Boolean);
  }

  function normalize(raw) {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
  }

  function getRegion(slug) {
    var key = normalize(slug);
    return REGIONS[key] || null;
  }

  function isCounty(slug) {
    var region = getRegion(slug);
    return Boolean(region && region.areaType === 'county');
  }

  /** Strip “networking events” etc so “manchester networking” resolves to Manchester. */
  function stripPlaceQueryNoise(raw) {
    return normalize(raw)
      .replace(/\b(business\s+)?networking(\s+events?)?\b/g, ' ')
      .replace(/\b(events?|hub|directory|groups?|meetings?)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function resolveSlug(query) {
    var q = normalize(query);
    if (!q) return '';

    if (ALIASES[q]) return ALIASES[q];

    var slug;
    var countyMatch = '';
    for (slug in REGIONS) {
      if (!Object.prototype.hasOwnProperty.call(REGIONS, slug)) continue;
      if (normalize(REGIONS[slug].name) === q) {
        if (REGIONS[slug].areaType === 'county') countyMatch = slug;
        else return slug;
      }
    }
    if (countyMatch) return countyMatch;

    // Prefer longer names so "Cheshire" does not resolve via a shorter city substring.
    var names = [];
    for (slug in REGIONS) {
      if (!Object.prototype.hasOwnProperty.call(REGIONS, slug)) continue;
      names.push({ slug: slug, name: normalize(REGIONS[slug].name) });
    }
    names.sort(function (a, b) {
      return b.name.length - a.name.length;
    });
    for (var i = 0; i < names.length; i++) {
      if (names[i].name === q) return names[i].slug;
    }

    var stripped = stripPlaceQueryNoise(q);
    if (stripped && stripped !== q) {
      if (ALIASES[stripped]) return ALIASES[stripped];
      for (var j = 0; j < names.length; j++) {
        if (names[j].name === stripped) return names[j].slug;
      }
    }
    return '';
  }

  function search(query, limit) {
    var q = normalize(query);
    if (!q || q.length < 2) return [];
    var stripped = stripPlaceQueryNoise(q);
    var needles = stripped && stripped !== q ? [q, stripped] : [q];

    var max = typeof limit === 'number' ? limit : 8;
    var matches = [];
    var seen = {};
    var slug;

    for (slug in REGIONS) {
      if (!Object.prototype.hasOwnProperty.call(REGIONS, slug)) continue;
      var region = REGIONS[slug];
      var name = normalize(region.name);
      var hit = false;
      for (var n = 0; n < needles.length; n++) {
        var needle = needles[n];
        // Avoid “manchester” matching “chester” via substring-in-query.
        if (name === needle || name.indexOf(needle) === 0 || name.indexOf(' ' + needle) !== -1) {
          hit = true;
          break;
        }
        if (needle.indexOf(name) === 0) {
          hit = true;
          break;
        }
      }
      if (hit && !seen[slug]) {
        seen[slug] = true;
        matches.push({
          slug: slug,
          name: region.name,
          areaType: region.areaType || 'city',
        });
      }
    }

    matches.sort(function (a, b) {
      var aName = normalize(a.name);
      var bName = normalize(b.name);
      if (aName === q && bName !== q) return -1;
      if (bName === q && aName !== q) return 1;
      if (aName.indexOf(q) === 0 && bName.indexOf(q) !== 0) return -1;
      if (bName.indexOf(q) === 0 && aName.indexOf(q) !== 0) return 1;
      // Prefer cities slightly over counties when scores are equal.
      if (a.areaType === 'county' && b.areaType !== 'county') return 1;
      if (b.areaType === 'county' && a.areaType !== 'county') return -1;
      return a.name.localeCompare(b.name);
    });

    return matches.slice(0, max);
  }

  function regionPath(slug) {
    return '/networking/' + encodeURIComponent(String(slug || '').trim());
  }

  global.HUB_NETWORKING_REGIONS = REGIONS;
  global.HUB_resolveNetworkingRegionSlug = resolveSlug;
  global.HUB_searchNetworkingRegions = search;
  global.HUB_networkingRegionPath = regionPath;
  global.HUB_getNetworkingRegion = getRegion;
  global.HUB_isNetworkingCounty = isCounty;
  global.HUB_nearbyCountiesForCity = nearbyCountiesForCity;
})(typeof window !== 'undefined' ? window : globalThis);

/**
 * Dynamic "Near you" chip on events browse — links to nearest /networking/:slug.
 */
(function () {
  var CHIP_ID = 'home-location-chip-near-you';
  var resolvedSlug = '';

  function regionPath(slug) {
    return window.HUB_networkingRegionPath
      ? window.HUB_networkingRegionPath(slug)
      : '/networking/' + encodeURIComponent(String(slug || '').trim());
  }

  function regionLabel(slug) {
    if (window.HUB_getNetworkingRegion) {
      var meta = window.HUB_getNetworkingRegion(slug);
      if (meta && meta.name) return meta.name;
    }
    return String(slug || '')
      .replace(/-/g, ' ')
      .replace(/\b\w/g, function (c) {
        return c.toUpperCase();
      });
  }

  function slugFromText(text) {
    return window.hubNetworkingRegionSlugFromInput
      ? window.hubNetworkingRegionSlugFromInput(text)
      : '';
  }

  function nearestSlugFromCoords(lat, lng) {
    return fetch(
      'https://api.postcodes.io/postcodes?lon=' +
        encodeURIComponent(lng) +
        '&lat=' +
        encodeURIComponent(lat) +
        '&limit=1'
    )
      .then(function (res) {
        return res.json();
      })
      .then(function (data) {
        if (data.status !== 200 || !data.result || !data.result.length) return '';
        var row = data.result[0];
        return slugFromText(row.postcode || row.outcode || '');
      })
      .catch(function () {
        return '';
      });
  }

  function ensureChip() {
    var directory = document.getElementById('networking-location-directory');
    if (!directory || directory.classList.contains('networking-location-directory--counties-only')) {
      return null;
    }
    var track = directory.querySelector('.home-locations-track:not(.home-locations-track--counties)');
    if (!track) return null;
    var chip = document.getElementById(CHIP_ID);
    if (chip) return chip;

    chip = document.createElement('a');
    chip.id = CHIP_ID;
    chip.className = 'home-location-chip home-location-chip--near-you';
    chip.setAttribute('role', 'listitem');
    chip.hidden = true;
    chip.innerHTML =
      '<span class="home-location-chip-icon" aria-hidden="true"></span>' +
      '<span class="home-location-chip-name home-location-chip-name--stacked">' +
      '<span class="home-location-chip-name-line home-location-chip-kicker">Near you</span>' +
      '<span class="home-location-chip-name-line home-location-chip-city" id="home-location-chip-near-you-city"></span>' +
      '</span>';

    var online = track.querySelector('.home-location-chip--online');
    if (online) {
      track.insertBefore(chip, online.nextSibling);
    } else {
      track.insertBefore(chip, track.firstChild);
    }
    return chip;
  }

  function showNearYouChip(slug) {
    if (!slug) return;
    if (window.hubRegionalLanding && window.hubRegionalLanding.slug === slug) return;
    if (window.HUB_getNetworkingRegion && !window.HUB_getNetworkingRegion(slug)) return;
    // Prefer city landings for near-you; counties are wider browse targets.
    if (window.HUB_isNetworkingCounty && window.HUB_isNetworkingCounty(slug)) return;

    var chip = ensureChip();
    if (!chip) return;

    var label = regionLabel(slug);
    resolvedSlug = slug;
    chip.href = regionPath(slug);
    chip.setAttribute('data-region', slug);
    chip.setAttribute('aria-label', 'Browse networking near you in ' + label);
    chip.setAttribute('title', label);

    var cityEl = chip.querySelector('#home-location-chip-near-you-city');
    if (cityEl) cityEl.textContent = label;

    chip.hidden = false;
    if (window.HUB_initLocationChipElement) window.HUB_initLocationChipElement(chip);
  }

  function hideNearYouChip() {
    var chip = document.getElementById(CHIP_ID);
    if (chip) chip.hidden = true;
    resolvedSlug = '';
  }

  function applySlug(slug) {
    if (!slug || slug === resolvedSlug) return;
    showNearYouChip(slug);
  }

  function profileOutsideUk() {
    var code = String(window.hubProfileCountryCode || 'GB')
      .trim()
      .toUpperCase();
    return code !== 'GB' && code !== 'UK';
  }

  function rememberProfilePlace(profile) {
    if (window.HubProfileCountries && window.HubProfileCountries.rememberProfilePlace) {
      return window.HubProfileCountries.rememberProfilePlace(profile).location;
    }
    var loc = String((profile && profile.location) || '').trim();
    var code = String((profile && (profile.countryCode || profile.country)) || 'GB')
      .trim()
      .toUpperCase();
    window.hubProfileLocation = loc;
    window.hubProfileCountryCode = code === 'UK' ? 'GB' : code || 'GB';
    window.hubProfilePlaceLoaded = true;
    return loc;
  }

  function loadProfileLocationQuietly() {
    if (window.hubLoadProfileLocation) return window.hubLoadProfileLocation();
    if (window.hubProfilePlaceLoaded) return Promise.resolve(window.hubProfileLocation || '');
    if (typeof window.hubFetchProfile === 'function') {
      return window.hubFetchProfile().then(function (data) {
        if (data && data.ok && data.profile) return rememberProfilePlace(data.profile);
        return '';
      });
    }
    if (typeof window.hubFetchSession !== 'function') return Promise.resolve('');
    return window
      .hubFetchSession()
      .then(function (session) {
        if (!session || !session.ok) return '';
        return fetch('/api/auth/profile', { credentials: 'include' })
          .then(function (res) {
            return res.json();
          })
          .then(function (data) {
            if (data && data.ok && data.profile) return rememberProfilePlace(data.profile);
            return '';
          });
      })
      .catch(function () {
        return '';
      });
  }

  /** Only read GPS when the browser already granted permission — never auto-prompt. */
  function readGrantedGeolocation() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      return Promise.resolve(null);
    }
    function getPosition() {
      return new Promise(function (resolve) {
        navigator.geolocation.getCurrentPosition(
          function (pos) {
            resolve([pos.coords.latitude, pos.coords.longitude]);
          },
          function () {
            resolve(null);
          },
          { maximumAge: 600000, timeout: 8000, enableHighAccuracy: false }
        );
      });
    }
    if (!navigator.permissions || !navigator.permissions.query) {
      return Promise.resolve(null);
    }
    return navigator.permissions
      .query({ name: 'geolocation' })
      .then(function (status) {
        if (!status || status.state !== 'granted') return null;
        return getPosition();
      })
      .catch(function () {
        return null;
      });
  }

  function initNearYouChip() {
    if (window.hubRegionalLanding && window.hubRegionalLanding.slug) {
      hideNearYouChip();
      return;
    }

    function fromProfile() {
      loadProfileLocationQuietly().then(function (loc) {
        if (profileOutsideUk()) return;
        var slug = slugFromText(loc);
        if (slug) applySlug(slug);
      });
    }

    function fromCoords(lat, lng) {
      nearestSlugFromCoords(lat, lng).then(function (slug) {
        if (slug) applySlug(slug);
        else fromProfile();
      });
    }

    if (window.hubUserCoords && window.hubUserCoords.length === 2) {
      fromCoords(window.hubUserCoords[0], window.hubUserCoords[1]);
      return;
    }

    // Prefer account location over GPS. Never call getCurrentPosition while
    // permission is "prompt" — that was firing a location popup on every visit/login.
    loadProfileLocationQuietly().then(function (loc) {
      if (profileOutsideUk()) {
        return readGrantedGeolocation().then(function (coords) {
          if (coords && coords.length === 2) fromCoords(coords[0], coords[1]);
        });
      }
      var slug = slugFromText(loc);
      if (slug) {
        applySlug(slug);
        return;
      }
      return readGrantedGeolocation().then(function (coords) {
        if (coords && coords.length === 2) fromCoords(coords[0], coords[1]);
      });
    });
  }

  window.HUB_refreshNearYouChip = initNearYouChip;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initNearYouChip);
  } else {
    initNearYouChip();
  }
})();
