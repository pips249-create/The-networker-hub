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
  let preferHubTickets = false;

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
      if (on) {
        cardTitle.textContent = linkOutOnly
          ? 'Option B — Link Out (your booking page)'
          : 'Option B — External booking system';
      } else if (linkOutOnly || billingActive) {
        cardTitle.textContent = linkOutOnly
          ? 'Option B — Link Out (your booking page)'
          : 'Option B — External booking system';
      }
    }
    var intro = document.getElementById('ee-external-booking-intro');
    if (intro && linkOutOnly) {
      intro.innerHTML =
        '<p>Buyers stay on The Networker UK listing, then go to <strong>your</strong> booking page. No webhook or attendee sync — just the redirect button.</p>';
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
    showStatus(
      'Using The Networker UK tickets (Option A). Choose how people get in below, then add ticket types.',
      'ok'
    );
  }

  function showLinkOutPanels() {
    applyBookingPathChoice(false);
    try {
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      /* ignore */
    }
    showStatus(
      'Using Link Out (Option B). Pick where people book, then continue to set your checkout link.',
      'ok'
    );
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
    if (planLink) planLink.hidden = gate === 'ok';
    return gate;
  }

  function refreshAccountConnectionStatus(platform) {
    if (!accountStatusEl) return;
    const gate = applySlotGateUi();
    const keyEarly = String(platform || selectedPlatform() || '').trim();
    if (guideNudgeEl) {
      const guideLink = document.getElementById('ee-connected-guide-link');
      const showGuide = keyEarly === 'eventbrite' || keyEarly === 'own_site';
      guideNudgeEl.hidden =
        !showGuide || gate === 'needs-assignment' || gate === 'wrong-page';
      if (guideLink && showGuide) {
        if (keyEarly === 'own_site') {
          guideLink.href = '/guides/connect-own-website';
          guideLink.textContent = 'Open the own-website setup guide ↗';
        } else {
          guideLink.href = '/guides/connect-eventbrite';
          guideLink.textContent = 'Open the Eventbrite setup guide ↗';
        }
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
      accountStatusEl.hidden = false;
      accountStatusEl.className = 'ee-hint ee-alert-ok';
      let msg =
        providerLabel(key) +
        ' is already connected on your account (webhook ready). On the next screen you only add price, booking URL';
      if (key === 'eventbrite' && !tokenOk) {
        accountStatusEl.className = 'ee-hint';
        msg =
          providerLabel(key) +
          ' webhook is ready — you still need to paste your Eventbrite API token once on Connected setup.';
      } else if (linkedId) {
        msg += ', and confirm the link for this event (already linked as ' + linkedId + ').';
      } else if (key === 'ticket_tailor') {
        msg += ', and the ev_… event id for this listing.';
      } else if (key === 'eventbrite') {
        msg += ', and your Eventbrite event id (we usually fill this from the booking URL).';
      } else {
        msg += ', and the provider event id for this listing.';
      }
      accountStatusEl.textContent = msg;
      return;
    }

    if (p && key !== 'custom') {
      accountStatusEl.hidden = false;
      accountStatusEl.className = 'ee-hint';
      accountStatusEl.textContent =
        'First time with ' +
        providerLabel(key) +
        ' on this account? You will enable the webhook once on Connected setup (about a minute), then repeat only price + booking link for each new event.';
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

  function refreshCurrentBookingLinkUi() {
    var wrap = document.getElementById('ee-external-booking-current');
    var linkEl = document.getElementById('ee-external-booking-current-link');
    var priceEl = document.getElementById('ee-external-booking-current-price');
    if (!wrap || !linkEl) return;
    var url = String(
      (loadedEvent && (loadedEvent.externalBookingUrl || loadedEvent.external_booking_url)) || ''
    ).trim();
    var price = String(
      (loadedEvent && (loadedEvent.externalPriceLabel || loadedEvent.external_price_label)) || ''
    ).trim();
    if (!url) {
      wrap.hidden = true;
      linkEl.removeAttribute('href');
      linkEl.textContent = '';
      if (priceEl) {
        priceEl.hidden = true;
        priceEl.textContent = '';
      }
      return;
    }
    wrap.hidden = false;
    linkEl.href = url;
    linkEl.textContent = url;
    if (priceEl) {
      priceEl.hidden = !price;
      priceEl.textContent = price ? 'Listed price: ' + price : '';
    }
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
        setupLink.textContent = hasBookingUrl
          ? 'Change booking link / price →'
          : 'Continue to set booking URL →';
      } else if (hasBookingUrl) {
        setupLink.textContent = 'Edit price & booking link →';
      } else {
        setupLink.textContent = 'Continue to Connected setup →';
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

    if (!preferHubTickets) {
      var mode = String((loadedEvent && loadedEvent.checkoutMode) || '').trim();
      if (eventUsesExternalBooking(loadedEvent)) {
        if (linkOutOnly || (!billingActive && linkOutGranted)) {
          showStatus(
            'This event sends buyers to your booking link (Option B). Open Change booking link / price to paste the correct Eventbrite (or other) URL for this date.',
            'ok'
          );
        } else if (!billingActive && !linkOutGranted) {
          showStatus(
            'This listing already has a booking link-out. Open Change booking link / price to update the Eventbrite URL, or ask The Networker UK if the editor is blocked.',
            'ok'
          );
        } else {
          showStatus(
            mode === 'external_link'
              ? 'This event uses Link Out (Option B). Use Connected event setup to edit the display price and booking link.'
              : 'This event uses Connected booking (Option B). Use Connected event setup to edit price and booking link.',
            'ok'
          );
        }
      } else {
        showStatus(
          'Option B — Link Out. Pick where people book, then continue. Switch to Option A anytime for Networker UK tickets.',
          'ok'
        );
      }
    } else if (!billingActive && !linkOutGranted && eventUsesExternalBooking(loadedEvent)) {
      showStatus(
        'This event uses Connected booking but your plan is not active. Renew or contact us.',
        'error'
      );
    } else {
      showStatus(
        'Option A — Networker UK tickets. Continue below, or switch to Option B (Link Out) if buyers should leave for your own booking page.',
        'ok'
      );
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
