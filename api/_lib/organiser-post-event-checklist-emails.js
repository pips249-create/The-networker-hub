/**
 * Shortly after an event ends, email the organiser a two-step checklist:
 * mark no-shows before review emails go out, then send the attendee round-up.
 *
 * Multiple events that end in the same cron window for the same notification
 * email are batched into one digest (not one email per event).
 */
const { sendTemplatedEmail } = require('./send-template-email');
const { resolveOrganiserNotificationEmail } = require('./organiser-notification-email');
const { formatDateTimeLong } = require('./event-timezone');
const { siteBase, organiserDashboardUrl } = require('./hub-email-urls');
const { baseEmailVars } = require('./lifecycle-emails');
const { claimRowTimestamp, releaseRowTimestamp } = require('./email-send-claim');

const CHECKLIST_MAX_AGE_HOURS = 48;
const CHECKLIST_START_FALLBACK_HOURS = 2;
const CHECKLIST_BATCH_LIMIT = 20;

function hoursAgo(hours) {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function eventEndIso(eventRow) {
  if (eventRow?.ends_at) return eventRow.ends_at;
  if (!eventRow?.starts_at) return null;
  const startMs = new Date(eventRow.starts_at).getTime();
  if (Number.isNaN(startMs)) return null;
  return new Date(startMs + CHECKLIST_START_FALLBACK_HOURS * 60 * 60 * 1000).toISOString();
}

function eventIsDueForChecklist(eventRow, nowMs, minEndIso) {
  if (String(eventRow.status || '').toLowerCase() === 'cancelled') return false;
  const endIso = eventEndIso(eventRow);
  if (!endIso) return false;
  const endMs = new Date(endIso).getTime();
  if (Number.isNaN(endMs)) return false;
  if (endMs > nowMs) return false;
  if (endIso < minEndIso) return false;
  return true;
}

async function countEligibleAttendees(sb, eventId) {
  const { count, error } = await sb
    .from('registrations')
    .select('id', { count: 'exact', head: true })
    .eq('event_id', eventId)
    .in('payment_status', ['Paid', 'Free'])
    .neq('application_status', 'Denied')
    .is('cancelled_at', null);
  if (error) throw new Error(error.message);
  return Number(count) || 0;
}

function buildCtaButtonsHtml(attendeesUrl, roundupUrl) {
  return (
    '<a href="' +
    escapeHtml(attendeesUrl) +
    '" style="display:inline-block;text-align:center;padding:14px 32px;background:#1c2040;border-radius:999px;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none;margin:0 6px 10px;">Mark no-shows &rarr;</a>' +
    '<a href="' +
    escapeHtml(roundupUrl) +
    '" style="display:inline-block;text-align:center;padding:14px 32px;background:#4aa8f0;border-radius:999px;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none;margin:0 6px 10px;">Send round-up</a>'
  );
}

function buildEventsChecklistHtml(items, siteUrl) {
  if (!items || items.length < 2) return '';

  const rows = items
    .map((item) => {
      const title = String(item.eventRow?.title || 'your event').trim();
      const dateLabel = formatDateTimeLong(item.eventRow?.starts_at) || 'Date TBC';
      const count = Number(item.attendeeCount) || 0;
      const attendeesUrl = organiserDashboardUrl(siteUrl, {
        panel: 'events-attendees',
        eventId: item.eventRow.id,
      });
      const roundupUrl = organiserDashboardUrl(siteUrl, {
        panel: 'communicate',
        eventId: item.eventRow.id,
      });
      return (
        '<tr><td style="padding:14px 0;border-top:1px solid #e8ecf5;">' +
        '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;font-weight:600;color:#1c2040;margin:0 0 4px;line-height:1.35;">' +
        escapeHtml(title) +
        '</p>' +
        '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:14px;line-height:1.5;color:#635c5e;margin:0 0 10px;">' +
        escapeHtml(dateLabel) +
        ' · ' +
        count +
        ' booking' +
        (count === 1 ? '' : 's') +
        '</p>' +
        '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:14px;margin:0;">' +
        '<a href="' +
        escapeHtml(attendeesUrl) +
        '" style="color:#4aa8f0;font-weight:700;text-decoration:none;">Mark no-shows</a>' +
        '&nbsp;&nbsp;·&nbsp;&nbsp;' +
        '<a href="' +
        escapeHtml(roundupUrl) +
        '" style="color:#4aa8f0;font-weight:700;text-decoration:none;">Send round-up</a>' +
        '</p>' +
        '</td></tr>'
      );
    })
    .join('');

  return (
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 8px;">' +
    '<tr><td style="padding:0 0 8px;">' +
    '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:13px;font-weight:700;color:#9a7aa8;text-transform:uppercase;letter-spacing:1px;margin:0;">Your events</p>' +
    '</td></tr>' +
    rows +
    '</table>'
  );
}

/**
 * Build template variables for one organiser notification (1+ events).
 * @param {{ organiserName: string, siteUrl: string, items: Array<{ eventRow: object, attendeeCount: number }> }} args
 */
function buildOrganiserPostEventChecklistVars({ organiserName, siteUrl, items }) {
  const list = Array.isArray(items) ? items.filter((item) => item?.eventRow?.id) : [];
  const name = String(organiserName || '').trim() || 'there';
  const site = siteUrl || siteBase();
  const first = list[0];
  const firstTitle = String(first?.eventRow?.title || 'your event').trim();
  const firstDate = formatDateTimeLong(first?.eventRow?.starts_at) || '';
  const firstCount = Number(first?.attendeeCount) || 0;

  if (list.length <= 1) {
    const attendeesUrl = organiserDashboardUrl(site, {
      panel: 'events-attendees',
      eventId: first?.eventRow?.id,
    });
    const roundupUrl = organiserDashboardUrl(site, {
      panel: 'communicate',
      eventId: first?.eventRow?.id,
    });
    return {
      ...baseEmailVars(site),
      organiser_name: name,
      event_name: firstTitle,
      event_date: firstDate,
      attendee_count: String(firstCount),
      attendees_url: attendeesUrl,
      roundup_url: roundupUrl,
      checklist_subject: 'After ' + firstTitle + ' — two quick steps',
      hero_title: 'Two quick steps for ' + firstTitle,
      intro_text:
        'Hi ' +
        name +
        ', ' +
        firstTitle +
        ' on ' +
        firstDate +
        ' has ' +
        firstCount +
        ' confirmed booking' +
        (firstCount === 1 ? '' : 's') +
        '. A couple of minutes now keeps reviews honest and helps guests follow up.',
      events_checklist_html: '',
      cta_buttons_html: buildCtaButtonsHtml(attendeesUrl, roundupUrl),
    };
  }

  const totalBookings = list.reduce((sum, item) => sum + (Number(item.attendeeCount) || 0), 0);
  const dashboardUrl = organiserDashboardUrl(site, { panel: 'events-attendees' });
  return {
    ...baseEmailVars(site),
    organiser_name: name,
    event_name: 'your events',
    event_date: '',
    attendee_count: String(totalBookings),
    attendees_url: dashboardUrl,
    roundup_url: organiserDashboardUrl(site, { panel: 'communicate' }),
    checklist_subject: 'After your events — two quick steps',
    hero_title: 'Two quick steps for your events',
    intro_text:
      'Hi ' +
      name +
      ', ' +
      list.length +
      ' of your events just finished with ' +
      totalBookings +
      ' confirmed booking' +
      (totalBookings === 1 ? '' : 's') +
      ' in total. A couple of minutes now keeps reviews honest and helps guests follow up.',
    events_checklist_html: buildEventsChecklistHtml(list, site),
    cta_buttons_html:
      '<a href="' +
      escapeHtml(dashboardUrl) +
      '" style="display:inline-block;text-align:center;padding:14px 32px;background:#1c2040;border-radius:999px;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none;margin:0 6px 10px;">Open organiser dashboard &rarr;</a>',
  };
}

function groupChecklistItemsByEmail(items) {
  const groups = new Map();
  for (const item of items || []) {
    const email = String(item?.email || '')
      .trim()
      .toLowerCase();
    if (!email) continue;
    if (!groups.has(email)) {
      groups.set(email, {
        email,
        organiserName: item.organiserName || '',
        items: [],
      });
    }
    const group = groups.get(email);
    if (!group.organiserName && item.organiserName) group.organiserName = item.organiserName;
    group.items.push(item);
  }
  for (const group of groups.values()) {
    group.items.sort(
      (a, b) => new Date(a.eventRow?.starts_at || 0) - new Date(b.eventRow?.starts_at || 0)
    );
  }
  return [...groups.values()];
}

async function sendDueOrganiserPostEventChecklistEmails(sb, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const dryRun = opts.dryRun === true;
  const result = { sent: 0, skipped: 0, errors: [], grouped: 0 };
  const nowMs = Date.now();
  const minEndIso = hoursAgo(CHECKLIST_MAX_AGE_HOURS);
  const lookbackIso = hoursAgo(CHECKLIST_MAX_AGE_HOURS + CHECKLIST_START_FALLBACK_HOURS);

  const eventSelect =
    'id, title, slug, starts_at, ends_at, organiser_id, status, post_event_organiser_checklist_sent_at';
  const [endedWithEndRes, endedWithoutEndRes] = await Promise.all([
    sb
      .from('events')
      .select(eventSelect)
      .is('post_event_organiser_checklist_sent_at', null)
      .lte('ends_at', new Date(nowMs).toISOString())
      .gte('ends_at', minEndIso)
      .not('organiser_id', 'is', null)
      .neq('status', 'cancelled'),
    sb
      .from('events')
      .select(eventSelect)
      .is('post_event_organiser_checklist_sent_at', null)
      .is('ends_at', null)
      .lte('starts_at', new Date(nowMs).toISOString())
      .gte('starts_at', lookbackIso)
      .not('organiser_id', 'is', null)
      .neq('status', 'cancelled'),
  ]);
  if (endedWithEndRes.error) {
    if (/post_event_organiser_checklist_sent_at|column/i.test(endedWithEndRes.error.message || '')) {
      return result;
    }
    throw new Error(endedWithEndRes.error.message);
  }
  if (endedWithoutEndRes.error) throw new Error(endedWithoutEndRes.error.message);

  const eventById = {};
  for (const row of [...(endedWithEndRes.data || []), ...(endedWithoutEndRes.data || [])]) {
    if (row?.id && eventIsDueForChecklist(row, nowMs, minEndIso)) {
      eventById[row.id] = row;
    }
  }
  const events = Object.values(eventById);
  const siteUrl = siteBase();
  const notifyCache = new Map();
  const eligible = [];

  for (const eventRow of events) {
    try {
      const attendeeCount = await countEligibleAttendees(sb, eventRow.id);
      if (attendeeCount < 1) {
        result.skipped += 1;
        continue;
      }

      const orgId = String(eventRow.organiser_id || '').trim();
      let notify = notifyCache.get(orgId);
      if (!notify) {
        notify = await resolveOrganiserNotificationEmail(sb, orgId);
        notifyCache.set(orgId, notify);
      }
      const to = String(notify.email || '')
        .trim()
        .toLowerCase();
      if (!to) {
        result.skipped += 1;
        continue;
      }

      eligible.push({
        eventRow,
        attendeeCount,
        email: to,
        organiserName: String(notify.name || '').trim(),
      });
    } catch (e) {
      result.errors.push({
        event_id: eventRow.id,
        error: e.message || String(e),
      });
    }
  }

  const groups = groupChecklistItemsByEmail(eligible);
  result.grouped = groups.length;

  for (const group of groups) {
    if (result.sent >= CHECKLIST_BATCH_LIMIT) break;
    const claimedAt = new Date().toISOString();
    const claimedIds = [];
    try {
      if (dryRun) {
        result.sent += 1;
        continue;
      }

      for (const item of group.items) {
        const claimed = await claimRowTimestamp(sb, {
          table: 'events',
          id: item.eventRow.id,
          column: 'post_event_organiser_checklist_sent_at',
          claimedAt,
        });
        if (claimed) claimedIds.push(item.eventRow.id);
      }
      if (!claimedIds.length) {
        result.skipped += 1;
        continue;
      }

      const claimedItems = group.items.filter((item) => claimedIds.includes(item.eventRow.id));
      const variables = buildOrganiserPostEventChecklistVars({
        organiserName: group.organiserName,
        siteUrl,
        items: claimedItems,
      });

      try {
        await sendTemplatedEmail({
          slug: 'organiser_post_event_checklist',
          to: group.email,
          variables,
          skipEmailCheck: true,
        });
      } catch (sendErr) {
        for (const eventId of claimedIds) {
          await releaseRowTimestamp(sb, {
            table: 'events',
            id: eventId,
            column: 'post_event_organiser_checklist_sent_at',
            claimedAt,
          });
        }
        throw sendErr;
      }
      result.sent += 1;
    } catch (e) {
      if (e.code === 'emails_disabled') result.skipped += 1;
      else {
        result.errors.push({
          email: group.email,
          event_ids: group.items.map((item) => item.eventRow.id),
          error: e.message || String(e),
        });
      }
    }
  }

  return result;
}

module.exports = {
  sendDueOrganiserPostEventChecklistEmails,
  buildOrganiserPostEventChecklistVars,
  groupChecklistItemsByEmail,
  eventIsDueForChecklist,
};
