/**
 * Admin — Friday weekly picks email captures (weekly_picks_signups).
 */
const { sessionFromRequest, requireAdmin, json, setCors } = require('../auth');
const { getSupabaseAdmin, isSupabaseConfigured } = require('../supabase');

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

async function loadWeeklyPicksRows(sb, limit) {
  const res = await sb
    .from('weekly_picks_signups')
    .select('id, email, location, region_slug, source, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (res.error) {
    if (/weekly_picks_signups/i.test(res.error.message || '')) {
      const err = new Error('weekly_picks_table_missing');
      err.code = 'weekly_picks_table_missing';
      throw err;
    }
    throw new Error(res.error.message);
  }
  return res.data || [];
}

async function getWeeklyPicksOverview(limit) {
  const sb = getSupabaseAdmin();
  const rows = await loadWeeklyPicksRows(sb, limit);
  const weekCutoff = daysAgoIso(7);
  const monthCutoff = daysAgoIso(30);
  let last7Days = 0;
  let last30Days = 0;
  rows.forEach((row) => {
    const created = String(row.created_at || '');
    if (created >= weekCutoff) last7Days += 1;
    if (created >= monthCutoff) last30Days += 1;
  });

  return {
    ok: true,
    configured: true,
    totals: {
      total: rows.length,
      last7Days,
      last30Days,
      regions: summariseCounts(rows, 'region_slug').filter((r) => r.label !== 'unknown').length,
      sources: summariseCounts(rows, 'source').length,
    },
    byRegion: summariseCounts(rows, 'region_slug'),
    bySource: summariseCounts(rows, 'source'),
    entries: rows.map((row) => ({
      id: row.id,
      email: row.email,
      location: row.location || '',
      regionSlug: row.region_slug || '',
      source: row.source || 'unknown',
      createdAt: row.created_at,
    })),
  };
}

async function removeWeeklyPicksEntry(id) {
  const entryId = String(id || '').trim();
  if (!entryId) {
    const err = new Error('missing_id');
    err.status = 400;
    throw err;
  }
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from('weekly_picks_signups')
    .delete()
    .eq('id', entryId)
    .select('id, email, location, region_slug, source')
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
      const overview = await getWeeklyPicksOverview(limit);
      return json(res, 200, overview);
    } catch (e) {
      if (e.code === 'weekly_picks_table_missing') {
        return json(res, 503, {
          ok: false,
          error: 'weekly_picks_table_missing',
          message: 'Run migration 366_weekly_picks_signups.sql in Supabase.',
        });
      }
      return json(res, 500, {
        ok: false,
        error: 'weekly_picks_load_failed',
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
      const removed = await removeWeeklyPicksEntry(body.id);
      return json(res, 200, { ok: true, removed });
    } catch (e) {
      const status = e.status || 500;
      return json(res, status, { ok: false, error: e.message || 'remove_failed' });
    }
  }

  return json(res, 405, { error: 'method_not_allowed' });
};
