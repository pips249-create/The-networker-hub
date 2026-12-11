/**
 * Single serverless function for all /api/admin/* routes (Hobby plan function limit).
 */
const { getSubRoute } = require('./_lib/route-path');
const { wrapHandler } = require('./_lib/sentry');
const { json, setCors, sessionFromRequest, requireAdminLive } = require('./_lib/auth');
const { clientIp } = require('./_lib/rate-limit');

function adminIpAllowed(req) {
  const allowlist = String(process.env.ADMIN_IP_ALLOWLIST || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!allowlist.length) return true;
  return allowlist.includes(clientIp(req));
}

const routes = {
  metrics: require('./_lib/routes/admin-metrics'),
  insights: require('./_lib/routes/admin-insights'),
  demand: require('./_lib/routes/admin-demand'),
  events: require('./_lib/routes/admin-events'),
  users: require('./_lib/routes/admin-users'),
  moderation: require('./_lib/routes/admin-moderation'),
  financials: require('./_lib/routes/admin-financials'),
  sponsor: require('./_lib/routes/admin-sponsor'),
  'home-partners': require('./_lib/routes/admin-home-partners'),
  'event-carousel': require('./_lib/routes/admin-event-carousel'),
  'city-partner-waitlist': require('./_lib/routes/admin-city-partner-waitlist'),
  'preview-waitlist': require('./_lib/routes/admin-preview-waitlist'),
  'weekly-picks-signups': require('./_lib/routes/admin-weekly-picks-signups'),
  'event-quiz-signups': require('./_lib/routes/admin-event-quiz-signups'),
  'advertising-enquiries': require('./_lib/routes/admin-advertising-enquiries'),
  'affiliate-partners': require('./_lib/routes/admin-affiliate-partners'),
  'international-leads': require('./_lib/routes/admin-international-leads'),
  'event-intake': require('./_lib/routes/admin-event-intake'),
  'sponsor-clicks': require('./_lib/routes/admin-sponsor-clicks'),
  'sponsor-pack-email': require('./_lib/routes/admin-sponsor-pack-email'),
  emails: require('./_lib/routes/admin-emails'),
  unsubscribes: require('./_lib/routes/admin-unsubscribes'),
  'event-health': require('./_lib/routes/admin-event-health'),
  organisers: require('./_lib/routes/admin-organisers'),
  opportunities: require('./_lib/routes/admin-opportunities'),
  impersonate: require('./_lib/routes/admin-impersonate'),
  import: require('./_lib/routes/admin-import'),
  campaigns: require('./_lib/routes/admin-campaigns'),
  rankings: require('./_lib/routes/admin-rankings'),
  founding: require('./_lib/routes/admin-founding'),
  'connected-booking': require('./_lib/routes/admin-connected-booking'),
  'image-proxy': require('./_lib/routes/admin-image-proxy'),
  'sales-kit': require('./_lib/routes/admin-sales-kit'),
  spotlight: require('./_lib/routes/admin-spotlight'),
  bookings: require('./_lib/routes/admin-bookings'),
  complaints: require('./_lib/routes/admin-complaints'),
  'revenue-deals': require('./_lib/routes/admin-revenue-deals'),
  'revenue-targets': require('./_lib/routes/admin-revenue-targets'),
  'jamie-targets': require('./_lib/routes/admin-jamie-targets'),
  'pips-activity': require('./_lib/routes/admin-pips-activity'),
  activity: require('./_lib/routes/admin-activity'),
  'hubert-matchmaker': require('./_lib/routes/admin-hubert-matchmaker'),
};

module.exports = wrapHandler(async function handler(req, res) {
  try {
    setCors(req, res);

    const session = sessionFromRequest(req);
    const gate = await requireAdminLive(session);
    if (!gate.ok) {
      return json(res, gate.status, { error: gate.error, message: gate.message });
    }
    if (!adminIpAllowed(req)) {
      return json(res, 403, {
        error: 'admin_ip_blocked',
        message: 'Admin access is restricted from this network.',
      });
    }

    const route = getSubRoute(req, '/api/admin');
    const fn = routes[route];
    if (!fn) {
      return json(res, 404, { error: 'not_found', path: route || '(empty)' });
    }
    return await fn(req, res);
  } catch (e) {
    console.error('[admin] unhandled', e?.message || e);
    return json(res, 500, {
      ok: false,
      error: 'admin_handler_failed',
      message: e?.message || 'Admin request failed',
    });
  }
});