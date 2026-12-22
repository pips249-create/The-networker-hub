/**
 * Admin — Match me to events quiz unlocks (event_quiz_signups).
 */
const { sessionFromRequest, requireAdmin, json, setCors } = require('../auth');
const { getSupabaseAdmin, isSupabaseConfigured } = require('../supabase');
const { loadEventQuizStats } = require('../event-quiz-stats');

function parseBody(req) {
  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  return body || {};
}

function clampLimit(raw) {
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return 500;
  return Math.min(2000, Math.floor(n));
}

function daysAgoIso(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

function summariseCounts(rows, key) {
  const counts = new Map();
  (rows || []).forEach((row) => {
    const value = String(row[key] || '').trim() || 'unknown';
    counts.set(value, (counts.get(value) || 0) + 1);
  });
  return Array.from(counts.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

function summariseLocations(rows) {
  const counts = new Map();
  (rows || []).forEach((row) => {
    const value = String(row.location || '').trim() || 'unknown';
    counts.set(value, (counts.get(value) || 0) + 1);
  });
  return Array.from(counts.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

async function loadEventQuizRows(sb, limit) {
  const res = await sb
    .from('event_quiz_signups')
    .select('id, email, name, location, preferences, match_summary, source, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (res.error) {
    if (/event_quiz_signups/i.test(res.error.message || '')) {
      const err = new Error('event_quiz_table_missing');
      err.code = 'event_quiz_table_missing';
      throw err;
    }
    throw new Error(res.error.message);
  }
  return res.data || [];
}

async function loadMemberFlagsByEmail(sb, emails) {
  const unique = Array.from(
    new Set(
      (emails || [])
        .map((e) => String(e || '').trim().toLowerCase())
        .filter(Boolean)
    )
  );
  const map = new Map();
  if (!unique.length) return map;

  // Chunk .in() to stay under URL/body limits on large exports.
  const chunkSize = 200;
  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize);
    const res = await sb
      .from('attendees')
      .select('email, signup_source, supabase_user_id')
      .in('email', chunk);
    if (res.error) {
      if (/signup_source/i.test(String(res.error.message || ''))) {
        const fallback = await sb
          .from('attendees')
          .select('email, supabase_user_id')
          .in('email', chunk);
        if (fallback.error) throw new Error(fallback.error.message);
        (fallback.data || []).forEach((row) => {
          const email = String(row.email || '')
            .trim()
            .toLowerCase();
          if (!email) return;
          map.set(email, {
            hasAccount: Boolean(row.supabase_user_id),
            signupSource: null,
          });
        });
        continue;
      }
      throw new Error(res.error.message);
    }
    (res.data || []).forEach((row) => {
      const email = String(row.email || '')
        .trim()
        .toLowerCase();
      if (!email) return;
      map.set(email, {
        hasAccount: Boolean(row.supabase_user_id),
        signupSource: row.signup_source || null,
      });
    });
  }
  return map;
}

async function getEventQuizOverview(limit) {
  const sb = getSupabaseAdmin();
  const [rows, usage] = await Promise.all([
    loadEventQuizRows(sb, limit),
    loadEventQuizStats().catch(() => null),
  ]);
  const memberFlags = await loadMemberFlagsByEmail(
    sb,
    rows.map((r) => r.email)
  );

  const weekCutoff = daysAgoIso(7);
  const monthCutoff = daysAgoIso(30);
  let last7Days = 0;
  let last30Days = 0;
  let withAccount = 0;
  let attributedMembers = 0;

  const entries = rows.map((row) => {
    const created = String(row.created_at || '');
    if (created >= weekCutoff) last7Days += 1;
    if (created >= monthCutoff) last30Days += 1;

    const email = String(row.email || '')
      .trim()
      .toLowerCase();
    const flags = memberFlags.get(email) || { hasAccount: false, signupSource: null };
    if (flags.hasAccount) withAccount += 1;
    if (String(flags.signupSource || '').toLowerCase() === 'events_quiz') attributedMembers += 1;

    const summary =
      row.match_summary && typeof row.match_summary === 'object' ? row.match_summary : {};
    const prefs = row.preferences && typeof row.preferences === 'object' ? row.preferences : {};

    return {
      id: row.id,
      email: row.email,
      name: row.name || '',
      location: row.location || '',
      source: row.source || 'events_quiz',
      createdAt: row.created_at,
      matchTotal: Number(summary.total) || 0,
      matchExact: Number(summary.exact) || 0,
      matchClose: Number(summary.close) || 0,
      matchStretch: Number(summary.stretch) || 0,
      industry: prefs.profileIndustry || prefs.industry || '',
      industryMix: prefs.industryMix || '',
      hasAccount: flags.hasAccount,
      memberSignupSource: flags.signupSource || null,
    };
  });

  return {
    ok: true,
    configured: true,
    totals: {
      total: rows.length,
      last7Days,
      last30Days,
      withAccount,
      attributedMembers,
      locations: summariseLocations(rows).filter((r) => r.label !== 'unknown').length,
      sources: summariseCounts(rows, 'source').length,
    },
    byLocation: summariseLocations(rows),
    bySource: summariseCounts(rows, 'source'),
    usage,
    entries,
  };
}

async function removeEventQuizEntry(id) {
  const entryId = String(id || '').trim();
  if (!entryId) {
    const err = new Error('missing_id');
    err.status = 400;
    throw err;
  }
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from('event_quiz_signups')
    .delete()
    .eq('id', entryId)
    .select('id, email, name, location, source')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) {
    const err = new Error('not_found');
    err.status = 404;
    throw err;
  }
  return data;
}

module.exports = async function handler(req, res) {
  setCors(req, res);
  res.setHeader('Cache-Control', 'no-store');

  const session = sessionFromRequest(req);
  const gate = requireAdmin(session);
  if (!gate.ok) return json(res, gate.status, { error: gate.error });

  if (!isSupabaseConfigured()) {
    return json(res, 503, { ok: false, error: 'supabase_not_configured' });
  }

  if (req.method === 'GET') {
    try {
      const limit = clampLimit(req.query && req.query.limit);
      const overview = await getEventQuizOverview(limit);
      return json(res, 200, overview);
    } catch (e) {
      if (e.code === 'event_quiz_table_missing') {
        return json(res, 503, {
          ok: false,
          error: 'event_quiz_table_missing',
          message: 'Run migration 368_event_quiz_signups.sql in Supabase.',
        });
      }
      return json(res, 500, {
        ok: false,
        error: 'event_quiz_load_failed',
        message: e.message,
      });
    }
  }

  if (req.method === 'POST') {
    const body = parseBody(req);
    const action = String(body.action || '')
      .trim()
      .toLowerCase();
    if (action !== 'remove') {
      return json(res, 400, { ok: false, error: 'invalid_action' });
    }
    try {
      const removed = await removeEventQuizEntry(body.id);
      return json(res, 200, { ok: true, removed });
    } catch (e) {
      const status = e.status || 500;
      return json(res, status, { ok: false, error: e.message || 'remove_failed' });
    }
  }

  return json(res, 405, { error: 'method_not_allowed' });
};
