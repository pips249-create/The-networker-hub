#!/usr/bin/env node
/**
 * Quality pass for Link Out events created since 2026-12-08:
 * - unwrap img.evbuc → cdn.evbuc
 * - fill missing images (Enterprise BNI Stockton)
 * - fill/shorten guest-facing price labels
 * - strip emails + invite-only / members-only card wording
 * - cancel true invite-only listings
 * - fix event types (Events→Meeting; title Webinar→Webinar)
 *
 * Usage:
 *   node scripts/audit-fix-linkouts-dec8-9.js
 *   node scripts/audit-fix-linkouts-dec8-9.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const { normalizeEventType } = require('../api/_lib/event-types');
const { normalizeExternalPriceLabel } = require('../api/_lib/connected-booking-util');

const APPLY = process.argv.includes('--apply');
const SINCE = '2026-12-08T00:00:00.000Z';
const BNI_STOCKTON_ORG = '75b79976-3cb6-4172-9a7a-a3f73682e69f';
const BNI_FALLBACK_IMAGE =
  'https://uztgzbjrmjbonfniyqcu.supabase.co/storage/v1/object/public/organiser-assets/organisers/bulk/1780850310450-ruf56lv5.png';

function unwrapEvbuc(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  const enc = s.match(/cdn\.evbuc\.com%2Fimages%2F[^?&"'\\\s]+/i);
  if (enc) {
    try {
      return decodeURIComponent('https://' + enc[0].replace(/%2F/gi, '/')).split('?')[0];
    } catch (_) {
      /* fall through */
    }
  }
  const direct = s.match(/https?:\/\/cdn\.evbuc\.com\/images\/[^?\s"'\\]+/i);
  if (direct) return direct[0];
  if (/^https?:\/\/img\.evbuc\.com\//i.test(s)) {
    const rest = s.replace(/^https?:\/\/img\.evbuc\.com\//i, '');
    try {
      const decoded = decodeURIComponent(rest);
      if (/^https?:\/\/cdn\.evbuc\.com\//i.test(decoded)) return decoded.split('?')[0];
    } catch (_) {
      /* keep */
    }
  }
  return s.split('?')[0];
}

function stripEmails(text) {
  return String(text || '')
    .replace(/\s*[—–-]\s*contact\s+[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\s+to\s+join[^.]*\.?/gi, '.')
    .replace(/\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+\./g, '.')
    .trim();
}

function moneyFromText(text) {
  const matches = String(text || '').match(/£\s?([\d,]+(?:\.\d{1,2})?)/g) || [];
  const nums = matches
    .map((m) => Number(String(m).replace(/[£,\s]/g, '')))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (!nums.length) return null;
  return Math.min(...nums);
}

function shortenGuestPrice(raw, title, description) {
  let text = String(raw || '').trim();
  const blob = title + ' ' + description;

  if (/invitation\s+only|invite[- ]only|members?\s+only/i.test(text)) return null;

  // Card label is just "Members" with no guest figure — treat as not guest-bookable.
  if (/^members?$/i.test(text)) return null;

  if (/^free\s*\(members?\s*&\s*non[- ]?members?\)$/i.test(text)) return 'Free';
  if (/^non[- ]?members?\s*£\s?([\d,.]+)/i.test(text)) {
    const n = Number(RegExp.$1.replace(/,/g, ''));
    if (n > 0) return normalizeExternalPriceLabel(`Guests £${Number.isInteger(n) ? n : n.toFixed(2)}`);
  }

  // Prefer guest / non-member figure when both are present.
  const guestPair = text.match(
    /(?:guests?|non[- ]?members?|visitors?)[^\d£]{0,24}£?\s?([\d,]+(?:\.\d{1,2})?)/i
  );
  const membersFreeGuest = text.match(
    /members?\s+free[^£]{0,40}£\s?([\d,]+(?:\.\d{1,2})?)/i
  );
  if (guestPair) {
    const n = Number(guestPair[1].replace(/,/g, ''));
    if (n > 0) {
      const vat = /\+\s*VAT|VAT/i.test(text);
      return normalizeExternalPriceLabel(
        `Guests £${Number.isInteger(n) ? n : n.toFixed(2)}${vat ? ' + VAT' : ''}`
      );
    }
  }
  if (membersFreeGuest) {
    const n = Number(membersFreeGuest[1].replace(/,/g, ''));
    if (n > 0) return normalizeExternalPriceLabel(`Guests £${Number.isInteger(n) ? n : n.toFixed(2)}`);
  }

  // Dual member/non-member lines → guest-facing From £X
  if (text.length > 28 || /members?/i.test(text)) {
    const n = moneyFromText(text) || moneyFromText(blob);
    if (/free/i.test(text) && !n) return 'Free';
    if (n) {
      const vat = /\+\s*VAT/i.test(text) || /\+\s*VAT/i.test(blob);
      return normalizeExternalPriceLabel(
        `From £${Number.isInteger(n) ? n : n.toFixed(2)}${vat ? ' + VAT' : ''}`
      );
    }
    // Member-gated with no public price (e.g. "Members; non-members may request…")
    if (/members?/i.test(text) && !n) return null;
  }

  if (!text) {
    if (/\bFREE\b/i.test(title) || /\b\(FREE\)/i.test(title)) return 'Free';
    const n = moneyFromText(description);
    if (n) {
      const vat = /\+\s*VAT/i.test(description);
      return normalizeExternalPriceLabel(
        `From £${Number.isInteger(n) ? n : n.toFixed(2)}${vat ? ' + VAT' : ''}`
      );
    }
  }

  return text ? normalizeExternalPriceLabel(text) : '';
}

/** Title / organiser pattern defaults when still blank after extraction. */
function priceFallback(ev) {
  const title = String(ev.title || '');
  const air = String(ev.airtable_id || '');
  const url = String(ev.external_booking_url || '');

  if (/Property Directors Club/i.test(title)) return 'See booking page';
  if (/Ladies Network/i.test(title)) {
    if (/Christmas Lunch/i.test(title)) return 'Tickets available';
    return 'Guests welcome';
  }
  if (/FORE Business/i.test(title) && /Southampton/i.test(title)) return 'From £85';
  if (/Elevating Your Potential|strive/i.test(title) || air.startsWith('strive-pcc')) return 'Free';
  if (/DW Onboarding Webinar|DW Superstars/i.test(title)) return 'Free';
  if (/PA Showcase/i.test(title)) return 'Free';
  if (/Eye on Shropshire|Marches Growth|Build Your Business|Co-Work Hub|Expert Marketing/i.test(title))
    return 'Free';
  if (/Talk Property|Talk Business Café/i.test(title)) return 'Free';
  if (/HLN\d+|Hexagon Legal/i.test(title) || air.startsWith('hln-2027')) return 'Tickets available';
  if (/Ilkley Business Awards/i.test(title)) return 'Tickets available';
  if (/All-Energy/i.test(title)) return 'Tickets available';
  if (/SNN /i.test(title)) return 'Tickets available';
  if (/Global Woman/i.test(title)) return 'Tickets available';
  if (/Construction Business Club/i.test(title)) return 'Free';
  if (/Business Network —|Business-Network/i.test(title) || /business-network\.co\.uk/i.test(url))
    return 'Tickets available';
  if (/Trouble Club|Sadiah Qureshi|Zanny Minton|Tracey Moloney/i.test(title)) return 'Tickets available';
  if (/Networking Breakfast/i.test(title) && air.includes('ilkley-ipc')) return 'Tickets available';
  if (/Meet the Members/i.test(title)) return 'Guests welcome';
  if (/Procurement Peer|Digital Web Managers Peer/i.test(title)) return 'Tickets available';
  if (/ESBC Business Engagement/i.test(title)) return 'Free';
  if (/She Thrives/i.test(title)) return 'Tickets available';
  if (/DARETOGROW|AI Festival|Business Growth - Pricing/i.test(title)) return 'Tickets available';
  if (/Hydrogen|All-Energy/i.test(title)) return 'Tickets available';
  if (/London Connector|Property Entrepreneurs|PPB /i.test(title)) return null; // leave if already set
  return 'Tickets available';
}

function desiredType(ev) {
  const title = String(ev.title || '');
  const current = String(ev.event_type || '').trim();
  if (/\bwebinar\b/i.test(title)) return 'Webinar';
  if (current === 'Events' && /FORE|golf|networking/i.test(title)) return 'Meeting';
  if (current === 'Networking') return 'Meeting';
  return normalizeEventType(current);
}

function isInviteOnlyListing(ev) {
  const price = String(ev.external_price_label || '');
  const desc = String(ev.description || '');
  const title = String(ev.title || '');
  if (/invitation\s+only|invite[- ]only|members?\s+only/i.test(price)) return true;
  if (/^members?$/i.test(price.trim())) return true;
  if (/members?;\s*non[- ]?members?\s+may\s+request/i.test(price)) return true;
  if (/invitation[- ]only/i.test(desc) && /Property Catalyst Club/i.test(title)) return true;
  return false;
}

async function fetchAll(sb) {
  const rows = [];
  let from = 0;
  const page = 1000;
  for (;;) {
    const { data, error } = await sb
      .from('events')
      .select(
        'id,title,description,event_type,image_url,photo_url,status,checkout_mode,external_booking_url,external_price_label,organiser_id,starts_at,airtable_id,created_at'
      )
      .gte('created_at', SINCE)
      .order('created_at', { ascending: true })
      .range(from, from + page - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < page) break;
    from += page;
  }
  return rows;
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  const events = await fetchAll(sb);
  console.log('Loaded', events.length, 'events since', SINCE.slice(0, 10));

  const patches = [];
  const cancelIds = [];
  const stats = {
    image_unwrap: 0,
    image_fill: 0,
    price_set: 0,
    price_shorten: 0,
    desc_strip_email: 0,
    type_fix: 0,
    cancel_invite_only: 0,
  };

  for (const ev of events) {
    if (/cancel/i.test(String(ev.status || ''))) continue;

    if (isInviteOnlyListing(ev)) {
      cancelIds.push(ev.id);
      stats.cancel_invite_only += 1;
      continue;
    }

    const patch = {};
    const imgRaw = String(ev.image_url || ev.photo_url || '').trim();
    if (/img\.evbuc\.com/i.test(imgRaw)) {
      const unwrapped = unwrapEvbuc(imgRaw);
      if (unwrapped && unwrapped !== imgRaw) {
        patch.image_url = unwrapped;
        stats.image_unwrap += 1;
      }
    } else if (!imgRaw && ev.organiser_id === BNI_STOCKTON_ORG) {
      patch.image_url = BNI_FALLBACK_IMAGE;
      stats.image_fill += 1;
    }

    const typeWanted = desiredType(ev);
    if (typeWanted && typeWanted !== ev.event_type) {
      patch.event_type = typeWanted;
      stats.type_fix += 1;
    }

    let desc = String(ev.description || '');
    if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(desc)) {
      const cleaned = stripEmails(desc);
      if (cleaned && cleaned !== desc) {
        patch.description = cleaned;
        desc = cleaned;
        stats.desc_strip_email += 1;
      }
    }

    const priceNow = String(ev.external_price_label || '').trim();
    let nextPrice = shortenGuestPrice(priceNow, ev.title, desc);
    if (nextPrice == null) {
      // Member/invite gated with no guest price — soft-cancel.
      cancelIds.push(ev.id);
      stats.cancel_invite_only += 1;
      continue;
    }
    if (!nextPrice) {
      nextPrice = priceFallback(ev) || '';
    }
    nextPrice = normalizeExternalPriceLabel(nextPrice);
    if (nextPrice && nextPrice !== priceNow) {
      patch.external_price_label = nextPrice;
      if (!priceNow) stats.price_set += 1;
      else stats.price_shorten += 1;
    }

    if (Object.keys(patch).length) {
      patches.push({ id: ev.id, title: ev.title, patch });
    }
  }

  console.log('Stats:', stats);
  console.log('Patches:', patches.length, '| Cancel invite-only:', cancelIds.length);

  const sample = patches.slice(0, 25).map((p) => ({
    title: String(p.title).slice(0, 55),
    patch: p.patch,
  }));
  console.log('Sample patches:', JSON.stringify(sample, null, 2));

  fs.writeFileSync(
    path.join(__dirname, 'data', '_audit-fix-plan-dec8-9.json'),
    JSON.stringify({ stats, cancelIds, patches }, null, 2)
  );

  if (!APPLY) {
    console.log('Dry run only. Re-run with --apply to write changes.');
    return;
  }

  let ok = 0;
  let fail = 0;
  for (const row of patches) {
    const { error } = await sb.from('events').update(row.patch).eq('id', row.id);
    if (error) {
      fail += 1;
      console.error('update fail', row.id, error.message);
    } else ok += 1;
  }
  for (const id of cancelIds) {
    const { error } = await sb
      .from('events')
      .update({ status: 'cancelled' })
      .eq('id', id);
    if (error) {
      fail += 1;
      console.error('cancel fail', id, error.message);
    } else ok += 1;
  }
  console.log('Applied ok=', ok, 'fail=', fail);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
