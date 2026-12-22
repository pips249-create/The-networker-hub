-- Industry Sponsor (Events niche landings) payment welcome email template.

insert into public.email_templates (slug, name, description, subject, body_html, placeholders, category)
values
  (
    'niche_partner_payment_welcome',
    'Industry Sponsor payment welcome',
    'Sent after Industry Sponsor Stripe checkout completes, with logo and link instructions.',
    'Industry Sponsor confirmed: send your logo and link',
    '<p>stub</p>',
    array['contact_name', 'niche_names', 'advertising_url', 'creative_email', 'monthly_note', 'site_url', 'logo_url', 'logo_footer_url', 'privacy_url', 'terms_url', 'contact_url'],
    'advertising'
  )
on conflict (slug) do update set
  name = excluded.name,
  description = excluded.description,
  subject = excluded.subject,
  placeholders = excluded.placeholders,
  category = excluded.category;
