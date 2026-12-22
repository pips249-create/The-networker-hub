(function () {
  var VAT_RATE = 0.2;

  function esc(s) {
    var d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  }

  function formatGbp(amount) {
    var n = Number(amount);
    if (!Number.isFinite(n)) return '£0';
    return '£' + (n % 1 === 0 ? n.toFixed(0) : n.toFixed(2));
  }

  function priceWithVat(netAmount) {
    var net = Number(netAmount);
    if (!Number.isFinite(net)) net = 0;
    var vat = net * VAT_RATE;
    return { net: net, vat: vat, gross: net + vat };
  }

  var root = document.getElementById('niche-partner-checkout');
  if (!root) return;

  var nicheListEl = document.getElementById('niche-partner-niche-list');
  var quoteEl = document.getElementById('niche-partner-quote');
  var emailEl = document.getElementById('niche-partner-email');
  var submitBtn = document.getElementById('niche-partner-submit');
  var statusEl = document.getElementById('niche-partner-status');
  var launchNoteEl = document.getElementById('niche-partner-launch-note');
  var availableCountCheckoutEl = document.getElementById('niche-partner-available-count-checkout');
  var availablePanelEl = document.getElementById('niche-partner-available-panel');
  var bookedWrapEl = document.getElementById('niche-partner-booked-wrap');
  var bookedListEl = document.getElementById('niche-partner-booked-list');
  var termOptionsEl = document.getElementById('niche-partner-term-options');

  var state = {
    niches: [],
    pricing: null,
    isLaunch: true,
    launchEnds: '2027-03-01T00:00:00.000Z',
  };

  function selectedTerm() {
    if (!termOptionsEl) return 'monthly';
    var checked = termOptionsEl.querySelector('input[name="niche-partner-term"]:checked');
    return checked ? String(checked.value || 'monthly') : 'monthly';
  }

  function isPrepaidTerm(term) {
    return term === '6' || term === '12' || term === 'yearly';
  }

  function prepaidDiscountPercent(termMonths) {
    if (termMonths === 6) return 10;
    if (termMonths === 12) return 15;
    return 0;
  }

  function formatAvailableFrom(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }

  function sortByName(items) {
    return (items || []).slice().sort(function (a, b) {
      return String(a.name || '').localeCompare(String(b.name || ''), 'en-GB', {
        sensitivity: 'base',
      });
    });
  }

  function bookedStatusText(niche) {
    if (niche.availableFrom) {
      return '(CLAIMED) Opens again from ' + formatAvailableFrom(niche.availableFrom) + '.';
    }
    return '(CLAIMED) Enquire to join the waitlist.';
  }

  function bookedCardHtml(niche) {
    return (
      '<li class="city-partner-booked-item">' +
      '<span class="city-partner-booked-name">' +
      '<span class="city-partner-claimed-dot" aria-hidden="true"></span>' +
      '<span class="city-partner-booked-copy">' +
      '<span class="city-partner-booked-heading">' +
      '<strong>' +
      esc(String(niche.name || '').toUpperCase()) +
      ':</strong> ' +
      esc(bookedStatusText(niche)) +
      '</span></span></span></li>'
    );
  }

  function setStatus(text, tone) {
    if (!statusEl) return;
    statusEl.textContent = text || '';
    statusEl.className =
      'city-partner-status' +
      (tone === 'error' ? ' city-partner-status--error' : tone === 'ok' ? ' city-partner-status--ok' : '');
  }

  function readJsonResponse(res) {
    return res.text().then(function (text) {
      var data;
      try {
        data = text ? JSON.parse(text) : null;
      } catch (e) {
        if (res.status === 403) {
          throw new Error('Enter the site preview password, then try again.');
        }
        if (res.status === 404) {
          throw new Error('Checkout service is temporarily unavailable. Refresh the page in a minute.');
        }
        throw new Error('Checkout service returned an unexpected response (HTTP ' + res.status + ').');
      }
      return { ok: res.ok, data: data };
    });
  }

  function selectedSlugs() {
    if (!nicheListEl) return [];
    return Array.prototype.map
      .call(nicheListEl.querySelectorAll('input[type="checkbox"]:checked'), function (input) {
        return input.value;
      })
      .filter(Boolean);
  }

  function updateQuote() {
    var slugs = selectedSlugs();
    if (!quoteEl) return;

    if (!slugs.length) {
      quoteEl.innerHTML =
        '<p class="city-partner-quote-empty">Select one or more available industries to see the price (+ VAT).</p>';
      if (submitBtn) submitBtn.disabled = true;
      return;
    }

    var count = slugs.length;
    var pricing = state.pricing || { singleMonthlyGbp: 29 };
    var monthlyNet = count * pricing.singleMonthlyGbp;
    var term = selectedTerm();
    var prepaid = isPrepaidTerm(term);
    var termMonths = prepaid ? (term === 'yearly' ? 12 : parseInt(term, 10)) : 1;
    var listNet = monthlyNet * termMonths;
    var discountPct = prepaid ? prepaidDiscountPercent(termMonths) : 0;
    var discountNet = Math.round(listNet * discountPct) / 100;
    var billedNet = Math.round((listNet - discountNet) * 100) / 100;
    var priced = priceWithVat(billedNet);
    var periodLabel = prepaid
      ? termMonths === 12
        ? 'for 1 year (prepaid)'
        : 'for ' + termMonths + ' months (prepaid)'
      : 'per month';
    var totalSuffix = prepaid ? ' total' : ' per month';

    quoteEl.innerHTML =
      '<p class="city-partner-quote-total"><strong>' +
      formatGbp(priced.net) +
      '</strong> <span>' +
      periodLabel +
      ' + VAT</span></p>' +
      (discountPct
        ? '<p class="city-partner-quote-save">Save <strong>' +
          formatGbp(discountNet) +
          '</strong> (' +
          discountPct +
          '%) · was ' +
          formatGbp(listNet) +
          ' + VAT</p>'
        : '') +
      '<p class="city-partner-quote-vat">VAT (20%): ' +
      formatGbp(priced.vat) +
      ' · <strong>' +
      formatGbp(priced.gross) +
      ' incl. VAT</strong>' +
      totalSuffix +
      '</p>' +
      '<p class="city-partner-quote-breakdown">' +
      count +
      ' × industry (' +
      formatGbp(pricing.singleMonthlyGbp) +
      ' + VAT)' +
      (prepaid ? ' × ' + termMonths + (discountPct ? ' − ' + discountPct + '%' : '') : '') +
      '</p>' +
      '<p class="city-partner-quote-cities">' +
      count +
      ' ' +
      (count === 1 ? 'industry' : 'industries') +
      ' selected' +
      (prepaid ? '' : ' · renews monthly until you cancel') +
      '</p>';

    if (submitBtn) submitBtn.disabled = !slugs.length;
  }

  function renderNiches(niches) {
    if (!nicheListEl) return;
    var sorted = sortByName(niches || []);
    var available = sorted.filter(function (niche) {
      return niche.available;
    });

    if (!sorted.length) {
      nicheListEl.innerHTML =
        '<p class="city-partner-empty">No industries are configured yet. Check back soon.</p>';
      if (submitBtn) submitBtn.disabled = true;
      return;
    }

    if (!available.length) {
      nicheListEl.innerHTML =
        '<p class="city-partner-empty">No industries are open for checkout right now. Claimed industries are listed below.</p>';
    } else {
      nicheListEl.innerHTML = '';
    }

    nicheListEl.innerHTML += available
      .map(function (niche) {
        return (
          '<label class="city-partner-city">' +
          '<input type="checkbox" name="niche-partner-niche" value="' +
          esc(niche.slug) +
          '">' +
          '<span>' +
          esc(niche.name) +
          '</span>' +
          '</label>'
        );
      })
      .join('');

    nicheListEl.querySelectorAll('input[type="checkbox"]').forEach(function (input) {
      input.addEventListener('change', updateQuote);
    });
    updateQuote();
  }

  function formatAvailableCount(count) {
    if (!count) return 'None open';
    return count + ' available';
  }

  function renderAvailableList(niches) {
    var available = sortByName(
      (niches || []).filter(function (niche) {
        return niche.available;
      })
    );
    if (availableCountCheckoutEl) availableCountCheckoutEl.textContent = formatAvailableCount(available.length);
    if (availablePanelEl) {
      availablePanelEl.hidden = !(niches || []).length;
      if (available.length) availablePanelEl.open = true;
    }
  }

  function renderBooked(niches) {
    var booked = sortByName(
      (niches || []).filter(function (niche) {
        return niche.booked;
      })
    );
    var hasBooked = booked.length > 0;
    if (bookedWrapEl) bookedWrapEl.hidden = !hasBooked;
    if (!hasBooked) return;
    if (bookedListEl) bookedListEl.innerHTML = booked.map(bookedCardHtml).join('');
  }

  function loadAvailability() {
    setStatus('Loading available industries…');
    return fetch('/api/niche-partner')
      .then(readJsonResponse)
      .then(function (result) {
        var data = result.data;
        if (!result.ok || !data || !data.ok) {
          throw new Error((data && (data.message || data.error)) || 'Could not load industries');
        }
        state.niches = data.niches || [];
        state.pricing = data.pricing || null;
        state.isLaunch = data.isLaunch !== false;
        state.launchEnds = data.launchEnds || state.launchEnds;

        if (launchNoteEl && state.isLaunch) {
          var end = new Date(state.launchEnds);
          var label = end.toLocaleDateString('en-GB', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            timeZone: 'UTC',
          });
          var endEl = document.getElementById('niche-partner-launch-end');
          var endFootEl = document.getElementById('niche-partner-launch-end-foot');
          if (endEl) endEl.textContent = label;
          if (endFootEl) endFootEl.textContent = label;
          launchNoteEl.hidden = false;
        } else if (launchNoteEl) {
          launchNoteEl.hidden = true;
        }

        renderNiches(state.niches);
        renderAvailableList(state.niches);
        renderBooked(state.niches);
        setStatus('');
      })
      .catch(function (err) {
        setStatus(err.message || 'Could not load available industries', 'error');
      });
  }

  if (termOptionsEl) {
    termOptionsEl.querySelectorAll('input[name="niche-partner-term"]').forEach(function (input) {
      input.addEventListener('change', updateQuote);
    });
  }

  if (submitBtn) {
    submitBtn.addEventListener('click', function () {
      var slugs = selectedSlugs();
      var email = emailEl ? String(emailEl.value || '').trim() : '';
      var term = selectedTerm();
      if (!slugs.length) {
        setStatus('Select at least one industry.', 'error');
        return;
      }
      if (!email) {
        setStatus('Enter your work email to continue.', 'error');
        if (emailEl) emailEl.focus();
        return;
      }

      submitBtn.disabled = true;
      setStatus('Redirecting to secure checkout…');

      fetch('/api/niche-partner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          window.HubAffiliate && typeof window.HubAffiliate.withCode === 'function'
            ? window.HubAffiliate.withCode({ email: email, niches: slugs, termMonths: term })
            : { email: email, niches: slugs, termMonths: term }
        ),
      })
        .then(readJsonResponse)
        .then(function (result) {
          if (!result.ok || !result.data || !result.data.checkoutUrl) {
            throw new Error(
              (result.data && (result.data.message || result.data.error)) ||
                'Checkout could not be started'
            );
          }
          window.location.href = result.data.checkoutUrl;
        })
        .catch(function (err) {
          submitBtn.disabled = false;
          updateQuote();
          setStatus(err.message || 'Checkout failed. Try again in a moment.', 'error');
        });
    });
  }

  function scrollToPackage() {
    var pkg = document.getElementById('niche-partner-package');
    if (pkg && pkg.scrollIntoView) pkg.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function focusPackage() {
    var eventsTab = document.getElementById('ad-tab-events');
    if (eventsTab && !eventsTab.classList.contains('is-active')) {
      eventsTab.click();
      window.setTimeout(scrollToPackage, 180);
      return;
    }
    scrollToPackage();
  }

  var params = new URLSearchParams(window.location.search);
  var returnState = params.get('niche-partner');
  if (returnState === 'success') {
    var sessionId = params.get('session_id');
    if (sessionId) {
      setStatus('Confirming your payment…');
      fetch('/api/niche-partner?action=verify&session_id=' + encodeURIComponent(sessionId))
        .then(readJsonResponse)
        .then(function (result) {
          if (!result.ok || !result.data || !result.data.verified) {
            throw new Error(
              (result.data && (result.data.message || result.data.error)) ||
                'Payment could not be verified'
            );
          }
          if (result.data.finalized === false) {
            setStatus(
              'Payment received, but your industry page could not be reserved automatically. Email rosie@thenetworkeruk.com with your Stripe receipt and we will activate it straight away.',
              'error'
            );
            focusPackage();
            return;
          }
          setStatus(
            'Thanks, payment confirmed. Your industry pages are reserved and we have emailed next steps. Send logo and link to rosie@thenetworkeruk.com and we will publish once creative is approved.',
            'ok'
          );
          focusPackage();
        })
        .catch(function (err) {
          setStatus(
            err.message ||
              'Payment received. If this message persists, email rosie@thenetworkeruk.com with your checkout receipt.',
            'error'
          );
          focusPackage();
        });
    } else {
      setStatus(
        'Thanks, payment received. Your industry pages are reserved. Send logo and link to rosie@thenetworkeruk.com and we will publish once creative is approved.',
        'ok'
      );
      focusPackage();
    }
  } else if (returnState === 'cancelled') {
    setStatus('Checkout cancelled. Selected industries are still available if open.', '');
    focusPackage();
  }

  loadAvailability();
})();
