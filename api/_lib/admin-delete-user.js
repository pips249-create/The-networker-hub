/**
 * Admin account erasure — remove Auth login + personal hub rows.
 * Keeps financial registrations / reviews (attendee_id set null via FK).
 */
const { getSupabaseAdmin } = require('./supabase');
const { isAdminRole } = require('./auth');
const sbAuth = require('./supabase-auth');

function err(message, status, code) {
  const e = new Error(message);
  e.status = status || 400;
  e.code = code || 'delete_failed';
  return e;
}

async function safeDelete(sb, table, build) {
  try {
    const { error, count } = await build(sb.from(table).delete({ count: 'exact' }));
    if (error) {
      if (/does not exist|schema cache|relation/i.test(error.message || '')) {
        return { table, deleted: 0, skipped: true };
      }
      return { table, deleted: 0, error: error.message };
    }
    return { table, deleted: count || 0 };
  } catch (e) {
    return { table, deleted: 0, error: e.message || String(e) };
  }
}

async function safeUpdate(sb, table, patch, build) {
  try {
    const { error, count } = await build(sb.from(table).update(patch, { count: 'exact' }));
    if (error) {
      if (/does not exist|schema cache|relation/i.test(error.message || '')) {
        return { table, updated: 0, skipped: true };
      }
      return { table, updated: 0, error: error.message };
    }
    return { table, updated: count || 0 };
  } catch (e) {
    return { table, updated: 0, error: e.message || String(e) };
  }
}

async function resolveTarget({ userId, email }) {
  let targetId = String(userId || '').trim();
  let targetEmail = String(email || '')
    .trim()
    .toLowerCase();
  let hub = null;
  let authUser = null;

  if (!targetId && targetEmail) {
    const found = await sbAuth.findUserByEmail(targetEmail);
    if (!found) throw err('No account for this email.', 404, 'user_not_found');
    targetId = found.id;
    targetEmail = String(found.email || targetEmail)
      .trim()
      .toLowerCase();
  }
  if (!targetId) throw err('Missing user id or email.', 400, 'missing_user');

  const sb = getSupabaseAdmin();
  const { data: authData, error: authErr } = await sb.auth.admin.getUserById(targetId);
  if (authErr) throw err(authErr.message, 500, 'auth_lookup_failed');
  authUser = authData?.user || null;
  if (!authUser && !targetEmail) {
    throw err('No Auth user found for this id.', 404, 'user_not_found');
  }
  if (!targetEmail) {
    targetEmail = String(authUser?.email || '')
      .trim()
      .toLowerCase();
  }

  try {
    hub = await sbAuth.getHubAccount(targetId);
  } catch {
    hub = null;
  }

  return { targetId, targetEmail, hub, authUser };
}

async function deleteAdminUserAccount({
  userId,
  email,
  actorUserId,
  confirmOrganiserUnlink = false,
}) {
  if (!String(userId || '').trim() && !String(email || '').trim()) {
    throw err('Missing user id or email.', 400, 'missing_user');
  }
  const { targetId, targetEmail, hub, authUser } = await resolveTarget({ userId, email });
  const sb = getSupabaseAdmin();

  if (actorUserId && String(actorUserId) === String(targetId)) {
    throw err('You cannot delete your own admin account from here.', 400, 'cannot_delete_self');
  }
  if (hub && isAdminRole(hub.role)) {
    throw err('Platform admin accounts cannot be deleted here.', 403, 'cannot_delete_admin');
  }

  const organisersRes = await sb
    .from('organisers')
    .select('id, name, listing_status, stripe_account_id, supabase_user_id')
    .eq('supabase_user_id', targetId);
  if (organisersRes.error) throw err(organisersRes.error.message, 500, 'organiser_lookup_failed');
  const ownedOrganisers = organisersRes.data || [];
  const stripeLinked = ownedOrganisers.filter((o) => String(o.stripe_account_id || '').trim());
  if (stripeLinked.length && !confirmOrganiserUnlink) {
    throw err(
      'This user owns an organiser profile with Stripe Connect. Unlink/transfer payouts first, or confirm organiser unlink.',
      409,
      'organiser_stripe_linked'
    );
  }
  if (ownedOrganisers.length && !confirmOrganiserUnlink) {
    throw err(
      'This user owns ' +
        ownedOrganisers.length +
        ' organiser profile(s). Confirm unlink to keep the public group page and remove their login.',
      409,
      'organiser_owned'
    );
  }

  const attendeeByUser = await sb
    .from('attendees')
    .select('id, email, name')
    .eq('supabase_user_id', targetId)
    .limit(5);
  if (attendeeByUser.error) throw err(attendeeByUser.error.message, 500, 'attendee_lookup_failed');
  const attendees = [...(attendeeByUser.data || [])];
  if (targetEmail) {
    const attendeeByEmail = await sb
      .from('attendees')
      .select('id, email, name')
      .eq('email', targetEmail)
      .limit(5);
    if (attendeeByEmail.error) throw err(attendeeByEmail.error.message, 500, 'attendee_lookup_failed');
    (attendeeByEmail.data || []).forEach((row) => {
      if (!attendees.some((a) => a.id === row.id)) attendees.push(row);
    });
  }
  const attendeeIds = attendees.map((a) => a.id).filter(Boolean);

  const steps = [];

  if (ownedOrganisers.length) {
    let unlink = await sb
      .from('organisers')
      .update({
        supabase_user_id: null,
        email: null,
        contact_email: null,
      })
      .eq('supabase_user_id', targetId)
      .select('id, name');
    if (unlink.error && /contact_email/i.test(unlink.error.message || '')) {
      unlink = await sb
        .from('organisers')
        .update({
          supabase_user_id: null,
          email: null,
        })
        .eq('supabase_user_id', targetId)
        .select('id, name');
    }
    if (unlink.error) throw err(unlink.error.message, 500, 'organiser_unlink_failed');
    steps.push({
      table: 'organisers',
      unlinked: (unlink.data || []).length,
      names: (unlink.data || []).map((r) => r.name).filter(Boolean),
    });
  }

  if (targetEmail) {
    steps.push(
      await safeDelete(sb, 'preview_waitlist', (q) => q.eq('email', targetEmail)),
      await safeDelete(sb, 'weekly_picks_signups', (q) => q.eq('email', targetEmail)),
      await safeDelete(sb, 'event_quiz_signups', (q) => q.eq('email', targetEmail)),
      await safeDelete(sb, 'city_partner_waitlist', (q) => q.eq('email', targetEmail)),
      await safeDelete(sb, 'international_country_interest', (q) => q.eq('email', targetEmail)),
      await safeDelete(sb, 'international_group_intake', (q) => q.eq('email', targetEmail))
    );
    steps.push(
      await safeUpdate(
        sb,
        'opportunity_enquiries',
        {
          enquirer_email: 'deleted@thenetworkeruk.invalid',
          enquirer_name: 'Deleted user',
          message: '[Redacted — account deleted]',
        },
        (q) => q.eq('enquirer_email', targetEmail)
      )
    );
    steps.push(
      await safeUpdate(
        sb,
        'complaints',
        {
          complainant_email: 'deleted@thenetworkeruk.invalid',
          complainant_name: 'Deleted user',
        },
        (q) => q.eq('complainant_email', targetEmail)
      )
    );
  }

  if (attendeeIds.length) {
    // Favourites / saved searches / claims cascade or set-null via FK when attendee rows go.
    for (const id of attendeeIds) {
      const delAtt = await sb.from('attendees').delete().eq('id', id).select('id');
      if (delAtt.error) throw err(delAtt.error.message, 500, 'attendee_delete_failed');
      steps.push({ table: 'attendees', deleted: (delAtt.data || []).length, id });
    }
  }

  const delHub = await sb.from('hub_accounts').delete().eq('user_id', targetId).select('user_id');
  if (delHub.error) throw err(delHub.error.message, 500, 'hub_account_delete_failed');
  steps.push({ table: 'hub_accounts', deleted: (delHub.data || []).length });

  if (authUser) {
    const { error: delAuthErr } = await sb.auth.admin.deleteUser(targetId);
    if (delAuthErr) throw err(delAuthErr.message, 500, 'auth_delete_failed');
    steps.push({ table: 'auth.users', deleted: 1 });
  } else {
    steps.push({ table: 'auth.users', deleted: 0, skipped: true });
  }

  return {
    ok: true,
    deletedUserId: targetId,
    deletedEmail: targetEmail || null,
    hadAuthUser: Boolean(authUser),
    organiserProfilesUnlinked: ownedOrganisers.length,
    steps,
    message:
      'Account deleted' +
      (targetEmail ? ' for ' + targetEmail : '') +
      '. Booking records are kept without personal link where required.',
  };
}

module.exports = {
  deleteAdminUserAccount,
};
