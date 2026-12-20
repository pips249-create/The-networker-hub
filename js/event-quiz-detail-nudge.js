/**
 * Guest-only soft nudge on event detail pages → on-page Match me quiz.
 * Not an auto-modal; appears after dwell/scroll and respects dismiss + prior quiz.
 */
(function () {
  var NUDGE_DISMISS_KEY = 'hubEventQuizDetailNudgeDismissed';
  var QUIZ_DISMISS_KEY = 'hubEventQuizDismissed';
  var QUIZ_TAB_HIDE_KEY = 'hubEventQuizTabHidden';
  var LAST_MATCHES_KEY = 'hubEventQuizLastMatches';
  var DWELL_MS = 10000;
  var SCROLL_RATIO = 0.38;

  function storageGet(key) {
    try {
      return (
        window.localStorage.getItem(key) === '1' ||
        window.sessionStorage.getItem(key) === '1'
      );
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

  function hasCompletedQuiz() {
    try {
      var raw = window.sessionStorage.getItem(LAST_MATCHES_KEY);
      if (!raw) return false;
      var parsed = JSON.parse(raw);
      return !!(parsed && Array.isArray(parsed.matches) && parsed.matches.length);
    } catch (e) {
      return false;
    }
  }

  function quizModalOpen() {
    var modal = document.getElementById('event-quiz-modal');
    return !!(modal && !modal.hidden);
  }

  function shouldSkip() {
    if (storageGet(NUDGE_DISMISS_KEY)) return true;
    if (storageGet(QUIZ_DISMISS_KEY)) return true;
    if (storageGet(QUIZ_TAB_HIDE_KEY)) return true;
    if (hasCompletedQuiz()) return true;
    if (quizModalOpen()) return true;
    return false;
  }

  function fetchSessionUser() {
    return fetch('/api/auth/session', { credentials: 'include' })
      .then(function (res) {
        return res.json().catch(function () {
          return null;
        });
      })
      .then(function (data) {
        return data && data.user && data.user.email ? data.user : null;
      })
      .catch(function () {
        return null;
      });
  }

  function showNudge(nudge) {
    if (!nudge || !nudge.hidden) return;
    if (shouldSkip()) return;
    nudge.hidden = false;
    nudge.setAttribute('data-visible', '1');
  }

  function hideNudge(nudge, permanent) {
    if (!nudge) return;
    nudge.hidden = true;
    nudge.removeAttribute('data-visible');
    if (permanent) storageSet(NUDGE_DISMISS_KEY, true);
  }

  function bind() {
    var nudge = document.getElementById('event-quiz-detail-nudge');
    if (!nudge || window.__hubEventQuizDetailNudgeBound) return;
    window.__hubEventQuizDetailNudgeBound = true;

    if (shouldSkip()) return;

    var dismiss = document.getElementById('event-quiz-detail-nudge-dismiss');
    var cta = document.getElementById('event-quiz-detail-nudge-cta');
    if (dismiss) {
      dismiss.addEventListener('click', function () {
        hideNudge(nudge, true);
      });
    }
    if (cta) {
      // Same-node capture listeners still run after the quiz handler stops bubbling.
      document.addEventListener(
        'click',
        function (e) {
          var t = e.target;
          if (t && t.closest && t.closest('#event-quiz-detail-nudge-cta')) {
            hideNudge(nudge, true);
          }
        },
        true
      );
    }

    var shown = false;
    function tryShow() {
      if (shown || shouldSkip()) return;
      shown = true;
      showNudge(nudge);
      window.removeEventListener('scroll', onScroll, { passive: true });
    }

    function onScroll() {
      var doc = document.documentElement;
      var scrollable = Math.max(1, (doc.scrollHeight || 0) - (window.innerHeight || 0));
      var ratio = (window.scrollY || window.pageYOffset || 0) / scrollable;
      if (ratio >= SCROLL_RATIO) tryShow();
    }

    fetchSessionUser().then(function (user) {
      if (user) return; // signed-in members skip
      if (shouldSkip()) return;
      window.setTimeout(tryShow, DWELL_MS);
      window.addEventListener('scroll', onScroll, { passive: true });
      onScroll();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})();
