/**
 * Sample placeholder values for admin email preview and test sends.
 */
const {
  siteBase,
  emailSiteBase,
  browseEventsUrl,
  hubAccountUrl,
  hubClaimAttendedUrl,
  hubAccountSettingsUrl,
  hubHubertProfileUrl,
  hubPaymentUrl,
  legalPolicyUrl,
  contactUrl,
  unsubscribeUrl,
  logoNavUrl,
  logoFooterUrl,
  logoEmailOnDarkUrl,
  logoFooterLightUrl,
  logoEmailHubertLaunchUrl,
  hubertIconUrl,
  hubertIconCircleUrl,
  supportEmail,
  eventPublicUrl,
  organiserPublicUrl,
  organiserDashboardUrl,
  organiserGroupEditUrl,
  organiserBusinessDashboardUrl,
  opportunityPublicUrl,
} = require('./hub-email-urls');
const { buildDenialEmailVars } = require('./registration-emails');
const { buildMeetingLinkEmailSection, buildPostEventReviewEmailVars } = require('./lifecycle-emails');
const {
  EVENT_MAIN_SPONSOR_SLUGS,
  EVENT_MINI_SPONSOR_SLUGS,
  ORGANISER_EMAIL_SLUGS,
  ORGANISER_MINI_SPONSOR_SLUGS,
  OPPORTUNITY_EMAIL_SLUGS,
  OPPORTUNITY_MINI_SPONSOR_SLUGS,
  HUB_PARTNER_SPONSOR_SLUGS,
} = require('./email-sponsor-sections');
const { campaignSiteVars, applyOrganiserLaunchInviteCopy } = require('./organiser-campaign-defaults');
const { buildListingAlertSeriesCopy } = require('./listing-alert-series');

function sampleRecommendationCard(title, subtitle, url, options = {}) {
  const logoUrl = String((options && options.logoUrl) || '').trim();
  const logoAlt = String((options && options.logoAlt) || 'Organiser').trim() || 'Organiser';
  const logoCell = logoUrl
    ? '<td style="width:56px;vertical-align:top;padding:0 0 0 14px;">' +
      '<img src="' +
      logoUrl +
      '" alt="' +
      logoAlt +
      '" width="48" height="48" style="display:block;width:48px;height:48px;object-fit:contain;border:0;border-radius:10px;background:#ffffff;padding:4px;box-sizing:border-box;" />' +
      '</td>'
    : '';
  return (
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#1c2040;border-radius:14px;margin:0 0 12px;">' +
    '<tr><td style="padding:18px 20px;">' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>' +
    '<td style="vertical-align:top;">' +
    '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;font-weight:600;color:#ffffff;margin:0 0 6px;line-height:1.35;">' +
    title +
    '</p>' +
    '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;color:rgba(255,255,255,0.7);margin:0 0 12px;line-height:1.5;">' +
    subtitle +
    '</p>' +
    '<a href="' +
    url +
    '" style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;font-weight:700;color:#4aa8f0;text-decoration:none;">View &rarr;</a>' +
    '</td>' +
    logoCell +
    '</tr></table>' +
    '</td></tr></table>'
  );
}

function basePreviewVars(siteUrl) {
  const site = emailSiteBase(siteUrl);
  const eventSlug = 'london-founders-breakfast';
  const eventRow = { slug: eventSlug, id: '00000000-0000-4000-8000-000000000010' };
  const organiserRow = { slug: 'city-connectors', id: '00000000-0000-4000-8000-000000000020' };
  const opportunityId = '00000000-0000-4000-8000-000000000030';
  const registrationId = '00000000-0000-4000-8000-000000000001';

  return {
    user_name: 'Alex Morgan',
    user_email: 'alex@example.com',
    event_name: 'London Founders Breakfast',
    event_date: 'Tuesday 12 August 2026',
    event_time: '8:00 AM',
    event_location: 'The Shard, London SE1',
    event_url: eventPublicUrl(eventRow, site),
    ticket_name: 'General admission',
    amount_paid: '£25.00',
    payment_status: 'Paid',
    registration_id: registrationId,
    booking_reference: 'HUB-00000000',
    booked_at: 'Tuesday 10 June 2026 at 2:30 pm',
    ticket_quantity: 1,
    ticket_quantity_label: '1 × General admission',
    hub_account_url: hubAccountUrl(site) + '#saved',
    claim_attended_url: hubClaimAttendedUrl(site),
    account_settings_url: hubAccountSettingsUrl(site),
    hubert_profile_url: hubHubertProfileUrl(site),
    hub_payment_url: hubPaymentUrl(site, registrationId),
    browse_events_url: browseEventsUrl(site),
    opportunities_url: site + '/opportunities/',
    contact_url: contactUrl(site),
    unsubscribe_url: unsubscribeUrl(site),
    privacy_url: legalPolicyUrl(site, 'privacy'),
    terms_url: legalPolicyUrl(site, 'terms'),
    refunds_url: legalPolicyUrl(site, 'refunds'),
    organiser_name: 'City Connectors',
    organiser_url: organiserPublicUrl(organiserRow, site),
    meeting_link: 'https://meet.example.com/london-founders',
    meeting_type: 'Online',
    refund_policy: 'full_refund',
    refund_policy_details: '',
    refund_cutoff_days: 7,
    attendee_name: 'Alex Morgan',
    attendee_email: 'alex@example.com',
    attendee_initial: 'A',
    booking_time: 'Tuesday 10 June 2026 at 2:30 pm',
    tickets_sold: '24',
    tickets_remaining: '3',
    total_revenue: '£600.00',
    pending_applications: '2',
    welcome_url: site + '/welcome',
    dashboard_url: organiserDashboardUrl(site),
    create_event_url: site + '/organiser/event-format',
    connect_url: organiserDashboardUrl(site, { panel: 'revenue' }),
    review_url:
      hubAccountUrl(site) +
      '?review=' +
      encodeURIComponent(eventRow.id) +
      '#review/' +
      encodeURIComponent(eventRow.id),
    site_url: site,
    logo_url: logoNavUrl(site),
    logo_footer_url: logoFooterUrl(site),
    hubert_icon_url: hubertIconUrl(site),
    support_email: supportEmail(),
    owner_name: 'Jordan',
    opportunity_title: 'Marketing agency partnership',
    opportunity_url: opportunityPublicUrl({ id: opportunityId }, site),
    renew_url: site + '/organiser/opportunity-edit?id=' + encodeURIComponent(opportunityId),
    edit_url: site + '/organiser/opportunity-edit?id=' + encodeURIComponent(opportunityId),
    expiry_date: 'Tuesday 12 August 2026',
    expiry_note: 'Your listing is paid until Tuesday 12 August 2026.',
    rejection_note:
      'We could not approve this listing at this time. You can edit your listing and resubmit when you are ready.',
    enquirer_name: 'Sam Taylor',
    lister_name: 'Jordan Lee',
    message_preview: 'Hi, I would like to find out more about this opportunity.',
    amount_net: '£240.00',
    group_name: 'City Connectors',
    badge_label: 'Top 10 networking group on The Networker UK',
    period_label: 'June 2026',
    rank: '8',
    total_ranked: '42',
    average_rating: '4.8',
    review_count: '27',
    profile_url: organiserPublicUrl(organiserRow, site),
    badge_url: site + '/rankings/badge?id=' + encodeURIComponent(organiserRow.id || 'demo'),
    dashboard_url: site + '/organiser/#leaderboard',
    rankings_url: site + '/rankings',
    primary_cta_url: site + '/rankings/badge?id=' + encodeURIComponent(organiserRow.id || 'demo'),
    primary_cta_label: 'Get your website badge',
    secondary_cta_url: site + '/rankings',
    secondary_cta_label: 'See this month’s top groups',
    social_share_text:
      'City Connectors is a Top 10 networking group on The Networker UK for June 2026.',
    screening_industry: 'Financial services',
    screening_job_title: 'Business development manager',
    price_if_approved: '£25.00',
    application_status: 'Pending',
    upcoming_count: '3',
    attendee_count: '12',
    attendees_url: organiserDashboardUrl(site, { panel: 'events-attendees' }),
    roundup_url: organiserDashboardUrl(site, { panel: 'communicate' }),
    checklist_subject: 'After London Founders Breakfast — two quick steps',
    hero_title: 'Two quick steps for London Founders Breakfast',
    intro_text:
      'Hi Alex, London Founders Breakfast on Tuesday 12 August 2026 has 12 confirmed bookings. A couple of minutes now keeps reviews honest and helps guests follow up.',
    events_checklist_html: '',
    cta_buttons_html:
      '<a href="' +
      organiserDashboardUrl(site, { panel: 'events-attendees' }) +
      '" style="display:inline-block;text-align:center;padding:14px 32px;background:#1c2040;border-radius:999px;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none;margin:0 6px 10px;">Mark no-shows &rarr;</a>' +
      '<a href="' +
      organiserDashboardUrl(site, { panel: 'communicate' }) +
      '" style="display:inline-block;text-align:center;padding:14px 32px;background:#4aa8f0;border-radius:999px;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none;margin:0 6px 10px;">Send round-up</a>',
    payment_summary_row: '',
    event_meta_rows: '',
    meeting_link_row: '',
    refund_policy_row: '',
    sponsor_row: '',
    denial_closing: '',
    denial_reason_block: '',
    meeting_link_section: '',
    recommendations_html: '',
    mini_sponsors_row: '',
  };
}

function mergeEmailPreviewVariables(slug, extraVars, siteUrl) {
  const site = emailSiteBase(siteUrl);
  const vars = { ...basePreviewVars(siteUrl), ...(extraVars || {}) };

  if (slug === 'application_denied') {
    Object.assign(
      vars,
      buildDenialEmailVars({
        application_denial_reason:
          'This session is focused on early-stage founders. We hope to see you at a future event.',
      })
    );
  }

  if (slug === 'meeting_link_added') {
    vars.meeting_link_section = buildMeetingLinkEmailSection(vars.meeting_link);
    vars.meeting_type = 'Online';
  }

  if (slug === 'post_event_review_request' || slug === 'post_event_review_reminder') {
    Object.assign(
      vars,
      buildPostEventReviewEmailVars(
        {
          id: '00000000-0000-4000-8000-000000000001',
          title: vars.event_name || 'Founders Breakfast',
          starts_at: '2026-06-10T08:00:00.000Z',
        },
        { name: vars.user_name || 'Alex' },
        { name: vars.organiser_name || 'City Connectors' },
        site
      )
    );
  }

  if (slug === 'online_join_reminder') {
    vars.meeting_link_section = buildMeetingLinkEmailSection(vars.meeting_link);
    vars.meeting_type = 'Online';
    vars.event_time = vars.event_time || '2:00 PM';
  }

  if (slug === 'attendee_reengagement') {
    vars.recommendations_html =
      sampleRecommendationCard(
        'London Founders Breakfast',
        'City Connectors · Tuesday 12 August 2026 · 8:00 AM · The Shard, London',
        vars.event_url
      ) +
      sampleRecommendationCard(
        'Tech Leaders Lunch',
        'Northbridge Network · Thursday 14 August 2026 · 12:30 PM · Manchester',
        vars.browse_events_url
      );
  }

  if (slug === 'attendee_signup_events_nudge') {
    vars.near_location_phrase = 'near London';
    vars.nearby_events_html =
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;font-weight:700;color:#9a7aa8;text-transform:uppercase;letter-spacing:1px;margin:0 0 12px;">Events near London</p>' +
      sampleRecommendationCard(
        'The MarTech Summit London 2026',
        'The MarTech Summit · Tuesday 10 November 2026 · 9:00 AM · London',
        site + '/events/the-martech-summit-london-2026',
        {
          logoUrl: site + '/assets/logo-networker-uk-on-dark.png',
          logoAlt: 'The MarTech Summit',
        }
      ) +
      sampleRecommendationCard(
        'The Business Show London',
        'The Business Show – London · Wednesday 11 November 2026 · 10:00 AM · ExCeL London',
        site + '/events/the-business-show-london',
        {
          logoUrl: site + '/assets/logo-networker-uk-on-dark.png',
          logoAlt: 'The Business Show',
        }
      ) +
      sampleRecommendationCard(
        'London Founders Breakfast',
        'City Connectors · Tuesday 12 August 2026 · 8:00 AM · The Shard, London',
        vars.event_url,
        {
          logoUrl: 'https://placehold.co/96x96/png?text=CC',
          logoAlt: 'City Connectors',
        }
      );
    vars.popular_events_html =
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;font-weight:700;color:#9a7aa8;text-transform:uppercase;letter-spacing:1px;margin:0 0 12px;">Popular right now</p>' +
      sampleRecommendationCard(
        'Tech Leaders Roundtable',
        'Northbridge Network · Thursday 14 August 2026 · 6:00 PM · Manchester',
        vars.browse_events_url,
        {
          logoUrl: 'https://placehold.co/96x96/png?text=NN',
          logoAlt: 'Northbridge Network',
        }
      );
    vars.add_location_url = String(vars.site_url || '').replace(/\/$/, '') + '/account/settings/';
    vars.location_tip_html =
      '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 8px;background:#f7f4fb;border:1px solid rgba(69,45,92,0.12);border-radius:10px;">' +
      '<tr><td style="padding:16px 18px;text-align:left;">' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:15px;font-weight:700;color:#452d5c;margin:0 0 6px;">Add your city or postcode</p>' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:14px;line-height:1.55;color:#635c5e;margin:0 0 12px;">Tell us where you are so we can pick events near you next time — takes about 10 seconds.</p>' +
      '<a href="' +
      vars.add_location_url +
      '" style="display:inline-block;padding:10px 18px;background:#5b2f99;border-radius:8px;color:#ffffff;font-family:\'DM Sans\',system-ui,sans-serif;font-size:14px;font-weight:700;text-decoration:none;">Add location in Account settings &rarr;</a>' +
      '</td></tr></table>';
  }

  if (slug === 'attendee_lbs_finish_tina_profile') {
    vars.signup_count = '128';
    vars.signup_count_sentence =
      'So far, 128 people have signed up from The Business Show London.';
    vars.tina_profile_url = String(vars.site_url || '').replace(/\/$/, '') + '/account/#meet';
    vars.browse_events_url =
      vars.browse_events_url || String(vars.site_url || '').replace(/\/$/, '') + '/events/';
    vars.account_settings_url =
      String(vars.site_url || '').replace(/\/$/, '') + '/account/settings/';
  }

  if (slug === 'attendee_signup_events_nudge_followup') {
    vars.near_location_phrase = 'near London';
    vars.nearby_events_html =
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;font-weight:700;color:#9a7aa8;text-transform:uppercase;letter-spacing:1px;margin:0 0 12px;">Events near London</p>' +
      sampleRecommendationCard(
        'London Founders Breakfast',
        'City Connectors · Tuesday 12 August 2026 · 8:00 AM · The Shard, London',
        vars.event_url
      );
    vars.popular_events_html =
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;font-weight:700;color:#9a7aa8;text-transform:uppercase;letter-spacing:1px;margin:0 0 12px;">Popular right now</p>' +
      sampleRecommendationCard(
        'Tech Leaders Roundtable',
        'Northbridge Network · Thursday 14 August 2026 · 6:00 PM · Manchester',
        vars.browse_events_url
      );
    vars.add_location_url = String(vars.site_url || '').replace(/\/$/, '') + '/account/settings/';
    vars.location_tip_html = '';
  }

  if (slug === 'account_welcome') {
    const { enrichAccountWelcomeVars } = require('./booking-email-sections');
    Object.assign(vars, enrichAccountWelcomeVars(vars, ''));
  }

  if (slug === 'attendee_hubert_event_concierge') {
    const { buildMeetTeamSectionHtml, hubertConciergeWeekLabel } = require('./hubert-event-concierge');
    vars.week_label = hubertConciergeWeekLabel(new Date());
    vars.month_label = vars.week_label;
    vars.near_location_phrase = 'near York';
    vars.account_settings_url = site + '/account/settings';
    vars.location_footer_html =
      'Picks based on <strong style="color:#635c5e;">York</strong>. Change your location in <a href="' +
      vars.account_settings_url +
      '" style="color:#5b2f99;font-weight:600;text-decoration:none;">account settings</a> anytime. You receive this digest because marketing emails are turned on.';
    vars.nearby_events_html =
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;font-weight:700;color:#9a7aa8;text-transform:uppercase;letter-spacing:1px;margin:0 0 12px;">Events within 25 miles of York</p>' +
      sampleRecommendationCard(
        'The MarTech Summit London 2026',
        'The MarTech Summit · Tuesday 10 November 2026 · 9:00 AM · London',
        site + '/events/the-martech-summit-london-2026',
        {
          logoUrl: site + '/assets/logo-networker-uk-on-dark.png',
          logoAlt: 'The MarTech Summit',
        }
      ) +
      sampleRecommendationCard(
        'York Business Breakfast',
        'York Connectors · Tuesday 19 August 2026 · 8:00 AM · York city centre',
        vars.event_url,
        {
          logoUrl: 'https://placehold.co/96x96/png?text=YC',
          logoAlt: 'York Connectors',
        }
      );
    vars.popular_events_html =
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;font-weight:700;color:#9a7aa8;text-transform:uppercase;letter-spacing:1px;margin:0 0 12px;">Popular right now</p>' +
      sampleRecommendationCard(
        'The Business Show London',
        'The Business Show – London · Wednesday 11 November 2026 · 10:00 AM · ExCeL London',
        site + '/events/the-business-show-london',
        {
          logoUrl: site + '/assets/logo-networker-uk-on-dark.png',
          logoAlt: 'The Business Show',
        }
      ) +
      sampleRecommendationCard(
        'Tech Leaders Roundtable',
        'Northbridge Network · Thursday 14 August 2026 · 6:00 PM · Manchester',
        vars.browse_events_url,
        {
          logoUrl: 'https://placehold.co/96x96/png?text=NN',
          logoAlt: 'Northbridge Network',
        }
      );
    vars.meet_rosie_html = buildMeetTeamSectionHtml(site);
  }

  if (slug === 'hubert_hub_invite') {
    const onDark = logoEmailOnDarkUrl(site);
    vars.invitee_name = 'Alex Morgan';
    vars.invitee_first_name = 'Alex';
    vars.inviter_name = 'Priya Shah';
    vars.inviter_first_name = 'Priya';
    vars.invite_note =
      'Priya thought you’d love connecting with our UK business network.';
    vars.invite_note_section =
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:15px;line-height:1.65;color:#452d5c;margin:0 0 14px;padding:14px 16px;background:#f3eef5;border-radius:12px;text-align:left;">' +
      '<strong style="display:block;font-size:12px;letter-spacing:0.06em;text-transform:uppercase;margin:0 0 6px;color:#7a3d8a;">A note from them</strong>' +
      vars.invite_note +
      '</p>';
    vars.register_url =
      site +
      '/register?email=' +
      encodeURIComponent('alex@example.com') +
      '&intent=attendee&utm_source=hubert&utm_medium=email&utm_campaign=hub_invite';
    vars.account_url = site + '/account/';
    vars.hubert_icon_url = hubertIconUrl(site);
    vars.logo_url = onDark;
    vars.logo_footer_url = onDark;
    vars.logo_footer_light_url = onDark;
  }

  if (slug === 'hubert_matchmaker_launching') {
    const navyLockup = logoEmailHubertLaunchUrl(site);
    const launchUtm =
      'utm_source=hubert&utm_medium=email&utm_campaign=matchmaker_launching';
    vars.user_name = vars.user_name || 'Alex';
    vars.hubert_icon_url = hubertIconCircleUrl(site);
    // Query before hash so #as-hubert-matchmaker still matches settings deep-link.
    // Always set (basePreviewVars already has a non-UTM hubert_profile_url).
    vars.hubert_profile_url =
      hubAccountSettingsUrl(site) + '?' + launchUtm + '#as-hubert-matchmaker';
    vars.meet_people_url = site + '/account/?' + launchUtm + '#meet';
    // Attached brand lockup top + bottom.
    vars.logo_url = navyLockup;
    vars.logo_footer_url = navyLockup;
    vars.logo_footer_light_url = navyLockup;
  }

  if (slug === 'hubert_organiser_pre_event') {
    vars.organiser_name = vars.organiser_name || 'Northbridge Networkers';
    vars.attendee_first_name = vars.attendee_first_name || 'Alex';
    vars.event_name = vars.event_name || 'Manchester Founders Breakfast';
    vars.event_when_phrase = vars.event_when_phrase || ' this Thursday';
    vars.meet_people_url = vars.meet_people_url || site + '/account/#meet';
  }

  if (slug === 'saved_organiser_new_listing') {
    vars.event_time = ' · ' + (vars.event_time || '8:00 AM');
    Object.assign(
      vars,
      buildListingAlertSeriesCopy({
        dateCount: 1,
        variant: 'saved_organiser',
        organiserName: vars.organiser_name,
        userName: vars.user_name,
        eventName: vars.event_name,
      })
    );
    const {
      buildOrganiserAvatarMarkup,
      organiserLogoUrlForEmail,
    } = require('./organiser-member-roster');
    const { buildEventsDetailHtml } = require('./listing-alert-series');
    const rosterSite = siteBase(siteUrl);
    const previewOrganiser = {
      id: '00000000-0000-4000-8000-000000000020',
      name: vars.organiser_name,
      slug: 'city-connectors',
      photo_url: 'https://placehold.co/144x144/png?text=CC',
    };
    vars.organiser_logo_url = organiserLogoUrlForEmail(previewOrganiser, rosterSite);
    vars.organiser_avatar_html = buildOrganiserAvatarMarkup(previewOrganiser, rosterSite);
    vars.events_detail_html = buildEventsDetailHtml(
      [
        {
          id: '1',
          title: vars.event_name || 'EC Testing',
          starts_at: '2026-09-07T08:00:00Z',
          location_label: 'Online',
          slug: 'ec-testing',
        },
      ],
      rosterSite
    );
    vars.cta_url = vars.event_url;
    vars.listing_cta_label = vars.listing_cta_label || 'View event';
  }

  if (slug === 'member_roster_new_event') {
    vars.event_time = ' · ' + (vars.event_time || '8:00 AM');
    vars.cta_url = vars.event_url;
    vars.cta_label = 'View event';
    Object.assign(
      vars,
      buildListingAlertSeriesCopy({
        dateCount: 1,
        variant: 'member_roster',
        organiserName: vars.organiser_name,
        userName: vars.user_name,
        eventName: vars.event_name,
        attendanceMode: vars.attendance_mode || 'tickets',
      })
    );
    const {
      buildOrganiserAvatarMarkup,
      organiserLogoUrlForEmail,
    } = require('./organiser-member-roster');
    const { buildEventsDetailHtml } = require('./listing-alert-series');
    const rosterSite = siteBase(siteUrl);
    const previewOrganiser = {
      id: '00000000-0000-4000-8000-000000000020',
      name: vars.organiser_name,
      slug: 'city-connectors',
      photo_url: 'https://placehold.co/144x144/png?text=CC',
    };
    vars.organiser_logo_url = organiserLogoUrlForEmail(previewOrganiser, rosterSite);
    vars.organiser_avatar_html = buildOrganiserAvatarMarkup(previewOrganiser, rosterSite);
    vars.events_detail_html = buildEventsDetailHtml(
      [
        {
          id: '1',
          title: vars.event_name || 'EC Testing',
          starts_at: '2026-09-07T08:00:00Z',
          location_label: 'Online',
          slug: 'ec-testing',
        },
      ],
      rosterSite
    );
  }

  if (slug === 'guest_visit_followup') {
    vars.next_event_name = 'London Founders Breakfast';
    vars.next_event_date = 'Tuesday 19 August 2026';
    vars.next_event_time = '8:00 AM';
    vars.next_event_location = 'The Shard, London SE1';
    vars.next_event_url = vars.event_url;
    vars.followup_next_step =
      'If you liked the group, book their next meeting first. Membership (monthly or annual through The Networker UK) can wait until you are ready to join properly.';
    vars.next_event_section =
      '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#1c2040;border-radius:16px;">' +
      '<tr><td style="padding:24px;text-align:center;">' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:13px;font-weight:700;color:#9a7aa8;text-transform:uppercase;letter-spacing:1px;margin:0 0 10px;">Next meeting</p>' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:17px;font-weight:600;color:#ffffff;margin:0 0 8px;line-height:1.35;">' +
      vars.next_event_name +
      '</p>' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:15px;color:rgba(255,255,255,0.75);margin:0;">' +
      vars.next_event_date +
      ' · ' +
      vars.next_event_time +
      ' · ' +
      vars.next_event_location +
      '</p></td></tr></table>';
    vars.cta_url = vars.next_event_url;
    vars.cta_label = 'Book the next event';
    vars.membership_cta_section =
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:14px;line-height:1.6;color:#635c5e;margin:16px 0 0;text-align:center;">' +
      'When you are ready to join ' +
      (vars.organiser_name || 'this group') +
      ' as a member, you can also ' +
      '<a href="' +
      (vars.organiser_url || vars.site_url + '/organisers/') +
      '#org-membership-join" style="color:#1c2040;font-weight:700;text-decoration:underline;">view membership options</a>' +
      ' on their organiser page.</p>';
  }

  if (slug === 'alumni_fast_pass_invite') {
    vars.source_event_name = 'Annual Conference 2025';
    vars.alumni_price = '£49.00';
    vars.invite_url = vars.event_url + '&alumni_token=preview-token';
  }

  if (slug === 'ce_member_invite') {
    vars.ticket_price = '£25.00';
    vars.invite_url = vars.event_url + '&ce_member_token=preview-token';
    vars.cta_label = 'Book as a member';
  }

  if (slug === 'event_connections_list') {
    vars.event_date = 'Tuesday 14 July 2026';
    vars.event_date_clause = ' on Tuesday 14 July 2026';
    vars.attendee_count = '3';
    vars.from_name = 'Sarah from City Connectors';
    vars.list_kicker = 'Attendee round-up';
    vars.list_headline = 'Who attended Summer Networking Mixer';
    vars.list_lede =
      'Hi Alex, here are the confirmed attendees from <strong style="color:#1c2040;">Summer Networking Mixer</strong> on Tuesday 14 July 2026 — reach out while the conversations are fresh.';
    vars.list_count_label = '3 attendees';
    vars.shared_by_clause = ' by Sarah from City Connectors';
    vars.footer_reason = 'You received this because you attended';
    vars.organiser_note_html =
      '<tr><td class="mobile-pad" style="padding:8px 40px 16px;">' +
      '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f5f0e8;border-radius:14px;">' +
      '<tr><td style="padding:18px 20px;">' +
      '<img src="https://placehold.co/112x112/png?text=CC" alt="City Connectors" width="56" height="56" style="display:block;width:56px;height:56px;object-fit:cover;border:0;border-radius:50%;margin:0 0 12px;" />' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:13px;font-weight:700;color:#0d6e7a;text-transform:uppercase;letter-spacing:0.4px;margin:0 0 8px;">From Sarah from City Connectors</p>' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;line-height:1.7;color:#635c5e;margin:0;">Lovely to see you all — here are the people who came along so you can keep the conversations going.</p>' +
      '</td></tr></table></td></tr>';
    vars.connections_list_html =
      '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">' +
      '<tr><td style="padding:14px 0;border-bottom:1px solid #ece7df;">' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;font-weight:600;color:#1c2040;margin:0 0 2px;">Alex Morgan</p>' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:14px;line-height:1.5;color:#635c5e;margin:0 0 4px;">Founder · Acme Coaching</p>' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:14px;margin:0;"><a href="mailto:alex@example.com" style="color:#0d6e7a;text-decoration:underline;">alex@example.com</a></p>' +
      '</td></tr>' +
      '<tr><td style="padding:14px 0;border-bottom:1px solid #ece7df;">' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;font-weight:600;color:#1c2040;margin:0 0 2px;">Sam Patel</p>' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:14px;line-height:1.5;color:#635c5e;margin:0 0 4px;">Marketing Director · Bright Labs</p>' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:14px;margin:0;"><a href="mailto:sam@example.com" style="color:#0d6e7a;text-decoration:underline;">sam@example.com</a></p>' +
      '</td></tr>' +
      '<tr><td style="padding:14px 0;border-bottom:1px solid #ece7df;">' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;font-weight:600;color:#1c2040;margin:0 0 2px;">Jordan Lee</p>' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:14px;margin:0;"><a href="mailto:jordan@example.com" style="color:#0d6e7a;text-decoration:underline;">jordan@example.com</a></p>' +
      '</td></tr></table>';
  }

  if (slug === 'organiser_ticket_sales_nudge') {
    vars.tickets_url = site + '/organiser/event-tickets?eventId=preview-event#ticket-interest';
    vars.interest_count = vars.interest_count || '3';
    vars.interest_count_label = vars.interest_count_label || 'people waiting for tickets';
    vars.interest_headline =
      vars.interest_headline || '3 people want tickets for ' + (vars.event_name || 'City Connectors Breakfast');
    vars.interest_summary =
      vars.interest_summary ||
      '3 people have asked about tickets for your event (including this latest request) and are waiting for sales to open.';
    vars.interest_subject =
      vars.interest_subject || '3 people want tickets for ' + (vars.event_name || 'City Connectors Breakfast');
    vars.interest_next_step =
      vars.interest_next_step ||
      'Ticket sales are not enabled yet — turn them on so we can email waiting people a booking link. You can also reply to the person below.';
    vars.interest_cta_label = vars.interest_cta_label || 'Enable ticket sales →';
    vars.requester_contact_html =
      vars.requester_contact_html ||
      '<tr><td class="mobile-pad" style="padding:0 40px 16px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f8f4ec;border-radius:14px;border:1px solid #e8d9a8;"><tr><td style="padding:18px 20px;"><p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:14px;font-weight:700;color:#1c2040;margin:0 0 8px;text-transform:uppercase;letter-spacing:0.04em;">Reply to this person</p><p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;line-height:1.6;color:#635c5e;margin:0;"><strong style="color:#1c2040;">Alex Taylor</strong><br><a href="mailto:alex@example.com" style="color:#4aa8f0;text-decoration:none;">alex@example.com</a></p></td></tr></table></td></tr>';
  }

  if (slug === 'ticket_interest_received') {
    vars.attendee_name = vars.attendee_name || 'Alex';
    vars.event_when = vars.event_when || 'Tue 12 May 2026 · 08:00';
    vars.organiser_name = vars.organiser_name || 'City Connectors';
    vars.events_url = vars.events_url || browseEventsUrl(site);
    vars.interest_subject =
      vars.interest_subject ||
      'Your ticket request for ' + (vars.event_name || 'City Connectors Breakfast') + ' was sent to the organiser';
    vars.interest_kicker = vars.interest_kicker || 'Ticket request';
    vars.interest_title = vars.interest_title || 'Request sent to the organiser';
    vars.interest_body_html =
      vars.interest_body_html ||
      'Hi Alex, we\'ve told <strong style="color:#452d5c;">City Connectors</strong> that you want tickets for <strong style="color:#452d5c;">City Connectors Breakfast</strong> (Tue 12 May 2026 · 08:00), and shared your contact details so they can reply.';
    vars.interest_next =
      vars.interest_next ||
      'The organiser can reply to you directly, or turn on Hub ticket sales from their dashboard. As soon as they do, we can send you a booking link — this is not a booking yet.';
  }

  if (slug === 'opportunity_listing_rejected') {
    vars.rejection_note =
      'Please add more detail about the opportunity type and expected commitment before resubmitting.';
  }

  if (slug === 'opportunity_listing_pending_review') {
    vars.opportunity_edit_url = site + '/organiser/opportunity-edit?id=preview-opportunity';
  }

  if (slug === 'opportunity_listing_approved_pay') {
    vars.pay_url = site + '/organiser/opportunity-edit?id=preview-opportunity&checkout=start';
    vars.checkout_url = vars.pay_url;
    vars.opportunity_edit_url = site + '/organiser/opportunity-edit?id=preview-opportunity';
  }

  if (slug === 'opportunity_listing_approved_pay_reminder') {
    vars.pay_url = site + '/organiser/opportunity-edit?id=preview-opportunity&checkout=start';
    vars.checkout_url = vars.pay_url;
    vars.opportunity_edit_url = site + '/organiser/opportunity-edit?id=preview-opportunity';
  }

  if (slug && String(slug).startsWith('opportunity_')) {
    if (!String(vars.opportunity_details_rows || '').trim()) {
      vars.opportunity_details_rows =
        '<tr><td style="padding:0 0 10px;font-family:\'DM Sans\',system-ui,sans-serif;font-size:15px;line-height:1.5;">' +
        '<span style="color:rgba(255,255,255,0.55);">Company</span><br>' +
        '<span style="color:#ffffff;font-weight:600;">Northbridge Partners</span></td></tr>' +
        '<tr><td style="padding:0 0 10px;font-family:\'DM Sans\',system-ui,sans-serif;font-size:15px;line-height:1.5;">' +
        '<span style="color:rgba(255,255,255,0.55);">Category</span><br>' +
        '<span style="color:#ffffff;font-weight:600;">Franchise</span></td></tr>' +
        '<tr><td style="padding:0 0 10px;font-family:\'DM Sans\',system-ui,sans-serif;font-size:15px;line-height:1.5;">' +
        '<span style="color:rgba(255,255,255,0.55);">Location</span><br>' +
        '<span style="color:#ffffff;font-weight:600;">Manchester</span></td></tr>' +
        '<tr><td style="padding:0 0 10px;font-family:\'DM Sans\',system-ui,sans-serif;font-size:15px;line-height:1.5;">' +
        '<span style="color:rgba(255,255,255,0.55);">Premium until</span><br>' +
        '<span style="color:#ffffff;font-weight:600;">Tuesday 12 August 2026</span></td></tr>';
    }
    if (!String(vars.premium_note || '').trim()) {
      vars.premium_note = 'Premium spotlight is active until Tuesday 12 August 2026.';
    }
  }

  if (slug === 'password_reset') {
    vars.reset_url = site + '/reset-password?token=sample';
  }

  if (slug === 'event_intake_received') {
    vars.contact_name = vars.contact_name || vars.user_name || 'Ashley';
    vars.event_title = vars.event_title || 'First Friday Lewes';
    vars.group_name = vars.group_name || 'First Friday Lewes';
    vars.event_dates = vars.event_dates || 'Friday 5 September 2026';
    vars.location_line = vars.location_line || 'Lewes, East Sussex';
    vars.events_url = vars.events_url || site + '/events/';
  }

  if (slug === 'contact_team_confirm') {
    vars.contact_name = vars.contact_name || vars.user_name || 'Md Shapon';
    vars.contact_url = vars.contact_url || site + '/contact';
  }

  if (slug === 'event_attend_enquiry_received') {
    vars.organiser_name = vars.organiser_name || '4N Online';
    vars.event_name = vars.event_name || '4N Ipswich Brunch';
    vars.event_when = vars.event_when || 'Thu 27 Nov 2025, 10:00';
    vars.event_url = vars.event_url || site + '/events/4n-ipswich-brunch';
    vars.attendee_name = vars.attendee_name || 'Jordan Lee';
    vars.attendee_first_name = vars.attendee_first_name || 'Jordan';
    vars.attendee_email = vars.attendee_email || 'jordan@example.com';
    vars.enquiry_message_html =
      vars.enquiry_message_html ||
      'Hi — I found this event on The Networker UK and would like to attend. Please let me know how to book.';
    vars.reply_mailto_url =
      vars.reply_mailto_url ||
      'mailto:jordan@example.com?subject=' + encodeURIComponent('Re: Attending 4N Ipswich Brunch');
    vars.claim_url =
      vars.claim_url ||
      site + '/register?intent=organiser-claim&next=' + encodeURIComponent('/organiser/?onboard=claim');
    vars.claim_cta_label = vars.claim_cta_label || 'Claim your free profile';
    vars.claim_prompt_html =
      vars.claim_prompt_html ||
      'We added your event to The Networker UK to give it more visibility. <strong style="color:#452d5c;">Claim your free profile</strong> to edit the listing, collect reviews, and reply to guests.';
  }

  if (slug === 'event_attend_enquiry_sent') {
    vars.attendee_name = vars.attendee_name || 'Jordan';
    vars.event_name = vars.event_name || '4N Ipswich Brunch';
    vars.event_when = vars.event_when || 'Thu 27 Nov 2025, 10:00';
    vars.event_url = vars.event_url || site + '/events/4n-ipswich-brunch';
    vars.events_url = vars.events_url || site + '/events/';
    vars.organiser_name = vars.organiser_name || '4N Online';
  }

  if (slug === 'event_intake_listed') {
    vars.contact_name = vars.contact_name || vars.user_name || 'Ashley';
    vars.event_title = vars.event_title || 'First Friday Lewes';
    vars.group_name = vars.group_name || 'First Friday Lewes';
    vars.event_dates = vars.event_dates || 'Friday 5 September 2026';
    vars.location_line = vars.location_line || 'Lewes, East Sussex';
    vars.event_url = vars.event_url || site + '/events/first-friday-lewes';
    vars.dashboard_url =
      vars.dashboard_url || organiserDashboardUrl(site, { eventId: '00000000-0000-4000-8000-000000000099' });
  }

  if (slug === 'organiser_email_verify' || slug === 'organiser_email_verify_reminder') {
    vars.verify_code = '482917';
    vars.verify_url =
      site + '/organiser/verify-email?code=482917&email=organiser%40example.com';
  }

  if (slug === 'member_roster_invite' || slug === 'member_roster_existing' || slug === 'member_roster_pay_invite') {
    const {
      buildOrganiserInviteIntroSection,
      buildRosterUpcomingEventSection,
      organiserLogoUrlForEmail,
    } = require('./organiser-member-roster');
    const rosterSite = siteBase(siteUrl);
    const previewOrganiser = {
      id: '00000000-0000-4000-8000-000000000020',
      name: vars.organiser_name,
      slug: 'city-connectors',
      photo_url: 'https://placehold.co/144x144/png?text=CC',
    };
    vars.organiser_logo_url = organiserLogoUrlForEmail(previewOrganiser, rosterSite);
    vars.organiser_invite_intro_section = buildOrganiserInviteIntroSection(previewOrganiser, rosterSite, {
      userName: vars.user_name,
      variant:
        slug === 'member_roster_pay_invite'
          ? 'pay'
          : slug === 'member_roster_existing'
            ? 'existing'
            : 'invite',
    });
    if (slug === 'member_roster_pay_invite') {
      vars.price_summary =
        vars.price_summary || 'Membership is £25 / month or £250 / year — paid to the group.';
      vars.fee_note =
        vars.fee_note ||
        'A booking fee (4.5% + 20p) is added at checkout. The group receives 100% of the membership price.';
      vars.cta_label = vars.cta_label || 'Pay for membership';
      vars.cta_url =
        rosterSite +
        '/login?email=' +
        encodeURIComponent(vars.user_email) +
        '&next=' +
        encodeURIComponent('/organisers/city-connectors#org-membership-join');
    } else {
      vars.upcoming_event_section = buildRosterUpcomingEventSection({
        title: vars.event_name,
        starts_at: '2026-08-12T08:00:00.000Z',
        location_label: vars.event_location,
      });
      if (slug === 'member_roster_invite') {
        vars.register_url =
          rosterSite +
          '/register?email=' +
          encodeURIComponent(vars.user_email) +
          '&next=' +
          encodeURIComponent(vars.event_url);
      } else {
        vars.cta_url =
          rosterSite +
          '/login?email=' +
          encodeURIComponent(vars.user_email) +
          '&next=' +
          encodeURIComponent(vars.event_url);
        vars.cta_label = 'Book member tickets';
        vars.hub_groups_url = vars.hub_account_url + '#memberships';
      }
    }
  }

  if (
    slug === 'city_partner_opening_soon' ||
    slug === 'city_partner_slot_open' ||
    slug === 'city_partner_payment_welcome'
  ) {
    vars.contact_name = vars.contact_name || 'Alex';
    vars.city_name = vars.city_name || 'York';
    vars.city_names = vars.city_names || 'York';
    vars.available_from = vars.available_from || '9am on 1 September 2026';
    vars.available_from_note = vars.available_from_note || ' — checkout is open now';
    vars.advertising_url = vars.advertising_url || site + '/advertising#city-partner-package';
    vars.creative_email = vars.creative_email || supportEmail();
    vars.amount_paid = vars.amount_paid || '£149';
    vars.amount_line =
      vars.amount_line ||
      'Amount paid: <strong style="color:#1c2040;">' + vars.amount_paid + '</strong>.';
    vars.monthly_note =
      vars.monthly_note ||
      'Your subscription renews monthly until cancelled. We publish your logo once creative is approved. This email is your payment confirmation — keep it for your records.';
  }

  if (slug === 'county_partner_payment_welcome') {
    vars.contact_name = vars.contact_name || 'Alex';
    vars.county_names = vars.county_names || 'Cheshire';
    vars.advertising_url = vars.advertising_url || site + '/advertising#county-partner-package';
    vars.creative_email = vars.creative_email || supportEmail();
    vars.amount_paid = vars.amount_paid || '£299';
    vars.amount_line =
      vars.amount_line ||
      'Amount paid: <strong style="color:#1c2040;">' + vars.amount_paid + '</strong>.';
    vars.monthly_note =
      vars.monthly_note ||
      'Your subscription renews monthly until cancelled. We publish your logo once creative is approved. This email is your payment confirmation — keep it for your records.';
  }

  if (slug === 'niche_partner_payment_welcome') {
    vars.contact_name = vars.contact_name || 'Alex';
    vars.niche_names = vars.niche_names || 'Construction';
    vars.advertising_url = vars.advertising_url || site + '/advertising#niche-partner-package';
    vars.creative_email = vars.creative_email || supportEmail();
    vars.amount_paid = vars.amount_paid || '£34.80';
    vars.amount_line =
      vars.amount_line ||
      'Amount paid: <strong style="color:#1c2040;">' + vars.amount_paid + '</strong>.';
    vars.monthly_note =
      vars.monthly_note ||
      'Your subscription renews monthly until cancelled. We publish your logo once creative is approved. This email is your payment confirmation, so keep it for your records.';
  }

  if (slug === 'opportunity_listing_payment_receipt') {
    const {
      buildOpportunityListingVatReceipt,
      buildVatBreakdownHtml,
    } = require('./opportunity-listing-vat-receipt');
    const previewReceipt = buildOpportunityListingVatReceipt(null, {
      amountPaidPence: 3000,
      invoiceNumber: 'INV-PREVIEW-001',
    });
    previewReceipt.invoiceUrl = site + '/organiser/#business-overview';
    vars.owner_name = vars.owner_name || 'Alex';
    vars.opportunity_title = vars.opportunity_title || 'Regional franchise opportunity';
    vars.amount_paid = vars.amount_paid || previewReceipt.amountPaid || '£30';
    vars.amount_ex_vat = vars.amount_ex_vat || previewReceipt.amountExVat;
    vars.amount_vat = vars.amount_vat || previewReceipt.amountVat;
    vars.vat_number = vars.vat_number || previewReceipt.vatNumber;
    vars.invoice_number = vars.invoice_number || previewReceipt.invoiceNumber;
    vars.invoice_url = vars.invoice_url || previewReceipt.invoiceUrl;
    vars.vat_breakdown_html =
      vars.vat_breakdown_html ||
      buildVatBreakdownHtml({ ...previewReceipt, amountPaid: vars.amount_paid });
    vars.receipt_eyebrow = vars.receipt_eyebrow || 'VAT receipt';
    vars.receipt_intro =
      vars.receipt_intro ||
      'Thanks — your opportunity listing payment went through. Here is your VAT receipt.';
    vars.period_note =
      vars.period_note ||
      'A VAT receipt is emailed each month while you stay subscribed. Manage or cancel anytime from your organiser listing → Manage or cancel subscription.';
    vars.cta_url = vars.cta_url || previewReceipt.invoiceUrl;
    vars.cta_label = vars.cta_label || 'Download VAT invoice (PDF)';
    vars.billing_cta_html =
      vars.billing_cta_html ||
      '<p style="margin:12px 0 0;text-align:center;"><a href="' +
        site +
        '/organiser/#business-overview" style="display:inline-block;text-align:center;padding:12px 28px;background:transparent;border:2px solid #1c2040;border-radius:999px;color:#1c2040;font-size:15px;font-weight:700;text-decoration:none;">Open listing billing &rarr;</a></p>';
  }

  if (slug === 'event_details_updated') {
    vars.changes_section =
      vars.changes_section ||
      '<p style="margin:0 0 16px;">' +
        '<span style="display:block;color:rgba(255,255,255,0.75);font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:1px;margin:0 0 6px;">What changed</span>' +
        '<span style="color:#ffffff;font-size:16px;line-height:1.6;">Doors open 15 minutes earlier — please arrive from 7:45 AM.</span></p>';
  }

  if (slug === 'event_saved_search_match') {
    vars.search_label = vars.search_label || 'Networking in London';
    vars.match_count = vars.match_count || '3';
  }

  if (slug === 'opportunity_saved_search_match') {
    vars.search_label = vars.search_label || 'Marketing partnerships';
    vars.match_count = vars.match_count || '2';
    vars.browse_opportunities_url = vars.browse_opportunities_url || vars.opportunities_url || site + '/opportunities/';
  }

  if (slug === 'organiser_listing_updated_by_hub') {
    vars.listing_label = vars.listing_label || vars.event_name || 'London Founders Breakfast';
    vars.listing_kind = vars.listing_kind || 'your event listing';
    vars.change_reason = vars.change_reason || 'Listing wording';
    vars.listing_url = vars.listing_url || vars.event_url;
    vars.cta_label = vars.cta_label || 'View your listing';
    vars.dashboard_url = vars.dashboard_url || organiserDashboardUrl(site);
    vars.admin_message_row =
      vars.admin_message_row ||
      '<tr><td class="mobile-pad" style="padding:0 40px 20px;">' +
      '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f5f0e8;border-radius:14px;border:1px solid #d9c4e0;">' +
      '<tr><td style="padding:20px 22px;">' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:15px;font-weight:700;color:#1c2040;margin:0 0 6px;">Note from The Networker UK team</p>' +
      '<p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:15px;line-height:1.65;color:#635c5e;margin:0;">We have updated the wording on your listing so guest visits are described as complimentary rather than free.</p>' +
      '</td></tr></table></td></tr>';
  }

  if (slug === 'listing_report_upheld_reporter') {
    vars.reporter_name = vars.reporter_name || vars.user_name || 'Alex Morgan';
    vars.listing_title = vars.listing_title || vars.event_name || 'London Founders Breakfast';
  }

  if (slug === 'member_roster_booking_reminder') {
    vars.cta_url = vars.cta_url || vars.event_url;
    vars.cta_label = vars.cta_label || 'Book member tickets';
  }

  if (slug === 'opportunity_enquiry_received') {
    vars.enquiry_message =
      vars.enquiry_message ||
      'Hi — I run a marketing agency and would like to discuss a referral partnership. Are you free for a short call this week?';
    vars.enquirer_email = vars.enquirer_email || 'sam@example.com';
    vars.reply_mailto_url =
      vars.reply_mailto_url ||
      'mailto:' +
        encodeURIComponent('sam@example.com') +
        '?subject=' +
        encodeURIComponent('Re: ' + (vars.opportunity_title || 'Your enquiry'));
  }

  if (slug === 'organiser_claim_invite') {
    vars.claim_url = vars.claim_url || site + '/organiser/claim?token=preview-claim-token';
    vars.organiser_name = vars.organiser_name || vars.group_name || 'your group';
    vars.group_name = vars.group_name || vars.organiser_name;
    vars.other_groups_note = vars.other_groups_note || '';
  }

  if (slug === 'organiser_ownership_transfer') {
    vars.claim_url = vars.claim_url || site + '/organiser/claim?token=preview-claim-token';
    vars.organiser_name = vars.organiser_name || 'OxfordSTEM.Network';
    vars.lead =
      vars.lead ||
      'You asked to claim and manage ' +
        vars.organiser_name +
        '. We have approved that request and updated the profile so this email address can take it over.';
  }

  if (slug === 'opportunity_claim_invite') {
    const franchiseEmailFooterLogoDataUri = require('./franchise-email-footer-logo-datauri');
    vars.claim_url =
      vars.claim_url ||
      opportunityPublicUrl({ slug: 'marketing-agency-partnership', id: opportunityId }, site) +
        '?email=alex@example.com&intent=opportunity-claim&auth=register';
    vars.opportunity_title = vars.opportunity_title || 'Marketing agency partnership';
    vars.owner_name = vars.owner_name || vars.opportunity_title;
    vars.logo_footer_light_url = franchiseEmailFooterLogoDataUri;
    vars.support_email = vars.support_email || 'hi@thenetworkeruk.com';
  }

  if (slug === 'affiliate_claim_invite') {
    vars.claim_url =
      vars.claim_url ||
      opportunityPublicUrl({ slug: 'asos-affiliate-programme', id: opportunityId }, site) +
        '?email=affiliates@example.com&intent=opportunity-claim&auth=register';
    vars.opportunity_title = vars.opportunity_title || 'ASOS Affiliate Programme';
    vars.owner_name = vars.owner_name || vars.opportunity_title;
  }

  if (slug === 'franchise_claim_invite' || slug === 'franchise_claim_invite_followup') {
    const franchiseEmailFooterLogoDataUri = require('./franchise-email-footer-logo-datauri');
    vars.claim_url =
      vars.claim_url ||
      opportunityPublicUrl({ slug: 'auditel-franchise', id: opportunityId }, site) +
        '?email=franchising@example.com&intent=opportunity-claim&auth=register';
    vars.opportunity_title = vars.opportunity_title || 'Anytime Fitness - Nationwide Franchise';
    vars.owner_name = vars.owner_name || vars.opportunity_title;
    vars.logo_footer_light_url = franchiseEmailFooterLogoDataUri;
    vars.support_email = vars.support_email || 'hi@thenetworkeruk.com';
  }

  if (slug === 'distributorship_claim_invite') {
    const franchiseEmailFooterLogoDataUri = require('./franchise-email-footer-logo-datauri');
    vars.claim_url =
      vars.claim_url ||
      opportunityPublicUrl({ slug: 'premium-coffee-distributorship', id: opportunityId }, site) +
        '?email=sales@example.com&intent=opportunity-claim&auth=register';
    vars.opportunity_title = vars.opportunity_title || 'Premium coffee capsule distributorship';
    vars.owner_name = vars.owner_name || vars.opportunity_title;
    vars.logo_footer_light_url = franchiseEmailFooterLogoDataUri;
    vars.support_email = vars.support_email || 'hi@thenetworkeruk.com';
  }

  if (slug === 'organiser_claim_confirmed') {
    const previewGroup = {
      id: '00000000-0000-4000-8000-000000000020',
      slug: 'city-connectors',
      name: vars.group_name || 'City Connectors',
      foundingOrganiser: true,
      foundingHomepage: true,
    };
    const sibling = {
      id: '00000000-0000-4000-8000-000000000021',
      slug: 'city-connectors-north',
      name: 'City Connectors North',
      foundingOrganiser: true,
    };
    const built = require('./organiser-claim-confirmed-emails').buildOrganiserClaimConfirmedVars({
      group: previewGroup,
      groups: [previewGroup, sibling],
      session: { name: vars.user_name || 'Alex', email: vars.user_email || 'alex@example.com' },
      siteUrl: site,
    });
    Object.assign(vars, built);
    vars.profile_edit_url =
      vars.profile_edit_url || organiserGroupEditUrl(previewGroup, site, { onboard: 'review' });
  }

  if (slug === 'organiser_featured_expiry_reminder') {
    vars.extend_url =
      vars.extend_url || site + '/organiser/event-promote?eventId=preview-event';
  }

  if (slug === 'organiser_hub_warning') {
    vars.warning_count = vars.warning_count || '1';
    vars.warning_limit = vars.warning_limit || '3';
    vars.warning_reason =
      vars.warning_reason || 'A listing was published with misleading venue details.';
    vars.warning_details_row = vars.warning_details_row || '';
    vars.suspension_notice_row = vars.suspension_notice_row || '';
  }

  if (slug === 'organiser_hub_suspended') {
    vars.warning_count = vars.warning_count || '3';
    vars.suspension_reason =
      vars.suspension_reason || 'Repeated breaches of Platform rules after prior warnings.';
    vars.suspension_details_row = vars.suspension_details_row || '';
  }

  if (
    slug === 'organiser_launch_invite' ||
    slug === 'organiser_call_followup' ||
    slug === 'organiser_rebrand_announcement'
  ) {
    Object.assign(vars, campaignSiteVars(site));
    if (slug === 'organiser_launch_invite' || slug === 'organiser_call_followup') {
      vars.claim_url = vars.claim_url || site + '/organiser/claim?token=preview-launch-token';
      vars.add_event_url = vars.add_event_url || site + '/add-your-event';
    }
    if (slug === 'organiser_launch_invite') {
      applyOrganiserLaunchInviteCopy(vars);
    }
    if (slug === 'organiser_call_followup') {
      vars.book_call_url =
        vars.book_call_url || 'https://www.thenetworkeruk.com/contact';
    }
  }

  if (
    slug === 'organiser_directory_invite' ||
    slug === 'organiser_directory_invite_nudge' ||
    slug === 'organiser_directory_invite_day7' ||
    slug === 'organiser_directory_invite_day21' ||
    slug === 'organiser_directory_invite_day35' ||
    slug === 'organiser_claimed_no_event' ||
    slug === 'organiser_unclaimed_followup'
  ) {
    const { directoryInviteVariables } = require('./organiser-directory-invite');
    Object.assign(
      vars,
      directoryInviteVariables({
        host: site,
        groupName: vars.group_name || 'City Connectors',
        organiser: { id: 'preview-org', slug: 'city-connectors', name: vars.group_name || 'City Connectors' },
        claimUrl:
          vars.claim_url ||
          site + '/organisers/city-connectors?email=hello@example.com&intent=organiser-claim',
      })
    );
    if (slug === 'organiser_directory_invite_day21' && !vars.hosts_line) {
      const { hostsLine } = require('./organiser-directory-nudge');
      vars.hosts_line = hostsLine(['Top Clubs', 'Harbour & City Hosts']);
    }
    if (slug === 'organiser_claimed_no_event') {
      vars.list_event_url = vars.list_event_url || site + '/organiser/event-format';
    }
  }

  if (slug === 'organiser_team_invite') {
    vars.inviter_name = vars.inviter_name || 'Jordan Lee';
    vars.account_name = vars.account_name || vars.organiser_name || 'City Connectors';
    vars.accept_url = vars.accept_url || site + '/organiser/team/accept?token=preview-team-token';
  }

  if (slug === 'saved_opportunity_closing_soon') {
    vars.opportunity_host = vars.opportunity_host || 'Northbridge Network';
  }

  if (slug === 'saved_event_tickets_open' || slug === 'ticket_interest_sales_open') {
    vars.organiser_name = vars.organiser_name || 'City Connectors';
    vars.organiser_url = vars.organiser_url || organiserPublicUrl({ id: 'preview-org', slug: 'city-connectors', name: 'City Connectors' }, site);
    vars.organiser_avatar_html =
      vars.organiser_avatar_html ||
      '<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 auto;"><tr>' +
      '<td style="width:72px;height:72px;background:#ebe0f0;border-radius:50%;text-align:center;vertical-align:middle;' +
      'font-family:\'DM Sans\',system-ui,sans-serif;font-size:28px;font-weight:700;color:#9a7aa8;line-height:72px;">C</td></tr></table>';
    vars.logo_footer_url = vars.logo_footer_url || logoFooterUrl(site);
  }

  if (slug === 'opportunity_saved_search_match') {
    vars.search_label = vars.search_label || 'Marketing partnerships';
    vars.match_count = vars.match_count || '2';
    vars.logo_footer_url = vars.logo_footer_url || logoFooterUrl(site);
  }

  if (slug === 'organiser_monthly_group_update') {
    vars.email_subject = vars.email_subject || 'Update from ' + (vars.organiser_name || 'City Connectors');
    vars.brand_primary = vars.brand_primary || '#0d6e7a';
    vars.brand_cta = vars.brand_cta || '#5b2f99';
    vars.organiser_logo_html =
      vars.organiser_logo_html ||
      '<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 auto 14px;"><tr>' +
        '<td style="width:72px;height:72px;background:#d9eef1;border-radius:50%;text-align:center;vertical-align:middle;' +
        'font-family:\'DM Sans\',system-ui,sans-serif;font-size:28px;font-weight:700;color:#0d6e7a;line-height:72px;">C</td></tr></table>';
    vars.greeting_html =
      vars.greeting_html ||
      '<tr><td class="mobile-pad" style="padding:0 40px 16px;"><p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;line-height:1.7;color:#635c5e;margin:0;">Hi Alex — here is what we have been up to this month.</p></td></tr>';
    vars.month_stats_html =
      vars.month_stats_html ||
      '<tr><td class="mobile-pad" style="padding:0 40px 20px;"><p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:15px;color:#635c5e;margin:0;">24 tickets sold · 4.8 average rating · 3 upcoming events</p></td></tr>';
    vars.organiser_note_html =
      vars.organiser_note_html ||
      '<tr><td class="mobile-pad" style="padding:0 40px 20px;"><p style="font-family:\'DM Sans\',system-ui,sans-serif;font-size:16px;line-height:1.65;color:#635c5e;margin:0;">Thanks for another great month — see you at the next breakfast.</p></td></tr>';
    vars.month_recap_html = vars.month_recap_html || '';
    vars.events_html =
      vars.events_html ||
      '<tr><td class="mobile-pad" style="padding:0 40px 20px;">' +
        sampleRecommendationCard(
          vars.event_name || 'London Founders Breakfast',
          'Tuesday 12 August 2026 · The Shard',
          vars.event_url
        ) +
        '</td></tr>';
    vars.spotlight_html = vars.spotlight_html || '';
    vars.ask_html = vars.ask_html || '';
    vars.volunteer_html = vars.volunteer_html || '';
    vars.social_html = vars.social_html || '';
    vars.reply_hint_html =
      vars.reply_hint_html ||
      '<tr><td class="mobile-pad" style="padding:0 40px 12px;text-align:center;"><p style="font-size:14px;color:#635c5e;margin:0;">Reply to this email to reach the organiser team directly.</p></td></tr>';
    vars.cta_url = vars.cta_url || vars.organiser_url;
    vars.cta_label = vars.cta_label || 'Visit our organiser page';
    vars.tracking_pixel_html = vars.tracking_pixel_html || '';
  }

  if (
    slug === 'member_roster_payment_failed' ||
    slug === 'member_roster_payment_failed_organiser' ||
    slug === 'member_roster_renewal_receipt'
  ) {
    vars.organiser_name = vars.organiser_name || 'City Connectors';
    vars.member_name = vars.member_name || vars.user_name || 'Alex';
    vars.member_email = vars.member_email || vars.user_email;
    vars.expires_note =
      vars.expires_note ||
      'Your membership stays active until 2026-08-31 while Stripe retries the card.';
    vars.amount_paid = vars.amount_paid || '£25.75';
    vars.billing_interval = vars.billing_interval || 'monthly';
    vars.next_billing_date = vars.next_billing_date || '2026-08-29';
    vars.receipt_intro =
      vars.receipt_intro || 'Thanks — your membership renewal went through.';
    vars.period_note =
      vars.period_note || 'Your membership is current until 2026-08-29.';
    vars.cta_label =
      vars.cta_label ||
      (slug === 'member_roster_renewal_receipt'
        ? 'Manage membership'
        : slug === 'member_roster_payment_failed_organiser'
          ? 'Open membership'
          : 'Update payment details');
    vars.cta_url =
      vars.cta_url ||
      site +
        '/login?email=' +
        encodeURIComponent(vars.user_email) +
        '&next=' +
        encodeURIComponent('/account/#memberships');
  }

  if (slug === 'hubert_intro_request' || slug === 'hubert_intro_reminder') {
    vars.user_name = vars.user_name || 'Rosie';
    vars.requester_name = vars.requester_name || 'Catherine H.';
    vars.requester_title_company =
      vars.requester_title_company || 'Founder · The Networker UK';
    vars.requester_label =
      vars.requester_label ||
      vars.requester_name +
        (vars.requester_title_company ? ' (' + vars.requester_title_company + ')' : '');
    vars.requester_about =
      vars.requester_about || vars.requester_name + ' is ' + vars.requester_title_company + '.';
    vars.topic =
      vars.topic ||
      'Comparing notes on fintech angels ahead of Manchester Founders Breakfast.';
    vars.event_context = vars.event_context || 'Shared event context: Manchester Founders Breakfast.';
    vars.accept_url = vars.accept_url || site + '/account/hubert-intro.html?token=preview&decision=accept';
    vars.decline_url = vars.decline_url || site + '/account/hubert-intro.html?token=preview&decision=decline';
    vars.dashboard_url = vars.dashboard_url || site + '/account/#meet';
  }

  if (slug === 'hubert_intro_accepted') {
    vars.user_name = vars.user_name || 'Priya';
    vars.counterpart_name = vars.counterpart_name || 'Alex M.';
    vars.topic =
      vars.topic ||
      'Comparing notes on fintech angels ahead of Manchester Founders Breakfast.';
    vars.thread_url = vars.thread_url || site + '/account/#meet?intro=preview';
    vars.dashboard_url = vars.dashboard_url || site + '/account/#meet';
  }

  const needsMainSponsor =
    EVENT_MAIN_SPONSOR_SLUGS.has(slug) ||
    ORGANISER_EMAIL_SLUGS.has(slug) ||
    OPPORTUNITY_EMAIL_SLUGS.has(slug);
  const needsMiniSponsor =
    EVENT_MINI_SPONSOR_SLUGS.has(slug) ||
    ORGANISER_MINI_SPONSOR_SLUGS.has(slug) ||
    OPPORTUNITY_MINI_SPONSOR_SLUGS.has(slug) ||
    HUB_PARTNER_SPONSOR_SLUGS.has(slug);

  // Leave sponsor placeholders empty here — admin preview / send load live CMS inventory.
  if (needsMainSponsor || needsMiniSponsor) {
    vars.sponsor_section = vars.sponsor_row || vars.sponsor_section || '';
  }

  return vars;
}

module.exports = {
  basePreviewVars,
  mergeEmailPreviewVariables,
};
