/**
 * Switch between Events and Organisers browse on /events/.
 */
(function () {
  var heroBadge = document.getElementById('events-hero-badge');
  var heroTitle = document.getElementById('events-hero-heading');
  var heroOrganiserCta = document.getElementById('events-hero-organiser-cta');
  var organiserFootnote = document.getElementById('events-organiser-footnote');
  var heroSub = document.getElementById('events-hero-lede');
  var listingsHeader = document.getElementById('all-heading');
  var searchInput = document.getElementById('search');
  var searchLabel = document.querySelector('label[for="search"]');
  var sortSelect = document.getElementById('sort');
  var filterBar = document.querySelector('.events-filter-bar');
  var filterHeading = document.getElementById('events-filter-heading');
  var filterInboxHeading = document.getElementById('events-filter-inbox-heading');

  var copy = {
    events: {
      badge: 'Event discovery',
      title: 'Find your next <span class="accent">business event</span>',
      sub: 'Meetings, exhibitions, workshops &amp; more.<br>Filter by online/in person, date, location and price.',
      heading: 'All listings',
      filterTitle: 'Filter events',
      searchPlaceholder: 'Search events, keywords, cities…',
      searchLabel: 'Search events',
      filterLabel: 'Filter events',
    },
    organisers: {
      badge: 'Organiser directory',
      title:
        'Find your next <span class="accent">organisers</span>',
      sub:
        'Browse networking groups, exhibition hosts, conference organisers and more.<br>Filter by guest visits and listings, or sort by rating.',
      heading: 'All organisers',
      filterTitle: 'Filter organisers',
      searchPlaceholder: 'Search organisers or formats…',
      searchLabel: 'Search organisers',
      filterLabel: 'Filter organisers',
    },
  };

  function currentMode() {
    return document.body.classList.contains('browse-mode-organisers') ? 'organisers' : 'events';
  }

  var sortOptionCache = {
    date: null,
    priceAsc: null,
    priceDesc: null,
    listings: null,
    name: null,
  };

  function cacheSortOption(key, value, label) {
    if (sortOptionCache[key]) return sortOptionCache[key];
    var opt = sortSelect && sortSelect.querySelector('option[value="' + value + '"]');
    if (!opt) {
      opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
    }
    sortOptionCache[key] = opt;
    return opt;
  }

  function ensureOrganiserSortOptions() {
    if (!sortSelect) return;
    cacheSortOption('date', 'date', 'Soonest');
    cacheSortOption('priceAsc', 'price-asc', 'Price ascending');
    cacheSortOption('priceDesc', 'price-desc', 'Price descending');
    cacheSortOption('listings', 'listings', 'Most listings');
    cacheSortOption('name', 'name', 'Name A–Z');
  }

  function updateSortOptions(mode) {
    if (!sortSelect) return;
    ensureOrganiserSortOptions();

    var recommended = sortSelect.querySelector('option[value="recommended"]');

    /* iOS Safari ignores option[hidden] — detach unused options from the DOM */
    function setOptionInMode(opt, show, beforeNode) {
      if (!opt) return;
      if (show) {
        if (!opt.parentNode) {
          var anchor = beforeNode || recommended || null;
          if (anchor && anchor.parentNode === sortSelect) sortSelect.insertBefore(opt, anchor);
          else sortSelect.appendChild(opt);
        }
        opt.hidden = false;
        opt.disabled = false;
      } else if (opt.parentNode) {
        opt.parentNode.removeChild(opt);
      }
    }

    var insertBeforeRecommended = recommended || null;
    setOptionInMode(sortOptionCache.date, mode !== 'organisers', insertBeforeRecommended);
    setOptionInMode(sortOptionCache.priceAsc, mode !== 'organisers', insertBeforeRecommended);
    setOptionInMode(sortOptionCache.priceDesc, mode !== 'organisers', insertBeforeRecommended);
    setOptionInMode(sortOptionCache.listings, mode === 'organisers', insertBeforeRecommended);
    setOptionInMode(sortOptionCache.name, mode === 'organisers', insertBeforeRecommended);

    if (mode === 'organisers') {
      if (
        sortSelect.value === 'date' ||
        sortSelect.value === 'price' ||
        sortSelect.value === 'price-asc' ||
        sortSelect.value === 'price-desc'
      ) {
        sortSelect.value = 'recommended';
      }
    } else if (sortSelect.value === 'listings' || sortSelect.value === 'name') {
      sortSelect.value = 'recommended';
    }
  }

  function sponsorSlotForMode(mode) {
    return mode === 'organisers' ? 'organisers_sponsor_hub' : 'events_sponsor_hub';
  }

  function initSponsorHub(mode) {
    var hub = document.getElementById('sponsor-hub');
    var heroSlot = document.getElementById('hero-sponsor-slot');
    if (!hub || !heroSlot) return;
    if (hub.parentElement !== heroSlot) heroSlot.appendChild(hub);
    heroSlot.hidden = false;
    hub.classList.add('sponsor-hub--in-hero');
    hub.setAttribute('data-slot', sponsorSlotForMode(mode || currentMode()));
  }

  function reloadSponsorHub(mode) {
    initSponsorHub(mode);
    if (window.hubReloadSponsorBlock) {
      window.hubReloadSponsorBlock(sponsorSlotForMode(mode || currentMode()));
    }
  }

  function browseModeHref(mode) {
    try {
      var url = new URL(location.href);
      if (mode === 'organisers') url.searchParams.set('mode', 'organisers');
      else url.searchParams.delete('mode');
      url.hash = '';
      return url.pathname + url.search;
    } catch (e) {
      return mode === 'organisers' ? '/events/?mode=organisers' : '/events/';
    }
  }

  function syncBrowseToggles(mode) {
    document.querySelectorAll('[data-browse-mode]').forEach(function (el) {
      var elMode = el.getAttribute('data-browse-mode');
      var isActive = elMode === mode;
      el.classList.toggle('is-active', isActive);
      if (el.tagName === 'A') {
        if (elMode) el.setAttribute('href', browseModeHref(elMode));
        if (isActive) el.setAttribute('aria-current', 'page');
        else el.removeAttribute('aria-current');
      } else {
        el.setAttribute('aria-selected', isActive ? 'true' : 'false');
      }
    });
  }

  var organisersHubCtaHtml =
    'Want to be included in The Networker UK? <a href="/for-organisers" class="events-hub-cta-link">Find out more</a>';

  function syncOrganiserCta() {
    if (heroOrganiserCta) heroOrganiserCta.innerHTML = organisersHubCtaHtml;
    if (organiserFootnote) organiserFootnote.innerHTML = organisersHubCtaHtml;
  }

  function applyCopy(mode) {
    var c = copy[mode] || copy.events;
    var regional = window.hubRegionalLanding;
    if (regional && regional.name) {
      var now = new Date();
      var year = now.getMonth() >= 11 ? now.getFullYear() + 1 : now.getFullYear();
      if (heroBadge) heroBadge.textContent = 'Local networking directory';
      var eventQueryCity =
        regional.slug === 'glasgow' ||
        regional.slug === 'bristol' ||
        regional.slug === 'edinburgh' ||
        regional.slug === 'manchester';
      if (heroTitle) {
        if (eventQueryCity && mode !== 'organisers') {
          heroTitle.innerHTML = 'Business networking events in <span class="accent"></span>';
          var cityAccent = heroTitle.querySelector('.accent');
          if (cityAccent) cityAccent.textContent = regional.name;
        } else {
          heroTitle.innerHTML =
            'The best business networking events &amp; groups in <span class="accent"></span>';
          var accent = heroTitle.querySelector('.accent');
          // City name only in the hero — year belongs in the document title.
          if (accent) accent.textContent = regional.name;
        }
      }
      if (heroSub) {
        heroSub.innerHTML =
          mode === 'organisers'
            ? 'Discover organiser communities and networking groups across ' +
              regional.name +
              '.<br>Filter by city, format, guest visits, and rating.'
            : 'Discover upcoming meetings, workshops, conferences and local networking communities across ' +
              regional.name +
              '.<br>Filter by online/in person, date, location and price.';
      }
      if (listingsHeader) {
        // Same quiet headings as national browse — place name lives in the hero.
        listingsHeader.textContent = c.heading;
      }
      if (searchInput) searchInput.placeholder = c.searchPlaceholder;
      if (searchLabel) searchLabel.textContent = c.searchLabel;
      if (filterBar) filterBar.setAttribute('aria-label', c.filterLabel);
      if (filterHeading) filterHeading.textContent = c.filterTitle;
      if (filterInboxHeading) filterInboxHeading.textContent = c.filterTitle;
      document.title =
        regional.slug === 'glasgow' ||
        regional.slug === 'bristol' ||
        regional.slug === 'edinburgh'
          ? 'Business networking events in ' + regional.name + ' ' + year + ' | The Networker UK'
          : 'Business Networking Events in ' + regional.name + ' ' + year + ' – The Networker UK';
      initSponsorHub(mode);
      syncBrowseToggles(mode);
      syncOrganiserCta();
      if (window.hubSyncMobileFilterToggle) window.hubSyncMobileFilterToggle();
      return;
    }
    var nicheLanding = window.hubNicheLanding;
    if (nicheLanding && nicheLanding.name) {
      var nicheNow = new Date();
      var nicheYear = nicheNow.getMonth() >= 11 ? nicheNow.getFullYear() + 1 : nicheNow.getFullYear();
      if (heroBadge) heroBadge.textContent = 'UK industry networking directory';
      if (heroTitle) {
        heroTitle.innerHTML =
          mode === 'organisers'
            ? '<span class="accent"></span> networking groups'
            : '<span class="accent"></span> networking events';
        var nicheAccent = heroTitle.querySelector('.accent');
        if (nicheAccent) nicheAccent.textContent = nicheLanding.name;
      }
      if (heroSub) {
        var nicheLower = String(nicheLanding.name).toLowerCase();
        heroSub.innerHTML =
          mode === 'organisers'
            ? 'Discover ' + nicheLower + ' networking groups across the UK.<br>Filter by city, format, guest visits, and rating.'
            : 'Discover upcoming ' + nicheLower + ' networking events across the UK.<br>Filter by online/in person, date, location and price.';
      }
      if (listingsHeader) listingsHeader.textContent = c.heading;
      if (searchInput) searchInput.placeholder = c.searchPlaceholder;
      if (searchLabel) searchLabel.textContent = c.searchLabel;
      if (filterBar) filterBar.setAttribute('aria-label', c.filterLabel);
      if (filterHeading) filterHeading.textContent = c.filterTitle;
      if (filterInboxHeading) filterInboxHeading.textContent = c.filterTitle;
      document.title =
        (nicheLanding.heading || nicheLanding.name + ' networking events') +
        ' UK ' +
        nicheYear +
        ' | The Networker UK';
      initSponsorHub(mode);
      syncBrowseToggles(mode);
      syncOrganiserCta();
      if (window.hubSyncMobileFilterToggle) window.hubSyncMobileFilterToggle();
      return;
    }
    if (heroBadge) heroBadge.textContent = c.badge;
    if (heroTitle) heroTitle.innerHTML = c.title;
    if (heroSub) heroSub.innerHTML = c.sub;
    if (listingsHeader) listingsHeader.textContent = c.heading;
    if (searchInput) searchInput.placeholder = c.searchPlaceholder;
    if (searchLabel) searchLabel.textContent = c.searchLabel;
    if (filterBar) filterBar.setAttribute('aria-label', c.filterLabel);
    if (filterHeading) filterHeading.textContent = c.filterTitle;
    if (filterInboxHeading) filterInboxHeading.textContent = c.filterTitle;
    document.title =
      mode === 'organisers'
        ? 'Find networking groups – The Networker UK'
        : 'Find your next event – The Networker UK';
    initSponsorHub(mode);
    syncBrowseToggles(mode);
    syncOrganiserCta();
    if (window.hubSyncMobileFilterToggle) window.hubSyncMobileFilterToggle();
  }

  function syncCityLandingChrome(mode) {
    // /networking/:city shares this shell. Intro + FAQ are event-city SEO — hide
    // them in Organisers mode (location filter can still use hubRegionalLanding).
    var isOrganisers = mode === 'organisers';
    [
      'networking-region-intro',
      'networking-region-faq',
      'networking-region-scene',
      'networking-region-organisers',
      'networking-region-hubs',
    ].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      if (isOrganisers) {
        if (!el.hasAttribute('data-hub-hidden-for-organisers')) {
          el.setAttribute(
            'data-hub-hidden-for-organisers',
            el.hidden || el.hasAttribute('hidden') ? 'was-hidden' : 'was-visible'
          );
        }
        el.hidden = true;
        el.setAttribute('aria-hidden', 'true');
        return;
      }
      var prior = el.getAttribute('data-hub-hidden-for-organisers');
      if (!prior) return;
      el.removeAttribute('data-hub-hidden-for-organisers');
      el.removeAttribute('aria-hidden');
      el.hidden = prior === 'was-hidden';
    });
  }

  function setMode(mode, options) {
    options = options || {};
    var isOrganisers = mode === 'organisers';
    document.body.classList.toggle('browse-mode-organisers', isOrganisers);
    syncCityLandingChrome(mode);

    ensureOrganiserSortOptions();
    updateSortOptions(mode);
    applyCopy(mode);
    reloadSponsorHub(mode);

    /* Directory carousel is shared across Events + Organisers — keep it visible in both modes. */
    if (window.hubLoadEventsBrowseAds) window.hubLoadEventsBrowseAds(!isOrganisers);

    if (isOrganisers) {
      if (window.hubToggleMapView && document.body.classList.contains('events-view-map')) {
        window.hubToggleMapView();
      }
      if (window.hubLoadOrganisers) {
        window.hubLoadOrganisers().then(function () {
          if (window.hubApplyOrganiserFilters) window.hubApplyOrganiserFilters();
          else if (window.hubRenderOrganiserSpotlight) window.hubRenderOrganiserSpotlight();
        });
      } else if (window.hubRenderOrganiserSpotlight) {
        window.hubRenderOrganiserSpotlight();
      }
    } else {
      if (window.hubStopOrganiserSpotlight) window.hubStopOrganiserSpotlight();
      if (!options.skipEventsRefresh) {
        if (window.hubApplyFilters) window.hubApplyFilters();
        else if (window.hubRefreshListings) window.hubRefreshListings();
      }
    }

    if (options.updateHash !== false) {
      try {
        var url = new URL(location.href);
        if (isOrganisers) url.searchParams.set('mode', 'organisers');
        else url.searchParams.delete('mode');
        url.hash = '';
        var next = url.pathname + url.search;
        var current = location.pathname + location.search;
        if (current !== next) history.replaceState(null, '', next);
      } catch (e) {
        /* ignore */
      }
    }
  }

  window.hubSetBrowseMode = setMode;

  var initial = 'events';
  if (location.hash === '#organisers' || location.search.indexOf('mode=organisers') !== -1) {
    initial = 'organisers';
  }

  if (initial === 'organisers') {
    setMode('organisers', { skipEventsRefresh: true, updateHash: true });
  } else {
    // Clear a leftover #events so the address bar stays /events/
    setMode('events', {
      skipEventsRefresh: true,
      updateHash: location.hash === '#events',
    });
  }

  window.addEventListener('hashchange', function () {
    if (location.hash !== '#organisers') return;
    try {
      var url = new URL(location.href);
      url.searchParams.set('mode', 'organisers');
      url.hash = '';
      history.replaceState(null, '', url.pathname + url.search);
    } catch (e) {
      /* ignore */
    }
    if (currentMode() !== 'organisers') setMode('organisers', { updateHash: false });
  });
})();
