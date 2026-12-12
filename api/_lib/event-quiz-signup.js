/**
 * Persist "find your perfect event" quiz unlock leads.
 */
const { getSupabaseAdmin, isSupabaseConfigured } = require('./supabase');
const { findUserByEmail, setEmailsEnabled } = require('./supabase-auth');
const { normalizePreferences } = require('./event-quiz-match');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeSignupEmail(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase();
}

function isValidSignupEmail(email) {
  return email.length >= 5 && email.length <= 254 && EMAIL_RE.test(email);
}

function normalizeName(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 80);
}

async function enableMarketingIfHubUser(email) {
  try {
    const user = await findUserByEmail(email);
    if (!user || !user.id) return false;
    await setEmailsEnabled(user.id, true);
    return true;
  } catch {
    return false;
  }
}

/** Stamp attendees.signup_source when empty so existing members show quiz attribution. */
async function stampQuizSignupSourceIfEmpty(email) {
  try {
    if (!isSupabaseConfigured()) return false;
    const sb = getSupabaseAdmin();
    const existing = await sb
      .from('attendees')
      .select('id, signup_source, supabase_user_id')
      .eq('email', email)
      .maybeSingle();
    if (existing.error || !existing.data || !existing.data.id) return false;
    if (!existing.data.supabase_user_id) return false;
    const current = String(existing.data.signup_source || '').trim();
    if (current) return false;
    const upd = await sb
      .from('attendees')
      .update({ signup_source: 'events_quiz' })
      .eq('id', existing.data.id)
      .is('signup_source', null);
    if (upd.error && /signup_source/i.test(String(upd.error.message || ''))) return false;
    if (upd.error) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * @returns {Promise<{ ok: true, alreadyRegistered: boolean, email: string, name: string, hubUserUpdated: boolean }>}
 */
async function addEventQuizSignup(input) {
  if (!isSupabaseConfigured()) {
    const err = new Error('Supabase is not configured.');
    err.code = 'not_configured';
    throw err;
  }

  const email = normalizeSignupEmail(input && input.email);
  if (!isValidSignupEmail(email)) {
    const err = new Error('Enter a valid email address.');
    err.code = 'invalid_email';
    throw err;
  }

  const name = normalizeName(input && input.name);
  if (!name || name.length < 2) {
    const err = new Error('Enter your name.');
    err.code = 'invalid_name';
    throw err;
  }

  const prefs = normalizePreferences(input && input.preferences);
  const location = String((input && input.location) || prefs.location || '')
    .trim()
    .slice(0, 120);
  const source = String((input && input.source) || 'events_quiz')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 40) || 'events_quiz';
  const matchSummary =
    input && input.matchSummary && typeof input.matchSummary === 'object'
      ? input.matchSummary
      : {};

  const sb = getSupabaseAdmin();
  const row = {
    email,
    name,
    location,
    preferences: prefs,
    match_summary: matchSummary,
    source,
  };

  const insertRes = await sb
    .from('event_quiz_signups')
    .insert(row)
    .select('id, email, created_at')
    .single();

  let alreadyRegistered = false;
  if (insertRes.error) {
    if (insertRes.error.code === '23505') {
      alreadyRegistered = true;
      await sb
        .from('event_quiz_signups')
        .update({
          name,
          location,
          preferences: prefs,
          match_summary: matchSummary,
          source,
        })
        .eq('email', email);
    } else {
      const err = new Error(insertRes.error.message || 'Could not save your details.');
      err.code = 'save_failed';
      throw err;
    }
  }

  // Don't block the unlock response on hub-user side effects.
  Promise.resolve()
    .then(() =>
      Promise.all([enableMarketingIfHubUser(email), stampQuizSignupSourceIfEmpty(email)])
    )
    .catch(() => {
      /* ignore */
    });

  return {
    ok: true,
    alreadyRegistered,
    email,
    name,
    hubUserUpdated: false,
  };
}

module.exports = {
  normalizeSignupEmail,
  isValidSignupEmail,
  normalizeName,
  addEventQuizSignup,
};
