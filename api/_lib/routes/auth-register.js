const { setSessionCookie, json, setCors, hubViewFromRequest, isAdminRole } = require('../auth');
const { useSupabase } = require('../supabase');
const sbAuth = require('../supabase-auth');
const {
  setAccountWelcomePolicy,
  ACCOUNT_WELCOME_AFTER_VERIFY,
  ACCOUNT_WELCOME_SKIP,
} = require('../account-emails');
const { enforceRateLimitAsync, clientIp } = require('../rate-limit');
const { verifyTurnstileToken } = require('../turnstile');
const { validateNewPassword } = require('../password-policy');
const { explicitDiscoverableConsent } = require('../hubert-matchmaker-profile');
const { getOrganiserAccessStatus } = require('../organiser-access-guard');
const {
  sendOrganiserEmailVerification,
  clearOrganiserEmailVerification,
} = require('../organiser-email-verification');
const {
  isOrganiserAuthIntent,
  isOrganiserClaimNext,
  maybeAutoEnableOrganiserAccess,
  redirectAfterOrganiserAuth,
  buildEmailVerifyRedirect,
} = require('../organiser-auth-intent');

module.exports = async function handler(req, res) {
  setCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return json(res, 405, { error: 'method_not_allowed' });

  if (!process.env.SESSION_SECRET) {
    return json(res, 503, {
      error: 'not_configured',
      message: 'Set SESSION_SECRET in Vercel.',
    });
  }

  if (!useSupabase()) {
    return json(res, 503, {
      error: 'not_configured',
      message: 'Supabase is not configured. See SUPABASE-FRESH-START.md.',
    });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }

  const email = String(body.email || '')
    .trim()
    .toLowerCase();
  const password = String(body.password || '');
  const name = String(body.name || '').trim();
  const company = String(body.company || '').trim();
  const location = String(body.location || '').trim();
  const marketingOptIn = Boolean(body.marketingOptIn ?? body.marketing_opt_in);
  const nextRaw = String(body.next || '');
  const utmCampaign = String(body.utmCampaign || body.utm_campaign || '')
    .trim()
    .toLowerCase();
  const utmSource = String(body.utmSource || body.utm_source || '')
    .trim()
    .toLowerCase();
  const signupSourceRaw = String(body.signupSource || body.signup_source || '')
    .trim()
    .toLowerCase();
  // TINA leaflet QR: intros are part of this join path (disclosed on /register).
  // Do not rely on a pre-ticked checkbox (GDPR Recital 32).
  const tinaLbsJoin =
    utmCampaign === 'tina_lbs' ||
    utmSource === 'the_business_show_london' ||
    signupSourceRaw === 'tina_lbs' ||
    /tina_lbs|lbs-tina-join/i.test(nextRaw);
  let signupSource = tinaLbsJoin ? 'tina_lbs' : signupSourceRaw || null;
  // If they unlocked Match me first then registered later without the CTA params,
  // still attribute the member to the quiz when the lead email matches.
  if (!signupSource && email) {
    try {
      const { getSupabaseAdmin, isSupabaseConfigured } = require('../supabase');
      if (isSupabaseConfigured()) {
        const quizLead = await getSupabaseAdmin()
          .from('event_quiz_signups')
          .select('id')
          .eq('email', email)
          .maybeSingle();
        if (quizLead.data && quizLead.data.id) signupSource = 'events_quiz';
      }
    } catch {
      /* attribution is best-effort — registration must still succeed */
    }
  }
  const hubertOptIn =
    tinaLbsJoin ||
    Boolean(body.hubertOptIn ?? body.hubert_opt_in ?? body.hubertIntros ?? body.hubert_intros);
  // UK GDPR Art. 4(11) / Recital 32: being put forward is separate from joining.
  // Only a boolean true counts. The leaflet campaign must not imply this consent.
  const discoverable = explicitDiscoverableConsent(body.discoverable);
  const termsAccepted =
    body.termsAccepted === true ||
    body.terms_accepted === true ||
    body.terms === true ||
    body.terms === 'true';

  if (!name) {
    return json(res, 400, {
      error: 'missing_name',
      message: 'Please enter your full name.',
    });
  }
  if (tinaLbsJoin && !company) {
    return json(res, 400, {
      error: 'missing_company',
      message: 'Please enter your company.',
    });
  }
  if (tinaLbsJoin && !location) {
    return json(res, 400, {
      error: 'missing_location',
      message: 'Please enter your location (city or town).',
    });
  }
  if (!email || !password) {
    return json(res, 400, {
      error: 'missing_fields',
      message: 'Enter your email and a password.',
    });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json(res, 400, { error: 'invalid_email', message: 'Enter a valid email address.' });
  }
  const passwordCheck = validateNewPassword(password);
  if (!passwordCheck.ok) {
    return json(res, 400, {
      error: passwordCheck.error,
      message: passwordCheck.message,
    });
  }
  if (!termsAccepted) {
    return json(res, 400, {
      error: 'terms_required',
      message: 'Please agree to the Terms & conditions and Privacy policy.',
    });
  }

  const limited = await enforceRateLimitAsync(req, res, 'auth_register', { max: 8, windowMs: 300_000 });
  if (!limited.allowed) {
    return json(res, 429, {
      error: 'rate_limited',
      message: 'Too many sign-up attempts. Please wait a few minutes and try again.',
      retryAfterSec: limited.retryAfterSec,
    });
  }

  const captcha = await verifyTurnstileToken(
    body.turnstileToken || body['cf-turnstile-response'],
    clientIp(req)
  );
  if (!captcha.ok) {
    return json(res, 400, {
      error: captcha.error || 'captcha_failed',
      message: 'Please complete the security check and try again.',
    });
  }

  try {
    const user = await sbAuth.registerUser({
      email,
      password,
      name,
      company: company || null,
      location: location || null,
      signupSource,
      marketingOptIn,
      hubertOptIn,
      discoverable,
    });

    const sessionUser = {
      sub: user.id,
      email: user.email,
      role: user.role,
      name: user.name || name || '',
    };

    if (!setSessionCookie(res, sessionUser)) {
      return json(res, 503, { error: 'session_failed' });
    }

    let redirect = body.next || '/welcome';
    if (hubViewFromRequest(req) === 'organiser' && !body.next) {
      redirect = '/welcome';
    }

    // Claim flow sends organiser_claim_confirmed right after Yes — skip generic welcome.
    const claimSignup =
      String(body.intent || '')
        .trim()
        .toLowerCase() === 'organiser-claim' || isOrganiserClaimNext(body.next);

    try {
      const { bootstrapOrganiserFromPendingClaims } = require('../supabase-organiser-claims');
      await bootstrapOrganiserFromPendingClaims(sessionUser);
    } catch {
      /* registration succeeds even if bootstrap fails */
    }

    let autoEnable = { enabled: false, redirect: null };
    if (isOrganiserAuthIntent({ next: body.next, intent: body.intent })) {
      try {
        // Register owns the verification email so we do not send twice.
        autoEnable = await maybeAutoEnableOrganiserAccess(sessionUser, res, {
          skipVerificationEmail: true,
        });
      } catch {
        /* registration succeeds even if auto-enable fails */
      }
    }

    redirect = redirectAfterOrganiserAuth({
      next: body.next,
      intent: body.intent,
      autoResult: autoEnable,
      defaultRedirect: redirect,
    });

    // Self-serve signup always needs a fresh inbox code. Staff provisioning
    // marks organiser_email_verified_at without inbox proof — that must not
    // unlock Welcome or skip Confirm your email.
    if (!isAdminRole(sessionUser.role)) {
      try {
        await clearOrganiserEmailVerification(sessionUser.sub);
      } catch {
        /* Still send the confirm email below */
      }
    }

    const accessStatus = await getOrganiserAccessStatus(sessionUser);
    let emailSent = false;
    // Admins keep any prior verify flag; everyone else was cleared above.
    const requiresEmailVerification =
      !isAdminRole(sessionUser.role) || !accessStatus.organiserEmailVerified;

    // Confirm-your-email goes out at signup. Welcome is NEVER sent here —
    // only after a successful code submit (see auth-verify-organiser-email).
    if (requiresEmailVerification) {
      const afterVerify = redirect;
      try {
        await sendOrganiserEmailVerification({
          userId: sessionUser.sub,
          email: sessionUser.email,
          name: sessionUser.name,
        });
        emailSent = true;
      } catch {
        emailSent = false;
      }
      // Business Show leaflet QR: keep them on the quick join URL so attendance
      // can record on the stand. Confirmation email still sends; they finish
      // the code when they have a moment (not before show check-in).
      if (!tinaLbsJoin) {
        // The code stays in the email. This redirect only opens the entry form.
        redirect = buildEmailVerifyRedirect({
          next: afterVerify,
          email: sessionUser.email,
        });
      }
    }

    try {
      await setAccountWelcomePolicy(
        sessionUser.sub,
        claimSignup ? ACCOUNT_WELCOME_SKIP : ACCOUNT_WELCOME_AFTER_VERIFY
      );
    } catch {
      /* Policy is best-effort; verify can still send welcome when unset */
    }

    return json(res, 201, {
      ok: true,
      message: tinaLbsJoin
        ? emailSent
          ? 'Account created — recording show attendance. Confirm your email when you can (code sent).'
          : 'Account created — recording show attendance. You can confirm your email later from your account.'
        : requiresEmailVerification
          ? emailSent
            ? 'Account created — check your email for a confirmation code.'
            : 'Account created — confirm your email to continue.'
          : 'Your account has been created.',
      user: sessionUser,
      redirect,
      requiresEmailVerification,
      emailSent,
      deferEmailVerification: Boolean(tinaLbsJoin && requiresEmailVerification),
    });
  } catch (e) {
    const msg = e.message || 'Could not create your account.';
    const code = /already exists/i.test(msg) ? 'email_exists' : 'register_failed';
    return json(res, code === 'email_exists' ? 409 : 500, {
      error: code,
      message: msg,
    });
  }
};
