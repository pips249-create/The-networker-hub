/** Shared booking-system platform labels, hints, logos, and per-event storage. */
(function (global) {
  var LOGO_BASE = '/assets/connected-providers/';

  var PLATFORMS = {
    eventbrite: {
      label: 'Eventbrite',
      status: 'live',
      logo: LOGO_BASE + 'eventbrite.svg',
      placeholder: 'https://www.eventbrite.co.uk/e/your-event-… or checkout link',
      hint:
        'Paste a <strong>checkout</strong> link in the field above — your public <strong>/e/…</strong> URL is fine; we send buyers to checkout when we can. ' +
        'First time only: enable <strong>Eventbrite</strong> under ' +
        '<a href="/organiser/#cb-providers-title">Booking system → Booking providers</a> and add our webhook in Eventbrite. ' +
        'Then link your Eventbrite event id below (we fill it from the URL when possible). ' +
        '<a href="/guides/connect-eventbrite" target="_blank" rel="noopener">Step-by-step guide</a>.',
    },
    ticket_tailor: {
      label: 'Ticket Tailor',
      status: 'beta',
      logo: LOGO_BASE + 'ticket-tailor.svg',
      placeholder: 'https://www.tickettailor.com/events/…',
      hint: 'Ticket Tailor is coming soon and is not selectable yet.',
    },
    luma: {
      label: 'Luma',
      status: 'beta',
      logo: LOGO_BASE + 'luma.svg',
      placeholder: 'https://lu.ma/…',
      hint: 'Luma is coming soon and is not selectable yet.',
    },
    trybooking: {
      label: 'TryBooking',
      status: 'beta',
      logo: LOGO_BASE + 'trybooking.svg',
      placeholder: 'https://…',
      hint: 'TryBooking is coming soon and is not selectable yet.',
    },
    own_site: {
      label: 'Your own website',
      status: 'live',
      logo: LOGO_BASE + 'own-site.svg',
      placeholder: 'https://yourdomain.com/book/…',
      hint:
        'Paste your checkout URL in the field above. Enable <strong>Your own website</strong> under ' +
        '<a href="/organiser/#cb-providers-title">Booking system → Booking providers</a> so each sale POSTs to us — no Zapier required. ' +
        '<a href="/guides/connect-own-website" target="_blank" rel="noopener">Step-by-step guide</a>.',
    },
    custom: {
      label: 'Other / Zapier',
      status: 'live',
      logo: LOGO_BASE + 'other-zapier.svg',
      placeholder: 'https://your-checkout-or-event-page…',
      hint:
        'Use <strong>any</strong> checkout (Humanitix, Meetup, your CRM, etc.). Connect with ' +
        '<strong>Zapier</strong>, <strong>Make</strong>, or a small script — send each booking to our webhook with your TNH event id. ' +
        'Developers can use the signed <strong>HMAC</strong> API on Connected setup → Advanced. ' +
        '<a href="/organiser/#cb-webhook-title">Webhook docs</a>.',
    },
  };

  /** Default card order on tickets + setup (Luma / TryBooking / Zapier hidden — webhooks still work if legacy). */
  var PLATFORM_ORDER = ['eventbrite', 'ticket_tailor', 'own_site'];

  var LEGACY_PLATFORM_ALIASES = { luma: 'own_site', trybooking: 'own_site', custom: 'own_site' };

  var DEFAULT_LIVE_PLATFORM = 'eventbrite';

  var PICK_STEP_HINT = 'Then continue — you’ll add price and checkout link next.';

  function isLivePlatform(key) {
    var p = PLATFORMS[key];
    return Boolean(p && String(p.status || '').toLowerCase() === 'live');
  }

  function firstLivePlatform() {
    for (var i = 0; i < PLATFORM_ORDER.length; i++) {
      if (isLivePlatform(PLATFORM_ORDER[i])) return PLATFORM_ORDER[i];
    }
    return DEFAULT_LIVE_PLATFORM;
  }

  function hintForContext(platformKey, context) {
    var p = PLATFORMS[platformKey];
    if (!p) return '';
    if (context === 'pick') return PICK_STEP_HINT;
    return p.hint;
  }

  function storageKey(eventId) {
    var id = String(eventId || '').trim();
    return id ? 'ecs_booking_platform:' + id : '';
  }

  function normalizePlatformKey(key) {
    var v = String(key || '').trim();
    if (LEGACY_PLATFORM_ALIASES[v]) return LEGACY_PLATFORM_ALIASES[v];
    return PLATFORMS[v] ? v : '';
  }

  function getStored(eventId) {
    try {
      var key = storageKey(eventId);
      if (!key) return '';
      var v = localStorage.getItem(key) || '';
      return normalizePlatformKey(v);
    } catch (e) {
      return '';
    }
  }

  function setStored(eventId, platform) {
    var key = normalizePlatformKey(platform);
    if (!key || !PLATFORMS[key] || !isLivePlatform(key)) return;
    try {
      var sk = storageKey(eventId);
      if (sk) localStorage.setItem(sk, key);
    } catch (e) {
      /* ignore */
    }
  }

  function guessFromUrl(url) {
    var u = String(url || '').toLowerCase();
    if (!u) return '';
    if (/eventbrite/.test(u)) return 'eventbrite';
    if (/tickettailor|ticket-tailor/.test(u)) {
      return isLivePlatform('ticket_tailor') ? 'ticket_tailor' : '';
    }
    if (/^https?:\/\//.test(u)) return 'own_site';
    return '';
  }

  function escAttr(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;');
  }

  function fillPlatformGrid(container) {
    if (!container || container.dataset.platformGridFilled) return;
    container.dataset.platformGridFilled = '1';
    container.classList.add('ecs-platform-grid');
    container.setAttribute('role', 'radiogroup');
    if (!container.getAttribute('aria-label')) {
      container.setAttribute('aria-label', 'Booking system');
    }
    var parts = [];
    PLATFORM_ORDER.forEach(function (id) {
      var p = PLATFORMS[id];
      if (!p) return;
      var live = isLivePlatform(id);
      var wordmark = id === 'eventbrite' || id === 'ticket_tailor';
      parts.push(
        '<button type="button" class="ecs-platform-card' +
          (live ? '' : ' is-disabled') +
          '" data-connected-platform="' +
          escAttr(id) +
          '" aria-label="' +
          escAttr(p.label) +
          '" aria-pressed="false"' +
          (live ? '' : ' disabled aria-disabled="true" title="Coming soon"') +
          '>' +
          '<span class="ecs-platform-card-logo">' +
          '<img src="' +
          escAttr(p.logo) +
          '" alt="" width="120" height="32" decoding="async" />' +
          '</span>' +
          '<span class="ecs-platform-card-label' +
          (wordmark ? ' ee-sr-only' : '') +
          '">' +
          escAttr(p.label) +
          '</span>' +
          (live
            ? ''
            : '<span class="ecs-platform-card-soon">Coming soon</span>') +
          '</button>'
      );
    });
    container.innerHTML = parts.join('');
  }

  function bindPicker(root, eventId, onChange, options) {
    if (!root) return null;
    options = options || {};
    var hintContext = String(options.hintContext || 'setup').trim();
    var grid = root.querySelector('[data-connected-platform-grid]') || root.querySelector('.ecs-platform-grid');
    if (grid && !grid.dataset.platformGridFilled) {
      fillPlatformGrid(grid);
    }
    if (root._hubPlatformPicker) {
      root._hubPlatformPicker.setEventId(eventId);
      if (typeof onChange === 'function') root._hubPlatformPicker.setOnChange(onChange);
      return root._hubPlatformPicker.api;
    }
    var hintEl =
      root.querySelector('[data-connected-platform-hint]') ||
      (root.closest && root.closest('.ee-card') && root.closest('.ee-card').querySelector('[data-connected-platform-hint]')) ||
      document.querySelector('[data-connected-platform-hint]');
    var boundEventId = String(eventId || '').trim();
    var changeHandler = onChange;
    var stored = getStored(boundEventId);
    var selected = isLivePlatform(stored) ? stored : firstLivePlatform();

    function paint(key) {
      root.querySelectorAll('[data-connected-platform]').forEach(function (btn) {
        var on = btn.getAttribute('data-connected-platform') === key;
        btn.classList.toggle('is-selected', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    function apply(platform) {
      var key = String(platform || '').trim();
      if (!PLATFORMS[key] || !isLivePlatform(key)) return;
      selected = key;
      if (boundEventId) setStored(boundEventId, key);
      paint(key);
      if (hintEl) {
        var hintHtml = hintForContext(key, hintContext);
        hintEl.hidden = !hintHtml;
        hintEl.innerHTML = hintHtml;
      }
      if (typeof changeHandler === 'function') changeHandler(key, PLATFORMS[key]);
    }

    root.querySelectorAll('[data-connected-platform]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
        apply(btn.getAttribute('data-connected-platform'));
      });
    });

    var api = {
      getSelected: function () {
        return selected;
      },
      apply: apply,
    };
    root._hubPlatformPicker = {
      api: api,
      setOnChange: function (fn) {
        changeHandler = fn;
      },
      setEventId: function (nextId) {
        var id = String(nextId || '').trim();
        if (!id || id === boundEventId) return;
        boundEventId = id;
        var next = getStored(id);
        apply(isLivePlatform(next) ? next : firstLivePlatform());
      },
    };
    apply(selected);
    return api;
  }

  global.HubConnectedPlatform = {
    PLATFORMS: PLATFORMS,
    PLATFORM_ORDER: PLATFORM_ORDER,
    isLivePlatform: isLivePlatform,
    storageKey: storageKey,
    getStored: getStored,
    setStored: setStored,
    guessFromUrl: guessFromUrl,
    fillPlatformGrid: fillPlatformGrid,
    bindPicker: bindPicker,
  };
})(typeof window !== 'undefined' ? window : globalThis);
