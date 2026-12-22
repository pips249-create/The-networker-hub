#!/usr/bin/env node
/**
 * Fill contact_email + photo_url (+ real website) for recent workshop Link Out organisers.
 *
 *   node scripts/enrich-workshop-organiser-contacts.js
 *   node scripts/enrich-workshop-organiser-contacts.js --apply
 */
require('dotenv').config({ path: 'local.env' });
require('dotenv').config({ path: '.env.local' });

const { getSupabaseAdmin } = require('../api/_lib/supabase');

const APPLY = process.argv.includes('--apply');

/** Curated from public contact pages / hub emails (Dec 2026). */
const PATCHES = [
  {
    id: '9ef79ef1-4341-4ad6-9571-b7df0317300d',
    name: 'Adaptive Sales Group',
    contact_email: 'hello@adaptivesales.co.uk',
    website: 'https://adaptivesalesgroup.com/',
    photo_url: 'https://adaptivesalesgroup.com/wp-content/uploads/2026/06/JELogo2025.png',
  },
  {
    id: '57a82ef0-077a-4bd7-9c07-3621103b94ed',
    name: 'the AI Cyclops',
    contact_email: 'info@bignoisemedia.uk',
    website: 'https://theaicyclops.com/',
    photo_url:
      'https://media.base44.com/images/public/69c26e35ae0dd561bfbd1561/8b14601f7_website-icon.png',
  },
  {
    id: '54f14351-165a-41f8-b5b7-622527b0c18a',
    name: 'Diversity Talks Real Estate',
    contact_email: 'viktorija@diversitytalks-re.org',
    website: 'https://www.diversitytalksrealestate.org/',
    photo_url: 'https://www.diversitytalksrealestate.org/media/7526/logotype_rgb_black-31552.png',
  },
  {
    id: 'c163cd94-2865-4c3d-a416-aea6869b7ee6',
    name: 'Leeds NatWest Accelerator',
    contact_email: 'leedsaccelerator@natwest.com',
    website: 'https://www.natwest.com/business/business-services/entrepreneur-accelerator.html',
    photo_url: 'https://cdn.evbuc.com/images/993214333/249898165266/1/original.20250326-144827',
  },
  {
    id: 'fabcc18a-ced9-4477-953f-c3393e64a477',
    name: 'Birmingham NatWest Accelerator',
    contact_email: 'birminghamaccelerator@natwest.com',
    website: 'https://www.natwest.com/business/business-services/entrepreneur-accelerator.html',
    photo_url: 'https://cdn.evbuc.com/images/993207543/249897766494/1/original.20250326-144209',
  },
  {
    id: '3c0ffb0c-8639-43a8-9ff5-c5f19803d4b2',
    name: 'Newcastle NatWest Accelerator',
    contact_email: 'newcastleaccelerator@natwest.com',
    website: 'https://www.natwest.com/business/business-services/entrepreneur-accelerator.html',
    photo_url: 'https://cdn.evbuc.com/images/992267473/249898438163/1/original.20250325-155021',
  },
  {
    id: '0688fd01-08f0-4afb-aed2-ee11d942bcac',
    name: 'Glasgow Royal Bank Accelerator',
    contact_email: 'glasgowaccelerator@rbs.co.uk',
    website: 'https://www.rbs.co.uk/business/business-services/entrepreneur-accelerator.html',
    photo_url: 'https://cdn.evbuc.com/images/993159323/249898092762/1/original.20250326-135304',
  },
  {
    id: '39a041c6-55e3-402f-8e36-12a68e53848c',
    name: 'Cool Ventures Limited',
    contact_email: 'info@coolventures.co.uk',
    website: 'https://coolventures.co.uk/',
    photo_url: 'https://coolventures.co.uk/wp-content/uploads/2021/07/Cool-Ventures-Logo.png',
  },
  {
    id: '65aaf6de-ad29-49f3-9ebc-3905ce2b5bc2',
    name: 'Social Media Executive Ltd',
    contact_email: 'becs@socialmediaexec.co.uk',
    website: 'https://socialmediaexec.co.uk/',
    photo_url: 'https://socialmediaexec.co.uk/wp-content/uploads/logo-512.jpg',
  },
  {
    id: 'b9b557ee-febc-48ab-880d-e1164cbfabfe',
    name: 'MavX',
    contact_email: 'events@mavx.uk',
    website: 'https://winlinkedin.co.uk/',
    photo_url: 'https://cdn.evbuc.com/images/1195173278/2033953623433/1/original.20261006-132207',
  },
  {
    id: '855be530-17b1-4904-b5b1-9eedf96a3b6c',
    name: 'Fiona Stacey Sales Specialist',
    contact_email: 'info@fionasalesspecialist.co.uk',
    website: 'https://fionasalesspecialist.co.uk/',
    photo_url: 'https://cdn.evbuc.com/images/1187476741/2761116977591/1/original.20260623-132140',
  },
  {
    id: '6a0c36a4-4aa6-4b96-b4fc-54ec390915bc',
    name: 'Elevate',
    contact_email: 'info@elevategm.com',
    website: 'https://www.elevategm.com/',
    photo_url: 'https://cdn.evbuc.com/images/1198081705/527428717667/1/original.20261116-155702',
  },
  {
    id: '7d905bc9-5b47-41bd-bcea-ed91bbbb5b40',
    name: 'JAM Training & Development',
    contact_email: 'hello@jonathanmussen.co.uk',
    website: 'https://www.jonathanmussen.co.uk/',
    photo_url: 'https://cdn.evbuc.com/images/1197080940/3008635116483/1/original.20261102-142703',
  },
  {
    id: 'c0042016-bc4e-4e23-a5fd-dbfedd134d38',
    name: 'Hertfordshire Growth Hub',
    contact_email: 'enquiries@hertsgrowthhub.com',
    website: 'https://www.hertsgrowthhub.com/',
    photo_url: 'https://www.hertsgrowthhub.com/media/g3vbap2z/hgh-white-logo-blue-steps.png',
  },
  {
    id: 'e746de5c-d45f-4256-924d-79a82395de0a',
    name: 'Solent Freeport',
    contact_email: 'info@solentfreeport.com',
    website: 'https://solentfreeport.com/',
    photo_url: 'https://solentfreeport.com/wp-content/uploads/2024/10/solent-freeport-logo.svg',
  },
  {
    id: 'bef3ed33-edda-4f28-b4f5-61f183a71902',
    name: 'StartUp Croydon',
    contact_email: 'info@startupcroydon.co.uk',
    website: 'https://startupcroydon.co.uk/',
    photo_url: 'https://startupcroydon.co.uk/wp-content/uploads/2026/01/startup-croydon-up-logo.webp',
  },
  {
    id: '96678fa5-233c-4080-b539-0e13a4178ef3',
    name: 'Business Sheffield',
    contact_email: 'customerservices@sheffield.gov.uk',
    website: 'https://www.sheffield.gov.uk/business',
    photo_url:
      'https://www.sheffield.gov.uk/themes/custom/localgov_sheffield/assets/images/favicons/apple-touch-icon.png',
  },
  {
    id: 'e3d054d8-d5db-42b6-a14c-a03b24b18784',
    name: 'Bee The Buzz',
    // No public email found — logo from organiser Eventbrite listing image.
    contact_email: null,
    website: null,
    photo_url: 'https://cdn.evbuc.com/images/1197837618/419152275235/1/original.20261112-114555',
  },
  {
    id: '11c786ae-633b-445d-a6d1-7a0c9bd5d78d',
    name: 'Brighter Thinking Limited',
    contact_email: 'info@rachelbamber.com',
    website: 'https://www.rachelbamber.com/',
    photo_url: 'https://www.rachelbamber.com/wp-content/uploads/2022/04/rbicon-150x150.webp',
  },
];

async function main() {
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY' : 'DRY-RUN', PATCHES.length, 'organisers');

  for (const row of PATCHES) {
    const patch = {};
    if (row.contact_email) {
      patch.contact_email = row.contact_email.toLowerCase();
      patch.email = row.contact_email.toLowerCase();
    }
    if (row.photo_url) patch.photo_url = row.photo_url;
    if (row.website) patch.website = row.website;

    console.log(
      '·',
      row.name,
      patch.contact_email || '(no email)',
      patch.photo_url ? 'logo✓' : 'nologo',
      patch.website || ''
    );

    if (!APPLY) continue;
    if (!Object.keys(patch).length) continue;
    const { error } = await sb.from('organisers').update(patch).eq('id', row.id);
    if (error) throw error;
  }

  if (!APPLY) console.log('\nRe-run with --apply to write.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
