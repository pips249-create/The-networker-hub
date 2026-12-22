#!/usr/bin/env node
/**
 * Create (or refresh logo/email on) organisers for the travel and franchise shows.
 * Logos are local files in .tmp/trav (source logos were white or too small).
 *
 *   node scripts/ensure-travel-franchise-organisers.js          # dry run
 *   node scripts/ensure-travel-franchise-organisers.js --apply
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
const DIR = path.join(root, '.tmp', 'trav');

const ORGS = [
  {
    name: 'TravelTech Show',
    match: ['TravelTech Show', 'Travel Tech Show'],
    website: 'https://traveltech-show.com/',
    contactEmail: 'sales@businesstravelshow.com',
    logoFile: 'tts-logo.png',
    industries: ['Tech'],
    description:
      "TravelTech Show is Europe's event dedicated to travel technology, run by Northstar alongside Business Travel Show Europe at Excel London. It connects technology suppliers with buyers from travel management companies, tour operators, online travel agencies, airlines and hotels.",
  },
  {
    name: 'Business Travel Show Europe',
    match: ['Business Travel Show Europe', 'Business Travel Show'],
    website: 'https://www.businesstravelshoweurope.com/',
    contactEmail: 'sales@businesstravelshow.com',
    logoFile: 'btse-final.png',
    industries: [],
    description:
      "Business Travel Show Europe is Europe's leading event for corporate travel professionals, run by Northstar at Excel London. Travel buyers, travel managers and procurement teams meet suppliers, hear from industry experts and network across two days.",
  },
  {
    name: 'The International Franchise Show',
    match: ['The International Franchise Show', 'International Franchise Show'],
    website: 'https://www.thefranchiseshow.co.uk/',
    contactEmail: 'marketing@thefranchiseshow.co.uk',
    logoFile: 'ifs-final.png',
    industries: [],
    description:
      "The International Franchise Show is the UK's largest franchise event, run by Business Show Media at Excel London. It connects people looking to become their own boss with leading franchisors, alongside expert seminars and advice on buying and running a franchise.",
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
    const industries = normalizeEventNicheTags([...((org && org.industries) || []), ...o.industries]);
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
