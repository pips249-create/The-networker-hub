/**
 * Anonymous daily usage counters for the events quiz (event_quiz_daily_stats).
 */
const { getSupabaseAdmin, isSupabaseConfigured } = require('./supabase');

const EVENT_QUIZ_METRICS = ['opened', 'previewed', 'unlocked', 'repeat_unlock'];

/** Never throws — a counting failure must not break the quiz. */
async function recordEventQuizStat(metric) {
  if (!EVENT_QUIZ_METRICS.includes(metric) || !isSupabaseConfigured()) return false;
  try {
    const { error } = await getSupabaseAdmin().rpc('increment_event_quiz_stat', { p_metric: metric });
    if (error) {
      console.warn('[event-quiz-stats]', metric, error.message);
      return false;
    }
    return true;
  } catch (e) {
    console.warn('[event-quiz-stats]', metric, e && e.message ? e.message : e);
    return false;
  }
}

function londonDayIso(daysAgo) {
  const d = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
  return d.toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
}

function emptyTotals() {
  return EVENT_QUIZ_METRICS.reduce((acc, m) => {
    acc[m] = 0;
    return acc;
  }, {});
}

/**
 * @returns {Promise<{ available: boolean, since: string|null, last7Days: object, last30Days: object, allTime: object, daily: Array }>}
 */
async function loadEventQuizStats() {
  const out = {
    available: false,
    since: null,
    last7Days: emptyTotals(),
    last30Days: emptyTotals(),
    allTime: emptyTotals(),
    daily: [],
  };
  const { data, error } = await getSupabaseAdmin()
    .from('event_quiz_daily_stats')
    .select('day, metric, count')
    .order('day', { ascending: false })
    .limit(5000);
  if (error) return out;

  out.available = true;
  const day7 = londonDayIso(6);
  const day30 = londonDayIso(29);
  const byDay = new Map();
  (data || []).forEach((row) => {
    const metric = String(row.metric || '');
    if (!EVENT_QUIZ_METRICS.includes(metric)) return;
    const n = Number(row.count) || 0;
    const day = String(row.day || '');
    out.allTime[metric] += n;
    if (day >= day30) out.last30Days[metric] += n;
    if (day >= day7) out.last7Days[metric] += n;
    if (!out.since || day < out.since) out.since = day;
    if (!byDay.has(day)) byDay.set(day, { day, ...emptyTotals() });
    byDay.get(day)[metric] += n;
  });
  out.daily = Array.from(byDay.values())
    .sort((a, b) => b.day.localeCompare(a.day))
    .slice(0, 30);
  return out;
}

module.exports = {
  EVENT_QUIZ_METRICS,
  recordEventQuizStat,
  loadEventQuizStats,
};
