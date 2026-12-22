#!/usr/bin/env node
/**
 * Create (or fill gaps on) organisers for the Hospitality niche push.
 * Logos are recoloured local files in .tmp/hosp (source logos were white or wrong colour).
 *
 *   node scripts/ensure-hospitality-organisers.js          # dry run
 *   node scripts/ensure-hospitality-organisers.js --apply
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
const { normalizeEventNicheTags } = require('../api/_lib/event-niche-tags');

const APPLY = process.argv.includes('--apply');
const HOSP = path.join(root, '.tmp', 'hosp');

const ORGS = [
  {
    name: 'Institute of Hospitality',
    match: 'Institute of Hospitality',
    website: 'https://www.instituteofhospitality.org/',
    contactEmail: 'events@instituteofhospitality.org',
    logoFile: 'ioh-dark.png',
    linkedinUrl: 'https://www.linkedin.com/company/institute-of-hospitality',
    description:
      'The Institute of Hospitality is the professional body for hospitality, leisure and tourism managers in the UK. It runs Above & Beyond networking evenings, regional dinners, charity golf days, webinars and the Restaurant Manager of the Year competition, open to members and non-members.',
    industries: ['Hospitality & Food'],
  },
  {
    name: 'Arena The Hospitality Network',
    match: 'Arena The Hospitality',
    website: 'https://arena.org.uk/',
    contactEmail: 'lorraine@arena.org.uk',
    logoFile: 'arena-tag.png',
    description:
      'Arena is a networking organisation for the UK hospitality and foodservice industry. It runs breakfast briefings, round tables and networking events bringing together contract caterers, suppliers and public sector catering buyers, with insight from industry bodies such as IGD.',
    industries: ['Hospitality & Food'],
  },
  {
    name: 'Annual Hospitality Conference (AHC)',
    match: 'Annual Hospitality Conference',
    website: 'https://www.theahc.co.uk/',
    contactEmail: 'emily.coke@forgelive.com',
    logoFile: 'ahc-final.png',
    linkedinUrl: 'https://www.linkedin.com/company/the-annual-hotel-conference/',
    description:
      "The Annual Hospitality Conference (AHC) is the UK's largest gathering of senior decision-makers focused on hospitality investment, development and asset management. It brings together investors, owners, operators, developers, lenders and local authorities for two days of conference sessions, matchmaking and structured networking in Manchester.",
    industries: ['Hospitality & Food', 'Property'],
  },
];

(async () => {
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY' : 'DRY RUN');
  for (const o of ORGS) {
    const { data: existing } = await sb
      .from('organisers')
      .select('id,name,contact_email,email,photo_url,website,industries')
      .ilike('name', o.match + '%')
      .limit(1);
    let org = (existing || [])[0];
    if (!APPLY) {
      console.log((org ? 'exists ' + org.id : 'would create') + ' | ' + o.name);
      continue;
    }
    if (!org) {
      const buf = fs.readFileSync(path.join(HOSP, o.logoFile));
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
        industries: normalizeEventNicheTags(o.industries),
      });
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
