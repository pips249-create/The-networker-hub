#!/usr/bin/env node
/**
 * Create (or refresh logo/email on) organisers for the Sports & Golf niche push.
 * Logos are local files in .tmp/sport (source logos were white or too small).
 *
 *   node scripts/ensure-sports-organisers.js          # dry run
 *   node scripts/ensure-sports-organisers.js --apply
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
const DIR = path.join(root, '.tmp', 'sport');

const ORGS = [
  {
    name: 'CIMSPA',
    match: ['CIMSPA', 'Chartered Institute for the Management of Sport'],
    website: 'https://cimspa.co.uk/',
    contactEmail: 'conference@cimspa.co.uk',
    logoFile: 'cimspa-final.png',
    linkedinUrl: 'https://www.linkedin.com/company/cimspa/',
    description:
      'CIMSPA is the Chartered Institute for the Management of Sport and Physical Activity, the professional development body for the UK sport and physical activity workforce. Its annual conference brings together employers, educators, governing bodies and professionals from across sport, fitness and leisure.',
  },
  {
    name: 'Active Insight',
    match: ['Active Insight', 'Active-Insight'],
    website: 'https://active-insight.org/',
    contactEmail: 'info@active-insight.org',
    logoFile: 'ai-final.png',
    description:
      'Active Insight runs active-net, a series of networking and education events for the health, fitness and leisure sector. Operators and supplier partners meet through pre-arranged one-to-one meetings, alongside panel discussions and seminars from sector leaders.',
  },
  {
    name: 'PerformX Live',
    match: ['PerformX Live'],
    website: 'https://performx-live.com/',
    contactEmail: 'phil@performxlive.com',
    logoFile: 'px-final.png',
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
    const industries = normalizeEventNicheTags([...((org && org.industries) || []), 'Sports & Golf']);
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
