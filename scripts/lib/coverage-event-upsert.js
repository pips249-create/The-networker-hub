/**
 * Shared helpers for staff Link Out coverage imports.
 *
 * Rules:
 *  - Never invent organiser emails (especially not hi@thenetworkeruk.com).
 *  - Do not create duplicate dates for the same organiser + title series.
 *  - If the series already exists, only add missing occurrence dates
 *    (attach to the existing series_group_id when present).
 */
const { londonDateKeyFromIso } = require('../../api/_lib/event-timezone');
const { resolveSeriesGroupId } = require('../../api/_lib/supabase-organiser-events');

const STAFF_PLACEHOLDER_EMAILS = new Set(['hi@thenetworkeruk.com']);

function sanitizeOrganiserEmail(email) {
  const raw = String(email || '')
    .trim()
    .toLowerCase();
  if (!raw) return null;
  if (STAFF_PLACEHOLDER_EMAILS.has(raw)) return null;
  return raw;
}

async function findUpcomingByTitle(sb, organiserId, titlePrefix, { limit = 80 } = {}) {
  if (!organiserId || String(organiserId).startsWith('dry-run:')) return [];
  const prefix = String(titlePrefix || '').trim();
  if (!prefix) return [];
  const { data, error } = await sb
    .from('events')
    .select(
      'id, title, starts_at, ends_at, image_url, checkout_mode, external_booking_url, external_price_label, series_group_id, airtable_id, status'
    )
    .eq('organiser_id', organiserId)
    .ilike('title', prefix + '%')
    .gte('starts_at', new Date().toISOString())
    .neq('status', 'cancelled')
    .order('starts_at', { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  return data || [];
}

function occurrenceKey(occ) {
  return londonDateKeyFromIso(occ && (occ.date || occ.start || occ.dateTime || '')) || '';
}

/**
 * Split requested occurrences into already-listed vs missing dates.
 * Ensures a shared series_group_id when we will add onto an existing series.
 */
async function planSeriesDateUpsert(sb, { organiserId, titlePrefix, occurrences, apply }) {
  const wanted = (Array.isArray(occurrences) ? occurrences : []).filter((o) => o && o.date);
  const existingRows = await findUpcomingByTitle(sb, organiserId, titlePrefix);
  const existingByDate = new Map();
  for (const row of existingRows) {
    const key = londonDateKeyFromIso(row.starts_at);
    if (key && !existingByDate.has(key)) existingByDate.set(key, row);
  }

  const missing = [];
  const already = [];
  for (const occ of wanted) {
    const key = occurrenceKey(occ);
    if (key && existingByDate.has(key)) already.push({ occ, row: existingByDate.get(key) });
    else missing.push(occ);
  }

  let seriesGroupId =
    existingRows.map((r) => String(r.series_group_id || '').trim()).find(Boolean) || null;

  if (existingRows.length && missing.length) {
    if (!seriesGroupId) {
      seriesGroupId = resolveSeriesGroupId(null, existingRows.length + missing.length);
    }
    if (apply && seriesGroupId) {
      const needsLink = existingRows.filter((r) => String(r.series_group_id || '').trim() !== seriesGroupId);
      if (needsLink.length) {
        const { error } = await sb
          .from('events')
          .update({ series_group_id: seriesGroupId })
          .in(
            'id',
            needsLink.map((r) => r.id)
          );
        if (error) throw new Error(error.message);
      }
    }
  } else if (!existingRows.length && wanted.length > 1) {
    seriesGroupId = resolveSeriesGroupId(null, wanted.length);
  } else if (!existingRows.length && wanted.length === 1) {
    seriesGroupId = resolveSeriesGroupId(null, 1);
  }

  return {
    existingRows,
    already,
    missing,
    seriesGroupId,
    allDatesExist: existingRows.length > 0 && missing.length === 0,
    isNewSeries: existingRows.length === 0,
  };
}

module.exports = {
  STAFF_PLACEHOLDER_EMAILS,
  sanitizeOrganiserEmail,
  findUpcomingByTitle,
  planSeriesDateUpsert,
  occurrenceKey,
};
