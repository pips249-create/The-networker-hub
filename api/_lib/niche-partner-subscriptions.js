/**
 * Industry Sponsor (Events niche landings) Stripe subscriptions — reserve cms_blocks slots and release on cancel.
 */
const {
  normalizeNicheSlugs,
  nichePartnerSlotKey,
  parseNichePartnerSlot,
  normalizeNichePartnerTerm,
  addMonthsUtc,
  isPrepaidNichePartnerHoldId,
  listNichePartnerNiches,
  parseAvailableFrom,
} = require('./networking-niche-partners');

function adminSb() {
  return require('./supabase').getSupabaseAdmin();
}

function normalizeMeta(metadata) {
  return metadata && typeof metadata === 'object' ? metadata : {};
}

function isNichePartnerMetadata(metadata) {
  const meta = normalizeMeta(metadata);
  if (String(meta.placement || '').trim().toLowerCase() === 'niche_partner') return true;
  return Boolean(String(meta.networking_niches || '').trim());
}

function nichesFromMetadata(metadata) {
  return normalizeNicheSlugs(normalizeMeta(metadata).networking_niches || '');
}

async function nichesForSubscription(sb, subscription) {
  const fromMeta = nichesFromMetadata(subscription.metadata);
  if (fromMeta.length) return fromMeta;
  const subId = String(subscription.id || '').trim();
  if (!subId) return [];
  const { data: rows, error } = await sb
    .from('cms_blocks')
    .select('slot')
    .eq('sponsor_subscription_id', subId);
  if (error) throw new Error(error.message);
  return (rows || [])
    .map((row) => parseNichePartnerSlot(row.slot))
    .filter(Boolean)
    .map((parsed) => parsed.slug);
}

function subscriptionIdFromSession(session) {
  const sub = session?.subscription;
  if (typeof sub === 'string') return sub.trim();
  return String(sub?.id || '').trim();
}

function periodEndIso(subscription) {
  let ts = Number(subscription?.current_period_end) || 0;
  if (!ts) {
    const items = subscription?.items?.data;
    if (Array.isArray(items)) {
      for (const item of items) {
        const itemTs = Number(item?.current_period_end);
        if (Number.isFinite(itemTs) && itemTs > ts) ts = itemTs;
      }
    }
  }
  return ts ? new Date(ts * 1000).toISOString() : null;
}

async function ensureNichePartnerSlotRows(sb, niches) {
  const ensured = [];
  for (const slug of normalizeNicheSlugs(niches)) {
    const slot = nichePartnerSlotKey(slug);
    const { data: existing, error: selectError } = await sb
      .from('cms_blocks')
      .select('id')
      .eq('slot', slot)
      .maybeSingle();
    if (selectError) throw new Error(selectError.message);
    if (existing?.id) continue;
    const { error: insertError } = await sb.from('cms_blocks').insert({
      slot,
      title: '',
      body: '',
      cta_label: 'Find out more',
      cta_url: 'https://',
      active: false,
      include_in_emails: false,
    });
    if (insertError && !/duplicate|unique/i.test(String(insertError.message || ''))) {
      throw new Error(insertError.message);
    }
    ensured.push({ slug, slot });
  }
  return ensured;
}

async function reserveNichePartnerSlots(sb, niches, fields) {
  const now = new Date().toISOString();
  await ensureNichePartnerSlotRows(sb, niches);
  const results = [];
  for (const slug of niches) {
    const slot = nichePartnerSlotKey(slug);
    const { data: updated, error } = await sb
      .from('cms_blocks')
      .update({
        sponsor_subscription_id: fields.subscriptionId || null,
        sponsor_email: fields.email || null,
        sponsor_available_from: fields.availableFrom || null,
        updated_at: now,
      })
      .eq('slot', slot)
      .select('id');
    if (error) throw new Error(error.message);
    if (!updated || !updated.length) throw new Error('niche_partner_slot_missing:' + slot);
    results.push({ slug, slot });
  }
  return results;
}

async function clearNichePartnerSlot(sb, slug, nowIso) {
  const { error } = await sb
    .from('cms_blocks')
    .update({
      sponsor_subscription_id: null,
      sponsor_email: null,
      sponsor_available_from: null,
      active: false,
      updated_at: nowIso,
    })
    .eq('slot', nichePartnerSlotKey(slug));
  if (error) throw new Error(error.message);
}

async function releaseNichePartnerSlotsBySubscription(sb, subscriptionId, options) {
  const subId = String(subscriptionId || '').trim();
  if (!subId) return { released: [] };
  const { data: rows, error } = await sb
    .from('cms_blocks')
    .select('slot')
    .eq('sponsor_subscription_id', subId);
  if (error) throw new Error(error.message);

  const slugs = (rows || [])
    .map((row) => parseNichePartnerSlot(row.slot))
    .filter(Boolean)
    .map((parsed) => parsed.slug);
  if (!slugs.length) return { released: [], skipped: true, reason: 'no_slots' };

  const nowIso = new Date().toISOString();
  for (const slug of slugs) await clearNichePartnerSlot(sb, slug, nowIso);
  return { released: slugs, availableFrom: options?.availableFrom || null };
}

async function handleNichePartnerCheckoutCompleted(session) {
  const metadata = normalizeMeta(session.metadata);
  if (!isNichePartnerMetadata(metadata)) return { skipped: true, reason: 'not_niche_partner' };
  const niches = nichesFromMetadata(metadata);
  if (!niches.length) return { skipped: true, reason: 'no_niches' };

  const term = normalizeNichePartnerTerm(metadata.term_months || metadata.billing_mode);
  const prepaid =
    term.billingMode === 'prepaid' || String(metadata.billing_mode || '').toLowerCase() === 'prepaid';

  let subscriptionId = subscriptionIdFromSession(session);
  if (!subscriptionId && prepaid) subscriptionId = 'prepaid:' + String(session.id || '').trim();
  if (!subscriptionId) return { skipped: true, reason: 'missing_subscription' };

  const email = String(
    session.customer_details?.email || session.customer_email || metadata.sponsor_email || ''
  )
    .trim()
    .toLowerCase();

  let availableFrom = null;
  if (prepaid || isPrepaidNichePartnerHoldId(subscriptionId)) {
    const months = term.termMonths || parseInt(String(metadata.term_months || '1'), 10) || 1;
    availableFrom = addMonthsUtc(new Date(), months).toISOString();
  }

  const sb = adminSb();
  const { data: existingRows, error: existingError } = await sb
    .from('cms_blocks')
    .select('slot, sponsor_subscription_id')
    .in(
      'slot',
      niches.map((slug) => nichePartnerSlotKey(slug))
    );
  if (existingError) throw new Error(existingError.message);
  const bySlot = new Map((existingRows || []).map((row) => [row.slot, row]));
  const alreadyFinalized = niches.every((slug) => {
    const row = bySlot.get(nichePartnerSlotKey(slug));
    return row && String(row.sponsor_subscription_id || '').trim() === subscriptionId;
  });

  const reserved = await reserveNichePartnerSlots(sb, niches, {
    subscriptionId,
    email: email || null,
    availableFrom,
  });

  let welcomeEmail = { skipped: true, reason: 'missing_email' };
  if (alreadyFinalized) {
    welcomeEmail = { skipped: true, reason: 'already_finalized' };
  } else if (email) {
    try {
      const { formatGbpFromAmountTotal } = require('./stripe-checkout');
      welcomeEmail = await require('./niche-partner-emails').sendNichePartnerPaymentWelcome({
        email,
        niches,
        amountPaid: formatGbpFromAmountTotal(session.amount_total),
      });
    } catch (e) {
      welcomeEmail = { ok: false, error: e.message || String(e) };
    }
  }

  return {
    ok: true,
    reserved,
    subscriptionId,
    niches,
    welcomeEmail,
    alreadyFinalized,
    billingMode: prepaid ? 'prepaid' : 'monthly',
    availableFrom,
  };
}

async function expirePrepaidNichePartnerSlots(sb, now = new Date()) {
  const { data: rows, error } = await sb
    .from('cms_blocks')
    .select('slot, sponsor_subscription_id, sponsor_available_from')
    .in(
      'slot',
      listNichePartnerNiches().map((n) => n.slot)
    );
  if (error) throw new Error(error.message);

  const expired = [];
  const nowIso = now.toISOString();
  for (const row of rows || []) {
    if (!isPrepaidNichePartnerHoldId(row.sponsor_subscription_id)) continue;
    const availableFrom = parseAvailableFrom(row);
    if (!availableFrom || availableFrom.getTime() > now.getTime()) continue;
    const parsed = parseNichePartnerSlot(row.slot);
    if (!parsed) continue;
    await clearNichePartnerSlot(sb, parsed.slug, nowIso);
    expired.push(parsed.slug);
  }
  return { expired, count: expired.length };
}

async function handleNichePartnerSubscriptionUpdated(subscription) {
  const subscriptionId = String(subscription.id || '').trim();
  if (!subscriptionId) return { skipped: true, reason: 'missing_subscription' };

  const sb = adminSb();
  const niches = await nichesForSubscription(sb, subscription);
  if (!niches.length) return { skipped: true, reason: 'not_niche_partner' };

  const email = String(subscription.metadata?.sponsor_email || '').trim().toLowerCase() || null;
  const periodEnd = periodEndIso(subscription);
  const status = String(subscription.status || '').trim().toLowerCase();

  if (subscription.cancel_at_period_end && periodEnd) {
    await reserveNichePartnerSlots(sb, niches, { subscriptionId, email, availableFrom: periodEnd });
    return { ok: true, action: 'cancel_at_period_end', niches, availableFrom: periodEnd };
  }
  if (status === 'active' || status === 'trialing') {
    await reserveNichePartnerSlots(sb, niches, { subscriptionId, email, availableFrom: null });
    return { ok: true, action: 'active', niches };
  }
  return { skipped: true, reason: 'no_action', status };
}

async function handleNichePartnerSubscriptionDeleted(subscription) {
  const subscriptionId = String(subscription.id || '').trim();
  if (!subscriptionId) return { skipped: true, reason: 'missing_subscription' };
  const sb = adminSb();
  if (!isNichePartnerMetadata(subscription.metadata)) {
    const niches = await nichesForSubscription(sb, subscription);
    if (!niches.length) return { skipped: true, reason: 'not_niche_partner' };
  }
  return releaseNichePartnerSlotsBySubscription(sb, subscriptionId, {
    availableFrom: periodEndIso(subscription) || new Date().toISOString(),
  });
}

module.exports = {
  isNichePartnerMetadata,
  nichesFromMetadata,
  ensureNichePartnerSlotRows,
  reserveNichePartnerSlots,
  releaseNichePartnerSlotsBySubscription,
  handleNichePartnerCheckoutCompleted,
  handleNichePartnerSubscriptionUpdated,
  handleNichePartnerSubscriptionDeleted,
  expirePrepaidNichePartnerSlots,
};
