#!/usr/bin/env node
/**
 * Create (or refresh logo/email on) organisers for the Hospitality & Food niche push (wave 2).
 * Logos are local files in .tmp/hosp3 (source logos were white or too small).
 *
 *   node scripts/ensure-hospitality-organisers-2.js          # dry run
 *   node scripts/ensure-hospitality-organisers-2.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });
dotenv.config({ path: path.join(root, '.env.local') });

const { getSupabaseAdmin } = require('../api/_lib/supabase');
const { createGroup } = require('../api/_lib/supabase-organiser');
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');
const { resolveImageUrl } = require('../api/_lib/supabase-storage');
const { normalizeEventNicheTags } = require('../api/_lib/event-niche-tags');

const APPLY = process.argv.includes('--apply');
const DIR = path.join(root, '.tmp', 'hosp3');

const ORGS = [
  {
    name: 'HOSPA',
    match: ['HOSPA', 'Hospitality Professionals Association'],
    website: 'https://www.hospa.org/',
    contactEmail: 'hospa@hospa.org',
    logoFile: 'hospa-final.png',
    description:
      'HOSPA, the Hospitality Professionals Association, is the UK membership body for hospitality finance, revenue, technology and marketing professionals. Through the Hotel Marketing Association it runs webinars, debates, the National Hotel Marketing Conference, the Hotel Marketing Awards and its annual HOSPACE conference.',
  },
  {
    name: 'Springboard',
    match: ['Springboard', 'The Springboard Charity'],
    website: 'https://springboard.uk.net/',
    contactEmail: 'info@springboarduk.org.uk',
    logoFile: 'sb-final.png',
    description:
      'Springboard is the UK charity helping people into careers in hospitality, leisure and tourism. It runs industry fundraising events and the Springboard Awards for Excellence, celebrating the people, teams and businesses making a difference across hospitality.',
  },
  {
    name: 'Hospitality Action',
    match: ['Hospitality Action'],
    website: 'https://www.hospitalityaction.org.uk/',
    contactEmail: 'info@hospitalityaction.org.uk',
    logoFile: 'ha-final.png',
    description:
      'Hospitality Action is the UK charity supporting people who work, or have worked, in hospitality. Alongside grants and a helpline, it runs fundraising dinners, challenge events and training sessions for the hospitality industry.',
  },
  {
    name: 'Diversified Communications UK',
    match: ['Diversified Communications', 'Diversified UK'],
    website: 'https://www.divcom.co.uk/',
    contactEmail: 'info@divcom.co.uk',
    logoFile: 'div-final.png',
    description:
      "Diversified Communications UK runs trade shows for the food and hospitality industry, including The National Restaurant, Pub & Bar Show and lunch!, the café, coffee shop and food-to-go event, both at Excel London.",
  },
];

async function findOrg(sb, names) {
  for (const n of names) {
    const { data, error } = await sb
      .from('organisers')
      .select('id,name,contact_email,industries')
      .ilike('name', n)
      .limit(1);
    if (error) throw new Error(error.message);
    if (data && data[0]) return data[0];
  }
  return null;
}

(async () => {
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY' : 'DRY RUN');
  for (const o of ORGS) {
    let org = await findOrg(sb, o.match);
    if (!APPLY) {
      console.log((org ? 'exists ' + org.id : 'would create') + ' | ' + o.name);
      continue;
    }
    const buf = fs.readFileSync(path.join(DIR, o.logoFile));
    const industries = normalizeEventNicheTags([...((org && org.industries) || []), 'Hospitality & Food']);
    if (!org) {
      org = await createGroup({
        name: o.name,
        website: o.website,
        contactEmail: o.contactEmail,
        logoBase64: buf.toString('base64'),
        logoMime: 'image/png',
        logoFilename: o.logoFile,
        linkedinUrl: o.linkedinUrl,
        description: o.description,
        listingStatus: 'published',
        verificationStatus: 'Pending',
        industries,
      });
    } else {
      const photoUrl = await resolveImageUrl({
        folder: 'organisers/' + org.id,
        logoBase64: buf.toString('base64'),
        logoMime: 'image/png',
        logoFilename: o.logoFile,
      });
      const patch = { photo_url: photoUrl, industries };
      if (!org.contact_email) patch.contact_email = o.contactEmail;
      const { error } = await sb.from('organisers').update(patch).eq('id', org.id);
      if (error) throw new Error(error.message);
    }
    await assignUniqueOrganiserSlug(sb, org.id, o.name);
    const { data: check } = await sb
      .from('organisers')
      .select('id,name,contact_email,photo_url')
      .eq('id', org.id)
      .single();
    console.log(check.id + ' | ' + check.name + ' | ' + check.contact_email + ' | ' + check.photo_url);
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
