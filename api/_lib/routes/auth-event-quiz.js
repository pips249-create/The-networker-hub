/**
 * Events-page "find your perfect event" quiz.
 * POST { action: 'teaser' | 'unlock', preferences, name?, email? }
 */
const { json, setCors } = require('../auth');
const { enforceRateLimitAsync } = require('../rate-limit');
const { runEventQuizMatch } = require('../event-quiz-match');
const { addEventQuizSignup } = require('../event-quiz-signup');
const { sendEventQuizResultsEmail } = require('../event-quiz-email');
const { recordEventQuizStat } = require('../event-quiz-stats');
const { siteBase, browseEventsUrl } = require('../hub-email-urls');

function parseBody(req) {
  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  return body && typeof body === 'object' ? body : {};
}

function registerUrlFor(email, name, extras) {
  const site = siteBase(process.env.SITE_URL);
  const params = new URLSearchParams();
  if (email) params.set('email', email);
  if (name) params.set('name', name);
  const location =
    (extras && (extras.profileLocation || extras.location)) ||
    (extras && extras.preferences && (extras.preferences.profileLocation || extras.preferences.location));
  const jobTitle =
    (extras && extras.jobTitle) ||
    (extras && extras.preferences && extras.preferences.jobTitle);
  const industry =
    (extras && extras.industry) ||
    (extras && extras.preferences && extras.preferences.profileIndustry);
  if (location) params.set('location', String(location).trim());
  if (industry || jobTitle) params.set('company', String(industry || jobTitle).trim());
  if (jobTitle) params.set('jobTitle', String(jobTitle).trim());
  params.set('marketing', '1');
  params.set('next', '/account/#overview');
  return site + '/register?' + params.toString();
}

module.exports = async function handler(req, res) {
  setCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return json(res, 405, { error: 'method_not_allowed' });

  const body = parseBody(req);
  const action = String(body.action || 'teaser')
    .trim()
    .toLowerCase();

  if (action === 'opened') {
    const openLimit = await enforceRateLimitAsync(req, res, 'event_quiz_opened', {
      max: 10,
      windowMs: 300_000,
    });
    if (openLimit.allowed) await recordEventQuizStat('opened');
    return json(res, 200, { ok: true });
  }

  const limited = await enforceRateLimitAsync(
    req,
    res,
    action === 'unlock' ? 'event_quiz_unlock' : 'event_quiz_teaser',
    {
      max: action === 'unlock' ? 6 : 12,
      windowMs: 300_000,
    }
  );
  if (!limited.allowed) {
    return json(res, 429, {
      error: 'rate_limited',
      message: 'Too many attempts. Please wait a few minutes and try again.',
      retryAfterSec: limited.retryAfterSec,
    });
  }

  try {
    if (action === 'teaser') {
      const result = await runEventQuizMatch(body.preferences || body, { reveal: false });
      await recordEventQuizStat('previewed');
      return json(res, 200, {
        ok: true,
        summary: result.summary,
        teaser: result.matches,
        message: result.summary.total
          ? 'We found matches — unlock your shortlist with your name and email.'
          : 'No strong matches yet — try widening days, budget, or distance.',
      });
    }

    if (action === 'unlock') {
      // Prefer teaser match ids so unlock only hydrates those rows (not a full rematch).
      const matchIds = Array.isArray(body.matchIds) ? body.matchIds : [];
      const result = await runEventQuizMatch(body.preferences || body, {
        reveal: true,
        matchIds,
      });

      let signup = null;
      let signupError = null;
      try {
        signup = await addEventQuizSignup({
          email: body.email,
          name: body.name,
          location: (body.preferences && body.preferences.location) || body.location,
          preferences: body.preferences || body,
          matchSummary: result.summary,
          source: body.source || 'events_quiz',
        });
      } catch (e) {
        // Validate hard failures still; schema-not-ready should not block unlock UX.
        if (e.code === 'invalid_email' || e.code === 'invalid_name') throw e;
        signupError = e.code || 'save_failed';
        console.error('[event-quiz-signup]', e.message || e);
        const { normalizeSignupEmail, normalizeName, isValidSignupEmail } = require('../event-quiz-signup');
        const email = normalizeSignupEmail(body.email);
        const name = normalizeName(body.name);
        if (!isValidSignupEmail(email)) {
          const err = new Error('Enter a valid email address.');
          err.code = 'invalid_email';
          throw err;
        }
        if (!name || name.length < 2) {
          const err = new Error('Enter your name.');
          err.code = 'invalid_name';
          throw err;
        }
        signup = {
          email,
          name,
          alreadyRegistered: false,
        };
      }

      // Signed-in visitors skip the teaser step, so their unlock is also their preview.
      if (!matchIds.length) await recordEventQuizStat('previewed');
      await recordEventQuizStat(signup.alreadyRegistered ? 'repeat_unlock' : 'unlocked');

      const registerUrl = registerUrlFor(signup.email, signup.name, body);
      // Don't block the unlock response on outbound email.
      let emailQueued = false;
      if (result.matches.length) {
        emailQueued = true;
        Promise.resolve()
          .then(() =>
            sendEventQuizResultsEmail({
              name: signup.name,
              email: signup.email,
              matches: result.matches,
              summary: result.summary,
              registerUrl,
            })
          )
          .catch((e) => {
            console.error('[event-quiz-email]', e.message || e);
          });
      }

      return json(res, 200, {
        ok: true,
        summary: result.summary,
        matches: result.matches,
        email: signup.email,
        name: signup.name,
        alreadyRegistered: Boolean(signup.alreadyRegistered),
        saved: !signupError,
        signupError,
        emailSent: emailQueued,
        emailQueued,
        registerUrl,
        browseUrl: browseEventsUrl(siteBase(process.env.SITE_URL)),
        message: result.matches.length
          ? emailQueued
            ? 'Your matches are ready — we’re emailing them to you now.'
            : 'Your matches are ready.'
          : 'Saved. Try widening a few answers for more matches.',
      });
    }

    return json(res, 400, { error: 'invalid_action', message: 'Unknown quiz action.' });
  } catch (e) {
    const code = e.code || 'quiz_failed';
    const status =
      code === 'invalid_email' ||
      code === 'invalid_name' ||
      code === 'location_required' ||
      code === 'format_required'
        ? 400
        : code === 'not_configured'
          ? 503
          : 500;
    return json(res, status, {
      error: code,
      message: e.message || 'Could not run the quiz.',
    });
  }
};
