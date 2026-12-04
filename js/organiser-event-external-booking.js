/**
 * Connected booking entry on Set up tickets — links to dedicated Connected setup page.
 */
(function () {
  const embed = window.HubOrganiserEmbedBootstrap || {};
  const isEmbedDrawer =
    typeof embed.isEmbedDrawer === 'function'
      ? embed.isEmbedDrawer
      : function () {
          try {
            return (
              new URLSearchParams(window.location.search).get('embed') === '1' ||
              window.self !== window.top
            );
          } catch (e) {
            return false;
          }
        };

  const form = document.getElementById('ee-tickets-form');
  if (!form || form.dataset.externalBookingBound) return;
  form.dataset.externalBookingBound = '1';

  const card = document.getElementById('ee-external-booking-card');
  if (!card) return;

  const hubPanels = document.getElementById('ee-hub-ticket-panels');
  const seriesCard = document.getElementById('ee-series-card');
  const wizardMount = document.getElementById('ee-wizard-mount');
  const pageTitle = document.querySelector('.ee-title');
  const pageLead = document.getElementById('ee-tickets-lead');
  const statusEl = document.getElementById('ee-external-booking-status');
  const planLink = document.getElementById('ee-connected-plan-link');
  const setupLink = document.getElementById('ee-connected-setup-link');

  let billingActive = false;
  let featureEnabled = false;
  let linkOutGranted = false;
  let loadedEvent = null;
  let billingPayload = null;
  let platformPicker = null;
  let providersById = {};
  let providerLinks = [];
  let providersLoadPromise = null;
  const accountStatusEl = document.getElementById('ee-connected-account-status');
  const guideNudgeEl = document.getElementById('ee-connected-guide-nudge');
  const hubChoiceCard = document.getElementById('ee-hub-booking-choice-card');
  const hubChoiceEl = document.getElementById('ee-hub-tickets-choice');
  const linkOutChoiceNudge = document.getElementById('ee-link-out-choice-nudge');
  const useHubBtn = document.getElementById('ee-use-hub-tickets');
  const useHubBtnAlt = document.getElementById('ee-use-hub-tickets-alt');
  const useLinkOutBtn = document.getElementById('ee-use-link-out');
  const readyPanel = document.getElementById('ee-external-booking-ready');
  const setupPanel = document.getElementById('ee-external-booking-setup');
  const readySummaryEl = document.getElementById('ee-external-booking-ready-summary');
  const changePlatformDetails = document.getElementById('ee-external-change-platform');
  const platformPickerRoot = document.getElementById('ee-connected-platform-picker');
  let preferHubTickets = false;

  function bindChangePlatformDetails() {
    if (!changePlatformDetails || changePlatformDetails.dataset.boundChange === '1') return;
    changePlatformDetails.dataset.boundChange = '1';
    changePlatformDetails.addEventListener('toggle', function () {
      card.classList.toggle('is-changing-platform', changePlatformDetails.open);
      if (changePlatformDetails.open && setupPanel && platformPickerRoot) {
        changePlatformDetails.appendChild(platformPickerRoot);
        if (setupPanel) setupPanel.hidden = true;
      } else if (platformPickerRoot && setupPanel) {
        setupPanel.insertBefore(platformPickerRoot, setupPanel.firstChild);
      }
      card.classList.toggle('is-configured', Boolean(readyPanel && !readyPanel.hidden));
    });
  }

  function preferHubStorageKey(eventId) {
    var id = String(eventId || '').trim();
    return id ? 'hub_tickets_prefer_hub:' + id : '';
  }

  function preferHubStorageExplicitOffKey(eventId) {
    var id = String(eventId || '').trim();
    return id ? 'hub_tickets_prefer_hub_off:' + id : '';
  }

  function readPreferHubTickets() {
    try {
      var params = new URLSearchParams(window.location.search);
      if (params.get('preferHub') === '1' || params.get('hubTickets') === '1') return true;
      if (params.get('preferHub') === '0' || params.get('linkOut') === '1') return false;
    } catch (e) {
      /* ignore */
    }
    try {
      var key = preferHubStorageKey(resolveEventId());
      if (key && sessionStorage.getItem(key) === '1') return true;
      var offKey = preferHubStorageExplicitOffKey(resolveEventId());
      if (offKey && sessionStorage.getItem(offKey) === '1') return false;
    } catch (e2) {
      /* ignore */
    }
    // Default to Networker UK tickets (Option A) unless this listing already link-outs.
    if (loadedEvent && eventUsesExternalBooking(loadedEvent)) return false;
    return true;
  }

  function writePreferHubTickets(on) {
    preferHubTickets = Boolean(on);
    try {
      var key = preferHubStorageKey(resolveEventId());
      var offKey = preferHubStorageExplicitOffKey(resolveEventId());
      if (!key) return;
      if (preferHubTickets) {
        sessionStorage.setItem(key, '1');
        if (offKey) sessionStorage.removeItem(offKey);
      } else {
        sessionStorage.removeItem(key);
        if (offKey) sessionStorage.setItem(offKey, '1');
      }
    } catch (e) {
      /* ignore */
    }
  }

  function cacheSetupPrefetch() {
    const eid = resolveEventId();
    if (!eid || !loadedEvent || typeof embed.writeConnectedSetupPrefetch !== 'function') return;
    embed.writeConnectedSetupPrefetch(eid, loadedEvent, billingPayload);
  }

  if (isEmbedDrawer()) {
    document.documentElement.classList.add('ee-connected-tickets-checking');
  }

  function api(path) {
    return fetch(path, { credentials: 'include', cache: 'no-store' }).then(function (res) {
      return res.json().then(function (data) {
        return { ok: res.ok, data: data };
      });
    });
  }

  function showStatus(msg, kind) {
    if (!statusEl) return;
    statusEl.hidden = !msg;
    statusEl.textContent = msg || '';
    statusEl.className = 'ee-hint' + (kind === 'error' ? ' ee-alert-warn' : kind === 'ok' ? ' ee-alert-ok' : '');
  }

  function isExternalConnectedEvent(ev) {
    if (!ev) return false;
    var mode = String(ev.checkoutMode || '').trim();
    return mode === 'external_connected' || mode === 'external_link';
  }

  /** Match public listing: mode OR leftover URL + price label. */
  function eventUsesExternalBooking(ev) {
    if (!ev) return false;
    if (isExternalConnectedEvent(ev)) return true;
    var url = String(ev.externalBookingUrl || ev.external_booking_url || '').trim();
    var label = String(ev.externalPriceLabel || ev.external_price_label || '').trim();
    return Boolean(url && label);
  }

  function shouldShowCard() {
    // Already-external events must show the booking-link UI even when Connected
    // preview is restricted (API 403) — otherwise organisers only see Hub tickets
    // and the Change buttons never offer Link Out.
    if (eventUsesExternalBooking(loadedEvent)) return true;
    if (!featureEnabled && !linkOutGranted) return false;
    if (billingActive || linkOutGranted) return true;
    return false;
  }

  function eventIdsFromQueryArray() {
    if (typeof embed.eventIdsFromSearch === 'function') {
      return embed.eventIdsFromSearch();
    }
    const params = new URLSearchParams(window.location.search);
    const ids = String(params.get('ids') || '')
      .split(',')
      .map(function (s) {
        return s.trim();
      })
      .filter(Boolean);
    if (ids.length) return ids;
    const eid = resolveEventId();
    return eid ? [eid] : [];
  }

  function eventIdFromQuery() {
    const params = new URLSearchParams(window.location.search);
    const single = String(params.get('id') || params.get('eventId') || '').trim();
    if (single) return single;
    const ids = String(params.get('ids') || '')
      .split(',')
      .map(function (s) {
        return s.trim();
      })
      .filter(Boolean);
    return ids[0] || '';
  }

  function resolveEventId() {
    const fromQuery = eventIdFromQuery();
    if (fromQuery) return fromQuery;
    if (loadedEvent && loadedEvent.id) return String(loadedEvent.id).trim();
    return '';
  }

  function setConnectedOnlyLayout(on) {
    document.body.classList.toggle('ee-connected-tickets-only', on);
    document.documentElement.classList.toggle('ee-connected-tickets-checking', !on && isEmbedDrawer());
    if (hubPanels) hubPanels.hidden = on;
    if (seriesCard) seriesCard.hidden = on;
    if (wizardMount) wizardMount.hidden = on;
    var linkOutOnly = linkOutGranted && !billingActive;
    if (pageTitle) {
      pageTitle.textContent = on
        ? linkOutOnly
          ? 'Link Out — book on your website'
          : 'Booking system'
        : 'Set up tickets';
    }
    if (pageLead) {
      pageLead.hidden = on;
    }
    var cardTitle = card.querySelector('h2');
    if (cardTitle) {
      cardTitle.textContent = linkOutOnly
        ? 'Option B — Link Out'
        : 'Option B — External booking';
    }
    var intro = document.getElementById('ee-external-booking-intro');
    if (intro && linkOutOnly) {
      intro.textContent =
        'Buyers stay on your Networker UK listing, then go to your booking page to pay.';
    }
    // Mutual exclusivity is applied in applyBookingPathChoice.
  }

  /** Show only the chosen path; collapse the other. */
  function applyBookingPathChoice(preferHub) {
    var hubPath = Boolean(preferHub);
    writePreferHubTickets(hubPath);
    setConnectedOnlyLayout(!hubPath);

    if (hubChoiceCard) {
      hubChoiceCard.hidden = !hubPath;
      hubChoiceCard.classList.toggle('is-active', hubPath);
    }
    // Option B collapses when Option A is chosen (and vice versa).
    card.hidden = hubPath;
    card.classList.toggle('is-active', !hubPath);

    if (hubChoiceEl) hubChoiceEl.hidden = hubPath;
    if (linkOutChoiceNudge) linkOutChoiceNudge.hidden = !hubPath;
  }

  function showHubTicketPanels() {
    applyBookingPathChoice(true);
    if (hubPanels) {
      try {
        hubPanels.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (e) {
        /* ignore */
      }
    }
    // Cards already explain the path — keep the green status strip for errors only.
    showStatus('');
  }

  function showLinkOutPanels() {
    applyBookingPathChoice(false);
    try {
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      /* ignore */
    }
    showStatus('');
  }

  function bindPlanLink() {
    if (!planLink || planLink.dataset.boundConnectedPlan) return;
    planLink.dataset.boundConnectedPlan = '1';
    planLink.addEventListener('click', function (e) {
      const ids = eventIdsFromQueryArray();
      if (
        isEmbedDrawer() &&
        typeof embed.notifyParent === 'function' &&
        embed.notifyParent('hub-event-goto-connected-booking', { eventIds: ids })
      ) {
        e.preventDefault();
        return;
      }
      if (typeof embed.buildEmbedHref === 'function') {
        planLink.href = '/organiser/#groups';
      }
    });
  }

  function selectedPlatform() {
    if (platformPicker && platformPicker.getSelected) return platformPicker.getSelected();
    const hub = window.HubConnectedPlatform;
    const eid = resolveEventId();
    if (hub && eid) return hub.getStored(eid) || 'own_site';
    return 'own_site';
  }

  function providerLabel(key) {
    const hub = window.HubConnectedPlatform;
    const meta = hub && hub.PLATFORMS && hub.PLATFORMS[key];
    return (meta && meta.label) || String(key || '').replace(/_/g, ' ');
  }

  function eventLinkForPlatform(platform) {
    const eid = resolveEventId();
    if (!eid) return null;
    return (providerLinks || []).find(function (link) {
      return (
        String(link.event_id || link.eventId || '') === String(eid) &&
        String(link.provider || '') === String(platform || '')
      );
    });
  }

  function assignedSlotIds() {
    const slots = billingPayload && billingPayload.slots;
    if (!slots || slots.schemaMissing) return null;
    const raw = slots.assignedOrganiserIds;
    if (!Array.isArray(raw)) return [];
    return raw
      .map(function (id) {
        return String(id || '').trim();
      })
      .filter(Boolean);
  }

  function eventOrganiserId() {
    const ev = loadedEvent;
    if (!ev) return '';
    return String(ev.organiserGroupId || (ev.organiserGroupIds && ev.organiserGroupIds[0]) || '').trim();
  }

  /** ok | unknown | needs-assignment | wrong-page | inactive */
  function connectedSlotGate() {
    if (!billingActive) return 'inactive';
    if (!loadedEvent) return 'unknown';
    const ids = assignedSlotIds();
    if (ids == null) return 'unknown';
    const oid = eventOrganiserId();
    if (!oid) return 'unknown';
    if (!ids.length) return 'needs-assignment';
    if (ids.indexOf(oid) === -1) return 'wrong-page';
    return 'ok';
  }

  function applySlotGateUi() {
    const gate = connectedSlotGate();
    const picker = document.getElementById('ee-connected-platform-picker');
    const blocked = gate === 'wrong-page' || gate === 'needs-assignment';
    if (picker) picker.hidden = blocked;
    if (setupLink) setupLink.hidden = blocked;
    // Only surface Assign when the Connected slot gate actually needs it —
    // not for Link Out / inactive plan (that was a second competing CTA).
    if (planLink) {
      planLink.hidden = !(gate === 'needs-assignment' || gate === 'wrong-page');
    }
    return gate;
  }

  function refreshAccountConnectionStatus(platform) {
    if (!accountStatusEl) return;
    const gate = applySlotGateUi();
    const keyEarly = String(platform || selectedPlatform() || '').trim();
    if (guideNudgeEl) {
      const guideLink = document.getElementById('ee-connected-guide-link');
      // Only nudge the Eventbrite guide when the account is not connected yet.
      const pEarly = providersById[keyEarly];
      const needsEventbriteGuide =
        keyEarly === 'eventbrite' && !(pEarly && pEarly.webhookUrl);
      guideNudgeEl.hidden =
        !needsEventbriteGuide || gate === 'needs-assignment' || gate === 'wrong-page';
      if (guideLink && needsEventbriteGuide) {
        guideLink.href = '/guides/connect-eventbrite';
        guideLink.textContent = 'Eventbrite setup guide ↗';
      }
    }
    if (gate === 'needs-assignment') {
      accountStatusEl.hidden = false;
      accountStatusEl.className = 'ee-hint ee-alert-warn';
      accountStatusEl.textContent =
        'Assign the organiser page for this event before connecting Eventbrite or Ticket Tailor. Ticket sync only runs on the page you assign.';
      return;
    }
    if (gate === 'wrong-page') {
      accountStatusEl.hidden = false;
      accountStatusEl.className = 'ee-hint ee-alert-warn';
      accountStatusEl.textContent =
        'This event is on a different organiser page from the one on your Connected plan. With one page assigned, only that page’s events can use Eventbrite or Ticket Tailor. Use Assign organiser pages to switch, or upgrade if you need more than one.';
      return;
    }
    const key = keyEarly;
    if (!key || key === 'custom') {
      accountStatusEl.hidden = true;
      accountStatusEl.textContent = '';
      return;
    }
    const p = providersById[key];
    const linked = eventLinkForPlatform(key);
    const linkedId = linked && (linked.external_event_id || linked.externalEventId);
    const webhookReady = Boolean(p && p.webhookUrl);
    const tokenOk = key !== 'eventbrite' || Boolean(p && p.eventbriteApiTokenConfigured);

    if (webhookReady && (key === 'own_site' || key === 'eventbrite' ? tokenOk : true)) {
      if (eventHasExternalBookingUrl()) {
        accountStatusEl.hidden = true;
        accountStatusEl.textContent = '';
        return;
      }
      // Informational only — no green alert box (the gold Continue CTA is the next step).
      accountStatusEl.hidden = true;
      accountStatusEl.textContent = '';
      accountStatusEl.className = 'ee-hint';
      return;
    }

    if (p && key !== 'custom') {
      if (eventHasExternalBookingUrl()) {
        accountStatusEl.hidden = true;
        accountStatusEl.textContent = '';
        return;
      }
      accountStatusEl.hidden = false;
      accountStatusEl.className = 'ee-hint';
      accountStatusEl.textContent =
        'First time with ' + providerLabel(key) + '? The next screen walks you through a one-time connect.';
      return;
    }

    accountStatusEl.hidden = true;
    accountStatusEl.textContent = '';
  }

  function loadProviderCatalogForTickets() {
    const eid = resolveEventId();
    if (!eid || !billingActive) return Promise.resolve();
    if (providersLoadPromise) return providersLoadPromise;
    providersLoadPromise = fetch(
      '/api/organiser/connected-booking-providers?eventId=' + encodeURIComponent(eid),
      { credentials: 'include', cache: 'no-store' }
    )
      .then(function (res) {
        return res.json();
      })
      .then(function (data) {
        providersLoadPromise = null;
        if (!data || !data.ok) return;
        providersById = {};
        (data.providers || []).forEach(function (p) {
          if (p && p.id) providersById[p.id] = p;
        });
        providerLinks = data.eventLinks || [];
        refreshAccountConnectionStatus(selectedPlatform());
      })
      .catch(function () {
        providersLoadPromise = null;
      });
    return providersLoadPromise;
  }

  function initPlatformPicker() {
    const root = document.getElementById('ee-connected-platform-picker');
    const hub = window.HubConnectedPlatform;
    const eid = resolveEventId();
    if (!root || !hub || !eid) return;
    platformPicker = hub.bindPicker(
      root,
      eid,
      function (platformKey) {
        refreshAccountConnectionStatus(platformKey);
      },
      { hintContext: 'pick' }
    );
    refreshAccountConnectionStatus(selectedPlatform());
  }

  function bindSetupLink() {
    if (!setupLink || setupLink.dataset.boundConnectedSetup) return;
    setupLink.dataset.boundConnectedSetup = '1';
    setupLink.addEventListener('click', function (e) {
      writePreferHubTickets(false);
      const eid = resolveEventId();
      if (!eid) return;
      const ids = eventIdsFromQueryArray();
      const platform = selectedPlatform();
      cacheSetupPrefetch();
      if (setupLink) {
        setupLink.setAttribute('aria-busy', 'true');
        setupLink.classList.add('is-loading');
      }
      if (typeof embed.notifyEmbedDrawerBusy === 'function') {
        embed.notifyEmbedDrawerBusy(true, 'Opening Connected setup…', 'tickets');
      }
      if (
        isEmbedDrawer() &&
        typeof embed.notifyParent === 'function' &&
        embed.notifyParent('hub-event-goto-connected-setup', {
          eventId: eid,
          eventIds: ids,
          title: (loadedEvent && loadedEvent.title) || '',
          platform: platform,
        })
      ) {
        e.preventDefault();
        return;
      }
      if (typeof embed.buildEmbedHref === 'function') {
        setupLink.href = embed.buildEmbedHref('/organiser/event-connected-setup', {
          id: eid,
          eventIds: ids,
          platform: platform,
          fromTickets: true,
        });
      } else {
        setupLink.href =
          '/organiser/event-connected-setup?id=' +
          encodeURIComponent(eid) +
          '&platform=' +
          encodeURIComponent(platform) +
          '&from=tickets';
      }
    });
  }

  function eventHasExternalBookingUrl() {
    return Boolean(
      String(
        (loadedEvent && (loadedEvent.externalBookingUrl || loadedEvent.external_booking_url)) || ''
      ).trim()
    );
  }

  function refreshConfiguredLayout() {
    var configured = eventHasExternalBookingUrl();
    card.classList.toggle('is-configured', configured);
    card.classList.toggle(
      'is-changing-platform',
      Boolean(configured && changePlatformDetails && changePlatformDetails.open)
    );
    if (readyPanel) readyPanel.hidden = !configured;
    if (setupPanel) {
      setupPanel.hidden = configured && !(changePlatformDetails && changePlatformDetails.open);
    }
    if (changePlatformDetails) changePlatformDetails.hidden = !configured;
    if (guideNudgeEl && configured) guideNudgeEl.hidden = true;
    if (accountStatusEl && configured) accountStatusEl.hidden = true;
    var hint = card.querySelector('[data-connected-platform-hint]');
    if (hint && configured) hint.hidden = true;
    bindChangePlatformDetails();
  }

  function eventListingIsLive() {
    var ev = loadedEvent;
    if (!ev) return false;
    var status = String(ev.status || ev.listingStatus || '').toLowerCase();
    return status === 'published';
  }

  function refreshCurrentBookingLinkUi() {
    var wrap = document.getElementById('ee-external-booking-current');
    var linkEl = document.getElementById('ee-external-booking-current-link');
    var priceEl = document.getElementById('ee-external-booking-current-price');
    var url = String(
      (loadedEvent && (loadedEvent.externalBookingUrl || loadedEvent.external_booking_url)) || ''
    ).trim();
    var price = String(
      (loadedEvent && (loadedEvent.externalPriceLabel || loadedEvent.external_price_label)) || ''
    ).trim();
    var hubUrl = window.HubExternalBookingUrl;
    var normalized =
      hubUrl && typeof hubUrl.normalizeExternalBookingUrl === 'function'
        ? hubUrl.normalizeExternalBookingUrl(url) || url
        : url;
    var platform = selectedPlatform();
    var label =
      hubUrl && typeof hubUrl.bookingProviderDisplayLabel === 'function'
        ? hubUrl.bookingProviderDisplayLabel(normalized || url, providerLabel(platform))
        : providerLabel(platform) || 'Link Out';
    var isMailto =
      hubUrl && typeof hubUrl.isMailtoBookingUrl === 'function'
        ? hubUrl.isMailtoBookingUrl(normalized || url)
        : /^mailto:/i.test(normalized || url) || /@/.test(url);

    if (readySummaryEl) {
      readySummaryEl.textContent = price
        ? label + ' · ' + price
        : label + (isMailto ? ' to book' : ' connected');
    }

    if (!wrap || !linkEl) {
      refreshConfiguredLayout();
      return;
    }
    if (!url) {
      wrap.hidden = true;
      linkEl.removeAttribute('href');
      linkEl.textContent = '';
      linkEl.removeAttribute('target');
      if (priceEl) {
        priceEl.hidden = true;
        priceEl.textContent = '';
      }
      refreshConfiguredLayout();
      return;
    }
    wrap.hidden = false;
    linkEl.href = normalized || url;
    if (isMailto) {
      var email =
        hubUrl && typeof hubUrl.emailFromBookingUrl === 'function'
          ? hubUrl.emailFromBookingUrl(normalized || url)
          : String(normalized || url)
              .replace(/^mailto:/i, '')
              .split('?')[0];
      linkEl.textContent = email ? 'Email ' + email : 'Open email link';
      linkEl.removeAttribute('target');
    } else {
      linkEl.target = '_blank';
      linkEl.rel = 'noopener noreferrer';
      try {
        linkEl.textContent =
          'Open ' + new URL(normalized || url).hostname.replace(/^www\./, '') + ' link';
      } catch (e) {
        linkEl.textContent = 'Open booking link';
      }
    }
    linkEl.title = normalized || url;
    // Price lives in the summary line — keep this slot empty to avoid a second grey row.
    if (priceEl) {
      priceEl.hidden = true;
      priceEl.textContent = '';
    }
    refreshConfiguredLayout();
  }

  function refreshCardVisibility() {
    const show = shouldShowCard();
    preferHubTickets = readPreferHubTickets();
    if (!show) {
      setConnectedOnlyLayout(false);
      document.documentElement.classList.remove('ee-connected-tickets-checking');
      card.hidden = true;
      card.classList.remove('is-active');
      if (hubChoiceCard) {
        hubChoiceCard.hidden = true;
        hubChoiceCard.classList.remove('is-active');
      }
      if (hubChoiceEl) hubChoiceEl.hidden = true;
      if (linkOutChoiceNudge) linkOutChoiceNudge.hidden = true;
      showStatus('');
      refreshCurrentBookingLinkUi();
      return;
    }

    const gate = applySlotGateUi();

    const eid = resolveEventId();
    var linkOutOnly = linkOutGranted && !billingActive;
    if (setupLink) {
      var setupHref;
      if (typeof embed.buildEmbedHref === 'function' && eid) {
        setupHref = embed.buildEmbedHref('/organiser/event-connected-setup', {
          id: eid,
          eventIds: eventIdsFromQueryArray(),
          platform: selectedPlatform(),
          fromTickets: true,
        });
      } else {
        setupHref = eid
          ? '/organiser/event-connected-setup?id=' + encodeURIComponent(eid)
          : '/organiser/event-connected-setup';
      }
      setupLink.href = setupHref;
      var hasBookingUrl = Boolean(
        String(
          (loadedEvent && (loadedEvent.externalBookingUrl || loadedEvent.external_booking_url)) || ''
        ).trim()
      );
      if (linkOutOnly) {
        if (!hasBookingUrl) {
          setupLink.textContent = 'Continue to set booking URL →';
        } else if (!eventListingIsLive()) {
          // Publish lives on Connected setup — surface that from the tickets ready card.
          setupLink.textContent = 'Publish Link Out event →';
        } else {
          setupLink.textContent = 'Edit price & booking link →';
        }
      } else if (hasBookingUrl && !eventListingIsLive()) {
        setupLink.textContent = 'Publish Connected event →';
      } else if (hasBookingUrl) {
        setupLink.textContent = 'Edit price & booking link →';
      } else {
        setupLink.textContent = 'Continue to setup →';
      }
      if (eid && setupHref) {
        var pf = document.querySelector('link[data-connected-setup-prefetch]');
        if (!pf) {
          pf = document.createElement('link');
          pf.rel = 'prefetch';
          pf.setAttribute('data-connected-setup-prefetch', '1');
          document.head.appendChild(pf);
        }
        pf.href = setupHref;
      }
    }

    // Mutual exclusivity: A open → B collapsed; B open → A collapsed.
    applyBookingPathChoice(preferHubTickets);

    if (gate === 'ok' || gate === 'unknown' || gate === 'inactive') {
      initPlatformPicker();
      loadProviderCatalogForTickets();
    } else {
      refreshAccountConnectionStatus();
    }

    refreshCurrentBookingLinkUi();

    if (!billingActive && !linkOutGranted && eventUsesExternalBooking(loadedEvent)) {
      showStatus(
        'This event uses Connected booking but your plan is not active. Renew or contact us.',
        'error'
      );
    } else {
      // Path cards + Step 1 already say what to do — no green “you are on Option A/B” strip.
      showStatus('');
    }
  }

  function applyEventFields(ev) {
    loadedEvent = ev || null;
    refreshCardVisibility();
  }

  window.addEventListener('ee-event-loaded', function (e) {
    applyEventFields(e.detail && e.detail.event);
    cacheSetupPrefetch();
  });

  bindPlanLink();
  bindSetupLink();

  function bindUseHubButton(btn) {
    if (!btn || btn.dataset.boundHubTickets) return;
    btn.dataset.boundHubTickets = '1';
    btn.addEventListener('click', function () {
      showHubTicketPanels();
    });
  }
  bindUseHubButton(useHubBtn);
  bindUseHubButton(useHubBtnAlt);

  if (useLinkOutBtn && !useLinkOutBtn.dataset.boundLinkOut) {
    useLinkOutBtn.dataset.boundLinkOut = '1';
    useLinkOutBtn.addEventListener('click', function () {
      showLinkOutPanels();
    });
  }

  if (setupLink) {
    setupLink.addEventListener('mouseenter', cacheSetupPrefetch);
    setupLink.addEventListener('focus', cacheSetupPrefetch);
  }

  preferHubTickets = readPreferHubTickets();

  api('/api/organiser/connected-booking').then(function (res) {
    if (res.ok && res.data && (res.data.featureEnabled || res.data.linkOutGranted || res.data.connectedGranted)) {
      featureEnabled = true;
      billingActive = Boolean(res.data.active);
      linkOutGranted = Boolean(res.data.linkOutGranted);
      billingPayload = res.data;
    }
    refreshCardVisibility();
    cacheSetupPrefetch();
  });

  refreshCardVisibility();
})();
