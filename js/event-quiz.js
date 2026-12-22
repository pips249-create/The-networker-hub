/**
 * Events browse shortlist quiz with teaser → email unlock.
 * Side tab pulses/bounces after idle browse or first filter use — modal opens
 * only when the visitor clicks the tab (never while they are typing in search).
 */
(function () {
  // Order: goal → days → times → industries → budget → format → location
  var STEPS = [
    'goals',
    'days',
    'times',
    'niches',
    'budgets',
    'formats',
    'location',
    'teaser',
    'results',
  ];
  var TEASER_INDEX = STEPS.indexOf('teaser');
  var RESULTS_INDEX = STEPS.indexOf('results');
  var PROMPT_KEY = 'hubEventQuizFilterPrompted';
  var DISMISS_KEY = 'hubEventQuizDismissed';
  var TAB_HIDE_KEY = 'hubEventQuizTabHidden';
  var LAST_MATCHES_KEY = 'hubEventQuizLastMatches';
  var ARRIVAL_PULSE_KEY = 'hubEventQuizArrivalPulse';
  var ARRIVAL_PULSE_DELAY_MS = 3000;
  /** Auto-open after this long on browse with no event click (once per session). */
  var IDLE_PROMPT_MS = 20000;
  var clickedBrowseEvent = false;
  var idlePromptTimer = null;
  var state = {
    stepIndex: 0,
    preferences: {
      goals: [],
      days: [],
      times: [],
      niches: [],
      industryMix: 'both',
      profileIndustry: '',
      budgets: [],
      formats: [],
      distances: [],
      location: '',
    },
    openedMatchIds: {},
    profile: {
      jobTitle: '',
      industry: '',
      location: '',
    },
    summary: null,
    teaser: [],
    matches: [],
    email: '',
    name: '',
    registerUrl: '',
    filterPrompted: false,
    sessionUser: null,
    sessionPrefillStarted: false,
  };

  function el(id) {
    return document.getElementById(id);
  }

  function checkedValues(name) {
    return Array.prototype.slice
      .call(document.querySelectorAll('input[name="' + name + '"]:checked'))
      .map(function (input) {
        return String(input.value || '').trim();
      })
      .filter(Boolean);
  }

  function setChecked(name, values) {
    var set = {};
    (values || []).forEach(function (v) {
      set[v] = true;
    });
    Array.prototype.forEach.call(document.querySelectorAll('input[name="' + name + '"]'), function (input) {
      input.checked = !!set[input.value];
    });
  }

  function setStatus(text, tone) {
    var status = el('event-quiz-status');
    if (!status) return;
    status.hidden = !text;
    status.textContent = text || '';
    status.className =
      'event-quiz-status' + (tone === 'ok' ? ' is-ok' : tone === 'error' ? ' is-error' : '');
  }

  function storageGet(key) {
    try {
      return window.localStorage.getItem(key) === '1' || window.sessionStorage.getItem(key) === '1';
    } catch (e) {
      return false;
    }
  }

  function storageSet(key, permanent) {
    try {
      (permanent ? window.localStorage : window.sessionStorage).setItem(key, '1');
    } catch (e) {
      /* ignore */
    }
  }

  function questionCount() {
    return wantsOnlineOnly() ? 6 : 7;
  }

  function formatsFromDom() {
    var mix = document.querySelector('input[name="event-quiz-formats"]:checked');
    var val = mix ? String(mix.value || '').trim() : '';
    if (val === 'in-person') return ['in-person'];
    if (val === 'online') return ['online'];
    if (val === 'both') return ['in-person', 'online'];
    return (state.preferences.formats || []).slice();
  }

  function wantsOnlineOnly() {
    var formats = formatsFromDom();
    return formats.length === 1 && formats[0] === 'online';
  }

  function lastQuestionIndex() {
    return wantsOnlineOnly() ? STEPS.indexOf('formats') : STEPS.indexOf('location');
  }

  function updateProgress() {
    var nodes = document.querySelectorAll('[data-event-quiz-progress]');
    var qCount = questionCount();
    var currentQ = Math.min(state.stepIndex, qCount - 1);
    nodes.forEach(function (node, i) {
      node.hidden = i >= qCount;
      node.classList.toggle('is-done', i < currentQ);
      node.classList.toggle('is-current', i === currentQ && state.stepIndex < qCount);
    });
  }

  function showStep(index) {
    state.stepIndex = Math.max(0, Math.min(index, STEPS.length - 1));
    STEPS.forEach(function (id, i) {
      var step = el('event-quiz-step-' + id);
      if (step) step.hidden = i !== state.stepIndex;
    });
    updateProgress();
    // Title/lede only on the first question — later steps lead with the question.
    var intro = el('event-quiz-intro');
    if (intro) intro.hidden = state.stepIndex !== 0;
    var panel = document.querySelector('.event-quiz-panel');
    if (panel) {
      panel.classList.toggle('is-compact', state.stepIndex !== 0);
      panel.scrollTop = 0;
    }
    var nav = el('event-quiz-nav-actions');
    if (nav) nav.hidden = state.stepIndex >= TEASER_INDEX;
    var back = el('event-quiz-back');
    if (back) {
      back.hidden = state.stepIndex === 0 || state.stepIndex >= TEASER_INDEX;
    }
    var next = el('event-quiz-next');
    if (next) {
      next.hidden = state.stepIndex >= TEASER_INDEX;
      next.disabled = false;
      next.textContent =
        state.stepIndex === lastQuestionIndex() ? 'See matches' : 'Next';
    }
  }

  function ensureIndustryPickOptions() {
    var select = el('event-quiz-industry-pick');
    var otherWrap = el('event-quiz-industry-other-wrap');
    var otherInput = el('event-quiz-industry-other');
    if (!select || !window.HubProfileIndustries) return;
    if (select.dataset.profileIndustriesReady === '1') return;
    window.HubProfileIndustries.applyIndustrySelection(select, otherWrap, otherInput, '');
    window.HubProfileIndustries.bindIndustryOther(select, otherWrap, otherInput, { required: false });
    select.dataset.profileIndustriesReady = '1';
  }

  function resolveQuizProfileIndustry() {
    var select = el('event-quiz-industry-pick');
    var otherInput = el('event-quiz-industry-other');
    if (!select) return '';
    if (window.HubProfileIndustries && window.HubProfileIndustries.resolveIndustryValue) {
      return window.HubProfileIndustries.resolveIndustryValue(select, otherInput);
    }
    return String(select.value || '').trim();
  }

  function mapProfileIndustryToNiches(profileIndustry) {
    if (
      window.HubProfileIndustryNicheMap &&
      window.HubProfileIndustryNicheMap.profileIndustryToNicheIds
    ) {
      return window.HubProfileIndustryNicheMap.profileIndustryToNicheIds(profileIndustry);
    }
    return [];
  }

  function syncIndustryMixVisibility() {
    ensureIndustryPickOptions();
    var wrap = el('event-quiz-industry-wrap');
    var select = el('event-quiz-industry-pick');
    var otherWrap = el('event-quiz-industry-other-wrap');
    var otherInput = el('event-quiz-industry-other');
    if (!wrap) return;
    var mix = document.querySelector('input[name="event-quiz-industry-mix"]:checked');
    var mixVal = mix ? String(mix.value || '') : '';
    var needsIndustry = mixVal === 'specific' || mixVal === 'both';
    wrap.hidden = !needsIndustry;
    if (select) {
      select.required = needsIndustry;
      if (!needsIndustry) {
        select.value = '';
        if (window.HubProfileIndustries && window.HubProfileIndustries.syncIndustryOther) {
          window.HubProfileIndustries.syncIndustryOther(select, otherWrap, otherInput, {
            clear: true,
            required: false,
          });
        } else if (otherWrap) {
          otherWrap.hidden = true;
          if (otherInput) otherInput.value = '';
        }
      } else if (window.HubProfileIndustries && window.HubProfileIndustries.syncIndustryOther) {
        window.HubProfileIndustries.syncIndustryOther(select, otherWrap, otherInput, {
          required: false,
        });
      }
    }
  }

  function resetQuizAnswers() {
    Array.prototype.forEach.call(
      document.querySelectorAll(
        '#event-quiz-modal input[type="checkbox"], #event-quiz-modal input[type="radio"]'
      ),
      function (input) {
        // Keep unlock profile fields if they’ve typed them.
        if (input.closest('#event-quiz-unlock-form')) return;
        input.checked = false;
      }
    );
    var loc = el('event-quiz-location');
    if (loc) loc.value = '';
    var industryPick = el('event-quiz-industry-pick');
    var industryOther = el('event-quiz-industry-other');
    if (industryPick) industryPick.value = '';
    if (industryOther) industryOther.value = '';
    state.preferences = {
      goals: [],
      days: [],
      times: [],
      niches: [],
      industryMix: 'open',
      profileIndustry: '',
      budgets: [],
      formats: [],
      distances: [],
      location: '',
    };
    state.stepIndex = 0;
    state.teaser = [];
    state.matches = [];
    state.summary = { total: 0, exact: 0, close: 0, stretch: 0 };
    state.openedMatchIds = {};
    syncIndustryMixVisibility();
  }

  function startFreshQuiz() {
    hideMoreNudge();
    resetQuizAnswers();
    openModal();
  }

  function openModal() {
    var modal = el('event-quiz-modal');
    if (!modal) return;
    hideMoreNudge();
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    showStep(state.stepIndex);
    syncIndustryMixVisibility();
    var closeBtn = el('event-quiz-close');
    if (closeBtn) closeBtn.focus();
    var tab = el('event-quiz-tab');
    if (tab) tab.classList.remove('is-pulse');
    var reopen = el('event-quiz-reopen');
    if (reopen) reopen.classList.remove('is-pulse');
    if (!state.openTracked) {
      state.openTracked = true;
      postQuiz({ action: 'opened' }).catch(function () {});
    }
    // Prefill in background — never block advancing through questions.
    if (!state.sessionPrefillStarted) {
      state.sessionPrefillStarted = true;
      maybePrefillSignedIn();
    }
  }

  function closeModal() {
    var modal = el('event-quiz-modal');
    if (!modal) return;
    modal.hidden = true;
    document.body.style.overflow = '';
    setStatus('');
  }

  function hideSideTab() {
    // Session only — permanent hide made the tab vanish on event pages forever.
    storageSet(TAB_HIDE_KEY, false);
    var wrap = el('event-quiz-tab-wrap');
    if (wrap) wrap.hidden = true;
  }

  function collectQuestionAnswers() {
    var goalRadios = document.querySelectorAll('input[name="event-quiz-goals"]:checked');
    state.preferences.goals = Array.prototype.slice
      .call(goalRadios)
      .map(function (input) {
        return String(input.value || '').trim();
      })
      .filter(Boolean);
    state.preferences.days = checkedValues('event-quiz-days');
    state.preferences.times = checkedValues('event-quiz-times');
    var mixRadio = document.querySelector('input[name="event-quiz-industry-mix"]:checked');
    var mixVal = mixRadio ? String(mixRadio.value || '').trim() : '';
    state.preferences.industryMix = mixVal || 'open';
    var profileIndustry =
      mixVal === 'specific' || mixVal === 'both' ? resolveQuizProfileIndustry() : '';
    if (
      window.HubProfileIndustries &&
      window.HubProfileIndustries.isBareOther &&
      window.HubProfileIndustries.isBareOther(profileIndustry)
    ) {
      profileIndustry = '';
    }
    state.preferences.profileIndustry = profileIndustry;
    var extras = checkedValues('event-quiz-extras');
    var niches = mapProfileIndustryToNiches(profileIndustry).slice();
    extras.forEach(function (id) {
      if (niches.indexOf(id) === -1) niches.push(id);
    });
    state.preferences.niches = niches;
    state.preferences.budgets = checkedValues('event-quiz-budgets');
    state.preferences.formats = formatsFromDom();
    // Distance is single-choice radios.
    var distRadios = document.querySelectorAll('input[name="event-quiz-distances"]:checked');
    state.preferences.distances = Array.prototype.slice
      .call(distRadios)
      .map(function (input) {
        return String(input.value || '').trim();
      })
      .filter(Boolean);
    var locationInput = el('event-quiz-location');
    state.preferences.location = locationInput ? String(locationInput.value || '').trim() : '';
    // Online-only: skip travel radius — match anywhere online.
    if (
      state.preferences.formats.length === 1 &&
      state.preferences.formats[0] === 'online'
    ) {
      state.preferences.distances = ['anywhere'];
      state.preferences.location = state.preferences.location || '';
    }
  }

  function validateCurrentStep() {
    collectQuestionAnswers();
    var step = STEPS[state.stepIndex];
    if (step === 'goals' && !state.preferences.goals.length) {
      setStatus('Pick what you want most.', 'error');
      return false;
    }
    if (step === 'days' && !state.preferences.days.length) {
      setStatus('Pick at least one day.', 'error');
      return false;
    }
    if (step === 'times' && !state.preferences.times.length) {
      setStatus('Pick at least one time of day.', 'error');
      return false;
    }
    if (step === 'niches') {
      if (!state.preferences.industryMix) {
        setStatus('Choose open events, industry specific, or both.', 'error');
        return false;
      }
      if (
        (state.preferences.industryMix === 'specific' ||
          state.preferences.industryMix === 'both') &&
        !String(state.preferences.profileIndustry || '').trim()
      ) {
        var industrySelect = el('event-quiz-industry-pick');
        var otherInput = el('event-quiz-industry-other');
        if (industrySelect && industrySelect.value === 'Other') {
          setStatus('Tell us your industry.', 'error');
          if (otherInput) otherInput.focus();
        } else {
          setStatus('Select your industry from the list.', 'error');
          if (industrySelect) industrySelect.focus();
        }
        return false;
      }
    }
    if (step === 'budgets' && !state.preferences.budgets.length) {
      setStatus('Pick at least one budget range.', 'error');
      return false;
    }
    if (step === 'formats' && !state.preferences.formats.length) {
      setStatus('Choose in person, online, or both.', 'error');
      return false;
    }
    if (step === 'location') {
      if (!state.preferences.distances.length) {
        setStatus('Pick how far you’ll travel for in-person, or Not bothered.', 'error');
        return false;
      }
    }
    setStatus('');
    return true;
  }

  function weekdayLabel(id) {
    var map = {
      mon: 'Mon',
      tue: 'Tue',
      wed: 'Wed',
      thu: 'Thu',
      fri: 'Fri',
      sat: 'Sat',
      sun: 'Sun',
    };
    return map[id] || id || '';
  }

  function timeLabel(id) {
    var map = {
      'early-morning': 'early morning',
      morning: 'morning',
      afternoon: 'afternoon',
      evening: 'evening',
    };
    return map[id] || id || '';
  }

  function tierLabel(tier) {
    if (tier === 'exact') return 'Exact match';
    if (tier === 'close') return 'Close match';
    return 'Worth a look';
  }

  function renderTeaserLoading() {
    var stats = el('event-quiz-teaser-stats');
    if (stats) stats.innerHTML = '';
    var list = el('event-quiz-teaser-list');
    if (list) {
      list.innerHTML =
        '<div class="event-quiz-teaser-card is-loading"><p>Finding events that fit…</p><small>This can take a few seconds on a slow local server</small></div>';
    }
    var label = el('event-quiz-teaser-label');
    if (label) label.textContent = 'Finding your matches…';
    var hint = el('event-quiz-teaser-hint');
    if (hint) hint.textContent = 'Hang on — ranking events against your answers.';
    var form = el('event-quiz-unlock-form');
    if (form) form.hidden = true;
  }

  function renderTeaser(summary, teaser) {
    var stats = el('event-quiz-teaser-stats');
    if (stats) {
      stats.innerHTML =
        '<div class="event-quiz-stat"><strong>' +
        String((summary && summary.exact) || 0) +
        '</strong><span>Exact</span></div>' +
        '<div class="event-quiz-stat"><strong>' +
        String((summary && summary.close) || 0) +
        '</strong><span>Close</span></div>' +
        '<div class="event-quiz-stat"><strong>' +
        String((summary && summary.stretch) || 0) +
        '</strong><span>Stretch</span></div>';
    }
    var label = el('event-quiz-teaser-label');
    if (label) {
      label.textContent = summary && summary.total ? 'Here’s a taste' : 'No strong matches yet';
    }
    var hint = el('event-quiz-teaser-hint');
    if (hint) {
      hint.textContent =
        summary && summary.total
          ? 'Preview first — then unlock the full shortlist with name and email.'
          : 'Try going back to widen days, budget, or distance.';
    }
    var list = el('event-quiz-teaser-list');
    if (list) {
      if (!teaser || !teaser.length) {
        list.innerHTML =
          '<p class="event-quiz-lede">Try widening days, budget, or distance for more options.</p>';
      } else {
        list.innerHTML = teaser
          .slice(0, 3)
          .map(function (item, idx) {
            var when =
              weekdayLabel(item.weekday) +
              (item.dateShort ? ' ' + item.dateShort : '') +
              ' · ' +
              timeLabel(item.timeBucket);
            var meta =
              when +
              ' · ' +
              (item.city || 'UK') +
              ' · ' +
              (item.format === 'online' ? 'Online' : 'In person');
            if (item.recurring) meta += ' · Next date';
            return (
              '<div class="event-quiz-teaser-card">' +
              (idx === 0
                ? '<div class="event-quiz-teaser-kicker">Here’s one</div>'
                : '') +
              '<p class="event-quiz-teaser-meta">' +
              meta.replace(/</g, '&lt;') +
              '</p>' +
              '<p class="event-quiz-teaser-blur">Group &amp; title hidden until unlock</p>' +
              '<small>' +
              tierLabel(item.tier) +
              '</small></div>'
            );
          })
          .join('');
      }
    }
    updateUnlockUi();
  }

  function prefillProfileFromPreferences() {
    // Location comes from the quiz step — never ask again on unlock.
    var loc = el('event-quiz-profile-location');
    if (loc) loc.value = state.preferences.location || '';
    var industry = el('event-quiz-industry');
    if (industry && !String(industry.value || '').trim()) {
      var profileIndustry = String(state.preferences.profileIndustry || '').trim();
      if (profileIndustry) industry.value = profileIndustry;
    }
  }

  function updateUnlockUi() {
    var form = el('event-quiz-unlock-form');
    var signedBanner = el('event-quiz-signed-in-unlock');
    var guestFields = el('event-quiz-guest-fields');
    var guestFine = el('event-quiz-guest-fine');
    var unlockSubmit = el('event-quiz-unlock-submit');
    var signedBtn = el('event-quiz-signed-in-submit');
    var nameInput = el('event-quiz-name');
    var emailInput = el('event-quiz-email');
    var user = state.sessionUser;
    if (form) form.hidden = false;
    prefillProfileFromPreferences();
    if (user && user.email) {
      if (signedBanner) {
        signedBanner.hidden = false;
        var copy = el('event-quiz-signed-in-copy');
        if (copy) {
          copy.textContent =
            'Signed in as ' +
            (user.name || user.email) +
            ' — view your shortlist now.';
        }
      }
      if (guestFields) guestFields.hidden = true;
      if (guestFine) guestFine.hidden = true;
      if (unlockSubmit) unlockSubmit.hidden = true;
      if (signedBtn) signedBtn.hidden = false;
      if (nameInput) {
        nameInput.required = false;
        if (!nameInput.value) nameInput.value = user.name || '';
      }
      if (emailInput) {
        emailInput.required = false;
        if (!emailInput.value) emailInput.value = user.email || '';
      }
    } else {
      if (signedBanner) signedBanner.hidden = true;
      if (guestFields) guestFields.hidden = false;
      if (guestFine) guestFine.hidden = false;
      if (unlockSubmit) unlockSubmit.hidden = false;
      if (signedBtn) signedBtn.hidden = true;
      if (nameInput) nameInput.required = true;
      if (emailInput) emailInput.required = true;
    }
  }

  function matchKey(m) {
    if (!m) return '';
    return String(m.id || m.url || m.slug || m.title || '').trim();
  }

  function saveLastMatches(matches, summary) {
    try {
      window.sessionStorage.setItem(
        LAST_MATCHES_KEY,
        JSON.stringify({
          at: Date.now(),
          summary: summary || state.summary,
          matches: matches || [],
          preferences: state.preferences,
          profile: state.profile,
          openedMatchIds: state.openedMatchIds || {},
        })
      );
    } catch (e) {
      /* ignore */
    }
    updateReopenUi();
  }

  function loadLastMatches() {
    try {
      var raw = window.sessionStorage.getItem(LAST_MATCHES_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && parsed.openedMatchIds && typeof parsed.openedMatchIds === 'object') {
        state.openedMatchIds = Object.assign(
          {},
          parsed.openedMatchIds,
          state.openedMatchIds || {}
        );
      }
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function persistOpenedMatches() {
    var last = null;
    try {
      var raw = window.sessionStorage.getItem(LAST_MATCHES_KEY);
      last = raw ? JSON.parse(raw) : null;
    } catch (e) {
      last = null;
    }
    if (!last || !last.matches) return;
    last.openedMatchIds = state.openedMatchIds || {};
    try {
      window.sessionStorage.setItem(LAST_MATCHES_KEY, JSON.stringify(last));
    } catch (e) {
      /* ignore */
    }
  }

  function remainingMatchCount() {
    var last = null;
    try {
      var raw = window.sessionStorage.getItem(LAST_MATCHES_KEY);
      last = raw ? JSON.parse(raw) : null;
    } catch (e) {
      last = null;
    }
    var matches =
      state.matches && state.matches.length
        ? state.matches
        : last && last.matches
          ? last.matches
          : [];
    var opened = Object.assign(
      {},
      (last && last.openedMatchIds) || {},
      state.openedMatchIds || {}
    );
    state.openedMatchIds = opened;
    return matches.filter(function (m) {
      var id = matchKey(m);
      return id && !opened[id];
    }).length;
  }

  function hideMoreNudge() {
    var nudge = el('event-quiz-more-nudge');
    if (nudge) nudge.hidden = true;
  }

  function showMoreNudge() {
    var remaining = remainingMatchCount();
    var nudge = el('event-quiz-more-nudge');
    var copy = el('event-quiz-more-nudge-copy');
    updateReopenUi();
    if (!nudge || remaining < 1) {
      hideMoreNudge();
      return;
    }
    if (copy) {
      copy.textContent =
        remaining === 1
          ? '1 more match waiting'
          : remaining + ' more matches waiting';
    }
    nudge.hidden = false;
  }

  function updateReopenUi() {
    var btn = el('event-quiz-reopen');
    var tab = el('event-quiz-tab');
    if (!btn) return;
    var last = loadLastMatches();
    var has = !!(last && last.matches && last.matches.length);
    // One side tab: matches take over; Match me returns only when there’s nothing saved.
    btn.hidden = !has;
    if (tab) tab.hidden = has;
    if (!has) return;
    var total = last.matches.length;
    var remaining = remainingMatchCount();
    if (remaining <= 0) {
      btn.textContent = 'Your shortlist';
    } else if (remaining < total) {
      btn.textContent =
        remaining === 1 ? '1 more match' : remaining + ' more matches';
    } else {
      btn.textContent =
        total === 1 ? '1 match waiting' : total + ' matches waiting';
    }
  }

  function reopenLastMatches() {
    hideMoreNudge();
    var last = loadLastMatches();
    if (!last || !last.matches || !last.matches.length) return;
    state.matches = last.matches;
    state.summary = last.summary || state.summary;
    state.preferences = last.preferences || state.preferences;
    state.profile = last.profile || state.profile;
    if (last.openedMatchIds) {
      state.openedMatchIds = Object.assign({}, last.openedMatchIds, state.openedMatchIds || {});
    }
    renderResults(state.matches);
    openModal();
    showStep(RESULTS_INDEX);
    setStatus('Showing your previous shortlist from this visit.', 'ok');
  }

  function onOpenMatchFromResults(anchor) {
    if (!anchor) return;
    var card = anchor.closest('.event-quiz-result-card');
    var id =
      (card && card.getAttribute('data-match-id')) ||
      String((anchor.getAttribute && anchor.getAttribute('href')) || '').trim();
    if (id) {
      state.openedMatchIds[id] = true;
      persistOpenedMatches();
      updateReopenUi();
    }
    window.setTimeout(function () {
      closeModal();
      showMoreNudge();
      var reopen = el('event-quiz-reopen');
      if (reopen && !reopen.hidden) reopen.classList.add('is-pulse');
      var tab = el('event-quiz-tab');
      if (tab) tab.classList.add('is-pulse');
    }, 120);
  }

  function saveMatchesToAccount(matches) {
    if (!state.sessionUser || !window.HubFavourites || !window.HubFavourites.toggle) {
      return Promise.resolve(0);
    }
    var ids = (matches || [])
      .map(function (m) {
        return String(m.id || '').trim();
      })
      .filter(Boolean)
      .slice(0, 8);
    var saved = 0;
    var chain = Promise.resolve();
    ids.forEach(function (id) {
      chain = chain.then(function () {
        if (window.HubFavourites.isSaved && window.HubFavourites.isSaved(id)) {
          saved += 1;
          return;
        }
        return window.HubFavourites.toggle(id).then(function (on) {
          if (on) saved += 1;
        });
      });
    });
    return chain.then(function () {
      return saved;
    });
  }

  function renderResults(matches) {
    var list = el('event-quiz-results');
    if (!list) return;
    if (!matches || !matches.length) {
      list.innerHTML =
        '<p class="event-quiz-lede">Nothing strong enough yet. New events are added all the time — browse the full list, or come back soon and try again.</p>';
      return;
    }
    list.innerHTML = matches
      .map(function (m) {
        var reasonsHtml = '';
        if (m.reasons && m.reasons.length) {
          reasonsHtml =
            '<div class="event-quiz-result-gaps" role="note">' +
            '<span class="event-quiz-result-gaps-label">Not an exact fit</span>' +
            '<ul class="event-quiz-result-gaps-list">' +
            m.reasons
              .map(function (r) {
                return '<li>' + String(r).replace(/</g, '&lt;') + '</li>';
              })
              .join('') +
            '</ul></div>';
        } else {
          reasonsHtml =
            '<div class="event-quiz-result-exact-note">Matches what you asked for</div>';
        }
        var dateLine = String(m.dateLine || '').trim();
        var city = String(m.city || '').trim();
        var cityAlreadyInDate =
          city && dateLine.toLocaleLowerCase('en-GB').indexOf(city.toLocaleLowerCase('en-GB')) !== -1;
        var metaParts = [dateLine];
        if (city && !cityAlreadyInDate) metaParts.push(city);
        if (m.organiser) metaParts.push(m.organiser);
        if (m.price) metaParts.push(m.price);
        if (m.recurring) metaParts.push('Next date');
        var meta = metaParts.filter(Boolean).join(' · ');
        var img = m.image
          ? '<img class="event-quiz-result-img" src="' +
            String(m.image).replace(/"/g, '&quot;') +
            '" alt="" loading="lazy" width="72" height="72">'
          : '<div class="event-quiz-result-img is-placeholder" aria-hidden="true"></div>';
        var desc = m.description
          ? '<p class="event-quiz-result-desc">' +
            String(m.description).replace(/</g, '&lt;') +
            '</p>'
          : '';
        var matchId = matchKey(m);
        var opened = !!(matchId && state.openedMatchIds && state.openedMatchIds[matchId]);
        return (
          '<article class="event-quiz-result-card' +
          (m.reasons && m.reasons.length ? ' has-gaps' : ' is-exact') +
          (opened ? ' is-opened' : '') +
          '" data-match-id="' +
          matchId.replace(/"/g, '&quot;') +
          '">' +
          '<div class="event-quiz-result-media">' +
          img +
          '</div>' +
          '<div class="event-quiz-result-body">' +
          '<div class="event-quiz-result-tier">' +
          tierLabel(m.tier) +
          (opened ? ' · Opened' : '') +
          '</div>' +
          '<div class="event-quiz-result-title">' +
          String(m.title || 'Event').replace(/</g, '&lt;') +
          '</div>' +
          '<div class="event-quiz-result-meta">' +
          String(meta).replace(/</g, '&lt;') +
          '</div>' +
          desc +
          reasonsHtml +
          '<a class="event-quiz-result-open" href="' +
          String(m.url || '/events/').replace(/"/g, '&quot;') +
          '" target="_blank" rel="noopener noreferrer">' +
          (opened ? 'Open again' : 'Open event details') +
          '</a>' +
          '</div></article>'
        );
      })
      .join('');
  }

  function postQuiz(payload) {
    return fetch('/api/auth/event-quiz', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then(function (res) {
      return res.json().then(function (data) {
        return { ok: res.ok, status: res.status, data: data || {} };
      });
    });
  }

  function ensureSessionReady() {
    if (state.sessionUser && state.sessionUser.email) return Promise.resolve();
    return maybePrefillSignedIn();
  }

  function runTeaser() {
    collectQuestionAnswers();
    // Advance immediately — don't leave people staring at Matching… on the last question.
    renderTeaserLoading();
    showStep(TEASER_INDEX);
    setStatus('Finding events…');
    return ensureSessionReady()
      .then(function () {
        // Signed-in: one reveal match — skip locked teaser + second unlock round-trip.
        if (state.sessionUser && state.sessionUser.email) {
          return runUnlock(null, { statusText: 'Finding events…', buttonText: 'Finding…' });
        }
        return postQuiz({
          action: 'teaser',
          preferences: state.preferences,
        }).then(function (res) {
          if (!res.ok) {
            setStatus((res.data && res.data.message) || 'Could not match events.', 'error');
            var label = el('event-quiz-teaser-label');
            if (label) label.textContent = 'Couldn’t finish matching';
            return;
          }
          state.summary = res.data.summary || { total: 0, exact: 0, close: 0, stretch: 0 };
          state.teaser = res.data.teaser || [];
          renderTeaser(state.summary, state.teaser);
          setStatus(
            state.summary.total
              ? state.summary.total + ' matches ready.'
              : (res.data && res.data.message) || '',
            state.summary.total ? 'ok' : ''
          );
        });
      })
      .catch(function () {
        setStatus('Could not reach the server. Try again.', 'error');
      });
  }

  function collectProfileFields() {
    var job = el('event-quiz-job-title');
    var industry = el('event-quiz-industry');
    var loc = el('event-quiz-profile-location');
    var industryValue = industry ? String(industry.value || '').trim() : '';
    if (!industryValue) industryValue = String(state.preferences.profileIndustry || '').trim();
    state.profile = {
      jobTitle: job ? String(job.value || '').trim() : '',
      industry: industryValue,
      location:
        (loc ? String(loc.value || '').trim() : '') ||
        state.preferences.location ||
        '',
    };
    return state.profile;
  }

  function buildRegisterUrl(email, name, profile) {
    var params = new URLSearchParams();
    if (email) params.set('email', email);
    if (name) params.set('name', name);
    if (profile && profile.location) params.set('location', profile.location);
    // Register form uses company; pass industry / job title as a useful prefill.
    if (profile && (profile.industry || profile.jobTitle)) {
      params.set('company', profile.industry || profile.jobTitle);
    }
    if (profile && profile.jobTitle) params.set('jobTitle', profile.jobTitle);
    params.set('marketing', '1');
    params.set('signupSource', 'events_quiz');
    params.set('next', '/account/#overview');
    return '/register?' + params.toString();
  }

  function applyAccountCta(savedCount) {
    var account = el('event-quiz-account-link');
    var accountWrap = el('event-quiz-account-cta');
    var accountCopy = el('event-quiz-account-copy');
    if (state.sessionUser && state.sessionUser.email) {
      if (accountWrap) accountWrap.hidden = false;
      if (accountCopy) {
        accountCopy.textContent =
          (savedCount
            ? 'Saved ' + savedCount + ' to your account. '
            : 'Your shortlist is ready. ') +
          'Open your account to revisit them anytime.';
      }
      if (account) {
        account.href = '/account/#overview';
        account.textContent = 'Open my account →';
      }
      return;
    }
    if (accountWrap) accountWrap.hidden = false;
    if (accountCopy) {
      accountCopy.textContent =
        'Create a free account to save this shortlist, finish your profile for TINA, and get alerts.';
    }
    if (account) {
      account.href = state.registerUrl;
      account.textContent = 'Create a free account →';
    }
  }

  function runUnlock(e, opts) {
    if (e && e.preventDefault) e.preventDefault();
    var options = opts || {};
    var nameInput = el('event-quiz-name');
    var emailInput = el('event-quiz-email');
    var name = nameInput ? String(nameInput.value || '').trim() : '';
    var email = emailInput ? String(emailInput.value || '').trim() : '';
    var profile = collectProfileFields();
    if (state.sessionUser && state.sessionUser.email) {
      name = name || state.sessionUser.name || 'Member';
      email = email || state.sessionUser.email;
      if (nameInput && !nameInput.value) nameInput.value = name;
      if (emailInput && !emailInput.value) emailInput.value = email;
    }
    if (!name || name.length < 2) {
      setStatus('Enter your name.', 'error');
      if (nameInput) nameInput.focus();
      return Promise.resolve();
    }
    if (!email) {
      setStatus('Enter your email.', 'error');
      if (emailInput) emailInput.focus();
      return Promise.resolve();
    }
    var submit = el('event-quiz-unlock-submit');
    var signedBtn = el('event-quiz-signed-in-submit');
    var busyLabel = options.buttonText || 'Unlocking…';
    [submit, signedBtn].forEach(function (btn) {
      if (!btn) return;
      btn.disabled = true;
      btn.textContent = busyLabel;
    });
    setStatus(options.statusText || 'Unlocking your shortlist…');
    var prefs = Object.assign({}, state.preferences, {
      jobTitle: profile.jobTitle,
      profileIndustry: profile.industry,
      profileLocation: profile.location,
    });
    // Guests hydrate the teaser ids (fast). Signed-in direct path has no teaser — full reveal once.
    var matchIds = (state.teaser || [])
      .map(function (item) {
        return item && item.id ? String(item.id) : '';
      })
      .filter(Boolean);
    if (!matchIds.length && state.matches && state.matches.length) {
      matchIds = state.matches
        .map(function (item) {
          return item && item.id ? String(item.id) : '';
        })
        .filter(Boolean);
    }
    return postQuiz({
      action: 'unlock',
      name: name,
      email: email,
      preferences: prefs,
      location: profile.location || state.preferences.location,
      matchIds: matchIds,
      source: 'events_quiz',
    })
      .then(function (res) {
        if (!res.ok) {
          setStatus((res.data && res.data.message) || 'Could not unlock results.', 'error');
          return null;
        }
        state.name = res.data.name || name;
        state.email = res.data.email || email;
        state.matches = res.data.matches || [];
        state.summary = res.data.summary || state.summary;
        state.registerUrl =
          res.data.registerUrl || buildRegisterUrl(state.email, state.name, profile);
        // Prefer account overview after join so they land somewhere useful.
        if (state.registerUrl.indexOf('next=') === -1) {
          state.registerUrl +=
            (state.registerUrl.indexOf('?') >= 0 ? '&' : '?') +
            'next=' +
            encodeURIComponent('/account/#overview');
        }
        state.openedMatchIds = {};
        saveLastMatches(state.matches, state.summary);
        renderResults(state.matches);
        applyAccountCta(0);
        setStatus((res.data && res.data.message) || 'Your matches are ready.', 'ok');
        showStep(RESULTS_INDEX);
        // Favourites can finish in the background — don’t hold the shortlist behind them.
        saveMatchesToAccount(state.matches)
          .then(function (savedCount) {
            applyAccountCta(savedCount);
          })
          .catch(function () {
            /* ignore */
          });
        return res;
      })
      .catch(function () {
        setStatus('Could not reach the server. Try again.', 'error');
      })
      .then(function () {
        if (submit) {
          submit.disabled = false;
          submit.textContent = 'Get my results';
        }
        if (signedBtn) {
          signedBtn.disabled = false;
          signedBtn.textContent = 'View my matches';
        }
      });
  }

  function onNext() {
    if (!validateCurrentStep()) return;
    if (state.stepIndex === lastQuestionIndex()) {
      runTeaser();
      return;
    }
    var next = state.stepIndex + 1;
    // Online-only skips the in-person location / distance step.
    if (STEPS[next] === 'location' && wantsOnlineOnly()) {
      runTeaser();
      return;
    }
    showStep(next);
  }

  function onBack() {
    setStatus('');
    if (state.stepIndex === TEASER_INDEX || state.stepIndex === RESULTS_INDEX) {
      showStep(lastQuestionIndex());
      return;
    }
    if (state.stepIndex > 0 && state.stepIndex < TEASER_INDEX) {
      var prev = state.stepIndex - 1;
      if (STEPS[prev] === 'location' && wantsOnlineOnly()) {
        prev = STEPS.indexOf('formats');
      }
      showStep(prev);
    }
  }

  function maybePrefillSignedIn() {
    return fetch('/api/auth/session', { credentials: 'include' })
      .then(function (res) {
        return res.json().catch(function () {
          return null;
        });
      })
      .then(function (data) {
        if (!data || !data.user) {
          state.sessionUser = null;
          return;
        }
        state.sessionUser = data.user;
        var emailInput = el('event-quiz-email');
        var nameInput = el('event-quiz-name');
        if (emailInput && data.user.email && !emailInput.value) {
          emailInput.value = data.user.email;
        }
        if (nameInput && data.user.name && !nameInput.value) {
          nameInput.value = data.user.name;
        }
        updateUnlockUi();
      })
      .catch(function () {
        /* ignore */
      });
  }

  function hasMeaningfulFilter() {
    var search = el('search');
    var postcode = el('postcode');
    var freeOnly = el('filter-free-only');
    var priceMin = el('price-min-input');
    var priceMax = el('price-max-input');
    var dateRange = el('date-range');
    if (search && String(search.value || '').trim().length >= 2) return true;
    if (postcode && String(postcode.value || '').trim().length >= 2) return true;
    if (freeOnly && freeOnly.checked) return true;
    if (priceMin && String(priceMin.value || '').trim() !== '') return true;
    if (priceMax && String(priceMax.value || '').trim() !== '') return true;
    if (dateRange && String(dateRange.value || '').trim() && dateRange.value !== 'Any date') {
      return true;
    }
    var typePressed = document.querySelector(
      '#event-type-chips button[aria-pressed="true"]:not([data-type="all"])'
    );
    if (typePressed) return true;
    return false;
  }

  function alreadyHasShortlist() {
    return !!loadLastMatches();
  }

  function canAutoPrompt() {
    if (state.filterPrompted || storageGet(PROMPT_KEY) || storageGet(DISMISS_KEY)) return false;
    if (storageGet(TAB_HIDE_KEY)) return false;
    if (alreadyHasShortlist()) return false;
    var modal = el('event-quiz-modal');
    if (modal && !modal.hidden) return false;
    return true;
  }

  function isTypingInBrowseFilter() {
    var active = document.activeElement;
    if (!active || !active.id) return false;
    return (
      active.id === 'search' ||
      active.id === 'postcode' ||
      active.id === 'price-min-input' ||
      active.id === 'price-max-input' ||
      active.id === 'date-range'
    );
  }

  /** Attract attention on the side tab only — never auto-open the modal. */
  function triggerTabNudge() {
    if (!canAutoPrompt()) return;
    if (isTypingInBrowseFilter()) return;
    state.filterPrompted = true;
    storageSet(PROMPT_KEY);
    clearIdlePrompt();
    var wrap = el('event-quiz-tab-wrap');
    if (wrap) wrap.hidden = false;
    var tab = el('event-quiz-tab');
    if (tab) {
      tab.classList.remove('is-pulse');
      // Retrigger CSS animation
      void tab.offsetWidth;
      tab.classList.add('is-pulse');
    }
  }

  function scheduleArrivalPulse() {
    if (storageGet(ARRIVAL_PULSE_KEY)) return;
    window.setTimeout(function () {
      var wrap = el('event-quiz-tab-wrap');
      var tab = el('event-quiz-tab');
      var modal = el('event-quiz-modal');
      if (!tab || (wrap && wrap.hidden) || (modal && !modal.hidden)) return;
      if (tab.classList.contains('is-pulse')) return;
      storageSet(ARRIVAL_PULSE_KEY);
      tab.classList.add('is-arrival-pulse');
      tab.addEventListener(
        'animationend',
        function () {
          tab.classList.remove('is-arrival-pulse');
        },
        { once: true }
      );
    }, ARRIVAL_PULSE_DELAY_MS);
  }

  function promptAfterFilterSearch() {
    if (!hasMeaningfulFilter()) return;
    // Wait until they leave the search field so typing is never interrupted.
    if (isTypingInBrowseFilter()) return;
    triggerTabNudge();
  }

  function clearIdlePrompt() {
    if (idlePromptTimer) {
      window.clearTimeout(idlePromptTimer);
      idlePromptTimer = null;
    }
  }

  function scheduleIdlePrompt() {
    clearIdlePrompt();
    if (!canAutoPrompt() || clickedBrowseEvent) return;
    idlePromptTimer = window.setTimeout(function () {
      idlePromptTimer = null;
      if (clickedBrowseEvent || document.visibilityState === 'hidden') return;
      if (isTypingInBrowseFilter()) {
        scheduleIdlePrompt();
        return;
      }
      triggerTabNudge();
    }, IDLE_PROMPT_MS);
  }

  function markBrowseEventClick(target) {
    if (!target || !target.closest) return;
    if (
      target.closest('a.premium-card-link') ||
      target.closest('a.event-grid-card-link') ||
      target.closest('a.map-event-card-cta') ||
      target.closest('.hub-event-preview-open') ||
      target.closest('.event-quiz-result-open')
    ) {
      clickedBrowseEvent = true;
      clearIdlePrompt();
    }
  }

  function bindFilterPrompt() {
    var timer = null;
    function schedule() {
      window.clearTimeout(timer);
      timer = window.setTimeout(promptAfterFilterSearch, 900);
    }
    ['search', 'postcode', 'price-min-input', 'price-max-input', 'date-range'].forEach(
      function (id) {
        var node = el(id);
        if (!node) return;
        // Nudge only after they finish with the field — not on every keystroke.
        node.addEventListener('change', schedule);
        node.addEventListener('blur', schedule);
      }
    );
    var freeOnly = el('filter-free-only');
    if (freeOnly) freeOnly.addEventListener('change', schedule);
    var chips = el('event-type-chips');
    if (chips) chips.addEventListener('click', schedule);
    document.addEventListener('hub:browse-results', schedule);
  }

  function bindIdlePrompt() {
    if (!canAutoPrompt()) return;
    scheduleIdlePrompt();
    document.addEventListener(
      'click',
      function (e) {
        markBrowseEventClick(e.target);
      },
      true
    );
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') {
        clearIdlePrompt();
      } else if (!clickedBrowseEvent) {
        scheduleIdlePrompt();
      }
    });
  }

  function bind() {
    if (window.__hubEventQuizHandlersAttached) return;
    window.__hubEventQuizHandlersAttached = true;

    if (typeof window.hubEnsureEventQuizShell === 'function') {
      window.hubEnsureEventQuizShell();
    }
    if (!el('event-quiz-modal') || !el('event-quiz-tab')) {
      return;
    }

    // Tab hide is session-only — clear any old permanent dismiss so the tab
    // returns on event pages / next visit.
    try {
      window.localStorage.removeItem(TAB_HIDE_KEY);
    } catch (e) {
      /* ignore */
    }
    if (storageGet(TAB_HIDE_KEY)) {
      var wrap = el('event-quiz-tab-wrap');
      if (wrap) wrap.hidden = true;
    }

    updateReopenUi();
    scheduleArrivalPulse();

    // Single capture-phase handler — do not also set onclick (that double-fired Next).
    document.addEventListener(
      'click',
      function (e) {
        var t = e.target;
        if (!t || !t.closest) return;
        if (t.closest('#event-quiz-next')) {
          e.preventDefault();
          e.stopPropagation();
          onNext();
          return;
        }
        if (t.closest('#event-quiz-back')) {
          e.preventDefault();
          e.stopPropagation();
          onBack();
          return;
        }
        if (t.closest('#event-quiz-signed-in-submit')) {
          e.preventDefault();
          e.stopPropagation();
          runUnlock(e);
          return;
        }
        if (t.closest('#event-quiz-close') || t.closest('#event-quiz-backdrop')) {
          storageSet(DISMISS_KEY);
          closeModal();
          return;
        }
        if (t.closest('#event-quiz-tab-hide')) {
          e.preventDefault();
          e.stopPropagation();
          hideSideTab();
          return;
        }
        if (t.closest('#event-quiz-retake')) {
          e.preventDefault();
          e.stopPropagation();
          startFreshQuiz();
          return;
        }
        if (t.closest('#event-quiz-reopen') || t.closest('#event-quiz-more-nudge-open')) {
          e.preventDefault();
          e.stopPropagation();
          reopenLastMatches();
          return;
        }
        if (t.closest('#event-quiz-more-nudge-dismiss')) {
          e.preventDefault();
          e.stopPropagation();
          hideMoreNudge();
          return;
        }
        var openMatch = t.closest('.event-quiz-result-open');
        if (openMatch) {
          onOpenMatchFromResults(openMatch);
          return;
        }
        if (t.closest('#event-quiz-tab') || t.closest('[data-event-quiz-open]')) {
          e.preventDefault();
          e.stopPropagation();
          // Gold tab always starts a new quiz; use Reopen for the last shortlist.
          startFreshQuiz();
        }
      },
      true
    );

    document.addEventListener('change', function (e) {
      var t = e.target;
      if (!t) return;
      if (
        t.name === 'event-quiz-industry-mix' ||
        t.id === 'event-quiz-industry-pick' ||
        t.id === 'event-quiz-industry-other'
      ) {
        syncIndustryMixVisibility();
      }
    });

    var unlockForm = el('event-quiz-unlock-form');
    if (unlockForm) unlockForm.addEventListener('submit', runUnlock);

    ensureIndustryPickOptions();

    document.addEventListener('keydown', function (e) {
      var modal = el('event-quiz-modal');
      if (e.key === 'Escape' && modal && !modal.hidden) {
        storageSet(DISMISS_KEY);
        closeModal();
      }
    });

    bindFilterPrompt();
    bindIdlePrompt();
    maybePrefillSignedIn();

    if (window.location.hash === '#perfect-event' || window.location.hash === '#event-quiz') {
      openModal();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})();
