#!/usr/bin/env node
/**
 * Fill missing contact_email / photo_url (and fix platform-only websites) for
 * published organisers flagged "No contact email" / "No logo" in admin Groups.
 * Only fills blanks — never overwrites an existing email or logo. When no
 * public logo exists, falls back to the organiser's own latest event image.
 *
 *   node scripts/enrich-missing-organiser-contacts.js
 *   node scripts/enrich-missing-organiser-contacts.js --apply
 */
require('dotenv').config({ path: 'local.env' });
require('dotenv').config({ path: '.env.local' });

const { getSupabaseAdmin } = require('../api/_lib/supabase');

const APPLY = process.argv.includes('--apply');

const CIPS_LOGO =
  'https://images4.cmp.optimizely.com/assets/cips_logo_short_blue_rgb-w129px.png/Zz1jMTAwZjIyMmJlMzIxMWYwYjBiZGJhZWE5YmQ2OWM1Zg==';
const WIBN_LOGO = 'https://wibn.co.uk/wp-content/uploads/2026/04/wibn-logo-full.svg';

/** CIPS branch name suffix → public branch inbox (cipsbranch.org). */
const CIPS_BRANCH_EMAILS = {
  'bedfordshire & hertfordshire': 'bedsandherts@cipsbranch.org',
  'birmingham & coventry': 'birmingham@cipsbranch.org',
  'central london': 'london@cipsbranch.org',
  'cheshire & north wales': 'chesandnorthwales@cipsbranch.org',
  'derby & east midlands': 'derbyshire@cipsbranch.org',
  'east anglia': 'east.anglia@cipsbranch.org',
  essex: 'essex@cipsbranch.org',
  gloucester: 'gloucester@cipsbranch.org',
  harrow: 'harrow@cipsbranch.org',
  'herefordshire & worcestershire': 'handw@cipsbranch.org',
  humber: 'humber@cipsbranch.org',
  kent: 'kent@cipsbranch.org',
  manchester: 'manchester@cipsbranch.org',
  merseyside: 'merseyside@cipsbranch.org',
  'north lancashire': 'northlancs@cipsbranch.org',
  'northern ireland': 'northernireland@cipsbranch.org',
  northumbria: 'northumbria@cipsbranch.org',
  'south london': 'southlondon@cipsbranch.org',
  'south of england': 'southofengland@cipsbranch.org',
  'south wales': 'south.wales@cipsbranch.org',
  'south yorkshire': 'southyorkshire@cipsbranch.org',
  'thames valley': 'thames.valley@cipsbranch.org',
  'west of scotland': 'westofscot@cipsbranch.org',
  'west wales': 'west.wales@cipsbranch.org',
  yorkshire: 'yorkshire@cipsbranch.org',
};
const CIPS_FALLBACK_EMAIL = 'membershipteam@cips.org';

/** Curated from public contact pages (Dec 2026). null = leave as-is / use fallback. */
const PATCHES = {
  'ed685106-2f16-46bc-a0a7-a6cbf8ea53ea': {
    name: 'Aycliffe Business Park',
    contact_email: 'hello@aycliffebusinesspark.co.uk',
    website: 'https://aycliffebusinesspark.co.uk/',
    photo_url: 'https://aycliffebusinesspark.co.uk/wp-content/uploads/2017/08/abp-logo_full-col.png',
  },
  '98389ba0-023c-4b11-badf-a9fb24d57bcc': {
    name: 'Barnsley & Rotherham Chamber',
    photo_url: 'https://www.brchamber.co.uk/wp-content/uploads/2024/03/Barnsley-Rotherham-Chamber-Logo.svg',
  },
  '47cf215b-2465-4e25-8340-fa1c56124883': {
    name: 'Basingstoke Business Club',
    contact_email: 'chairman@basingstokebusinessclub.org.uk',
  },
  'd68ab4cb-a3bf-4d2a-b5fc-ac34c916fe80': {
    name: 'BIPC Glasgow',
    contact_email: 'business@glasgowlife.org.uk',
    photo_url: 'https://www.glasgowlife.org.uk/static/img/logo-gl-rubine.svg',
  },
  '396175f2-1122-40c0-a02c-e3a4bf95920b': {
    name: 'Blackpool Business Leadership Group',
    contact_email: 'info@bblg.co.uk',
    photo_url: 'https://bblg.co.uk/wp-content/themes/bblg/images/bblg-logo.svg',
  },
  'c7674756-d4f1-46f4-a065-223e568cf200': { name: 'BNI Diamond', contact_email: 'enquiries@bnionline.co.uk' },
  '13628c72-6678-468b-8cf1-18559775a52f': { name: 'BNI Grand', contact_email: 'mark@bnionline.co.uk' },
  'b282c28b-2589-4129-b614-f854763a232f': {
    name: 'BNI Nexus Glasgow',
    contact_email: 'rob@bni-scotlandwest.co.uk',
    website: 'https://bninexus.com/',
  },
  'e0ef7ebc-c3df-4c99-8125-c3073b8ea891': { name: 'BNI Priory', contact_email: 'paul@bnidorset.co.uk' },
  '76afea0a-1816-445c-9857-3ff0514d5347': { name: 'BNI Sunrise', contact_email: 'colin@bniscotlandse.com' },
  '7f5b702a-1be7-40e2-ad0d-b221be8c6307': { name: 'BrainStation', contact_email: 'contact@brainstation.io' },
  '89d4a5d8-2ac2-4baa-a600-06bd4404def7': {
    name: 'CodeBase',
    contact_email: 'events.edinburgh@thisiscodebase.com',
    photo_url:
      'https://cdn.prod.website-files.com/6870d51197e8d362a6b7a45c/6894cea5790d4c6589df1fd2_Codeblase%20Logo.png',
  },
  '28ccec4a-07b5-4337-8250-26e57b57b284': {
    name: 'Connexion Career Collective',
    contact_email: 'hello@connexioncareercollective.com',
  },
  '4ca9a1e2-cc19-4f39-bcf4-7211c0cc51ab': {
    name: 'Derby Property Meet',
    photo_url:
      'https://derbypropertymeet.co.uk/wp-content/uploads/2022/04/Gold-and-black-classic-real-estate-agent-logo-e1651181081743.png',
  },
  '32414942-e597-4bdb-9ae8-c0c32c998ee6': {
    name: 'Farnborough International',
    contact_email: 'event-enquiries@farnborough.com',
    photo_url: 'https://www.farnboroughairshow.com/Images/2022/logo/fialogo2028.svg',
  },
  '9ccba776-9e47-4427-9331-cfc52fd29770': {
    name: 'Female Founder UK',
    website: 'https://www.femalefounderuk.co.uk/',
  },
  '2f62af72-76b7-487f-be04-1e33719adc85': {
    name: 'Founders Coffee Club Glasgow',
    contact_email: 'hello@joinfounderscoffee.club',
    website: 'https://joinfounderscoffee.club/',
    photo_url: 'https://joinfounderscoffee.club/brand/FCC/Logos/PNG%20(web)/two-line-wordmark-chocolate.png',
  },
  '2ef90772-0adf-4746-a6c4-90f8b549537a': { name: 'FSB North East', contact_email: 'northengland@fsb.org.uk' },
  'a01f0421-e22f-4db7-975e-c8b179fd4d2f': {
    name: 'Match Made in Business',
    contact_email: 'matchmadeinbusiness@gmail.com',
    photo_url:
      'https://firebasestorage.googleapis.com/v0/b/websitesforfree-73cd4.appspot.com/o/iV36dkg4YXSIArnnbqeRVVRHVOA2%2FR8ni1Tvp3u3mco5Ay0NU%2Fdee5156d-631a-420e-98da-a1844e042c90_1200x10000.webp?alt=media&token=07a264d6-e4d5-49fd-ad77-0fef4751aeb1',
  },
  '7359599a-fc4c-4220-90c6-df499efac065': {
    name: 'MBH',
    contact_email: 'info@mpostcode.co.uk',
    website: 'https://www.mpostcode.co.uk/',
  },
  '0b98fdc1-e818-424d-a385-9c118867391c': {
    name: 'My Business Networking',
    contact_email: 'enquiries@mybusinessnetworking.co.uk',
    photo_url:
      'https://images.leadconnectorhq.com/image/f_webp/q_80/r_1200/u_https://assets.cdn.filesafe.space/vnN6d65LOJ7JFqlx9j11/media/ce8cd700-b7e8-4985-996b-bec2be8ade35.png',
  },
  'f51ddef0-76b6-41a8-962d-76b467a0e2c6': {
    name: 'NatWest Accelerator Manchester',
    contact_email: 'manchesteraccelerator@natwest.com',
    website: 'https://www.natwest.com/business/business-services/entrepreneur-accelerator.html',
  },
  '034cd4e2-21df-45bf-80c4-96dd78f07ba1': { name: 'Network Xpress', contact_email: 'hello@netxp.co.uk' },
  'eb600b71-92c7-4a36-9246-a5ab77a3f341': {
    name: 'New Forest Business Partnership',
    contact_email: 'contact@nfbp.org.uk',
    website: 'https://www.nfbp.org.uk/',
  },
  '693165ac-e284-46f6-86ab-7c381befe335': {
    name: 'People Planet Pint',
    website: 'https://peopleplanetpint.co.uk/',
  },
  'c3f8b8b3-2acc-4ffc-b151-77dc539ca59c': {
    name: 'Property Directors Club',
    contact_email: 'contact@propertydirectorsclub.co.uk',
    photo_url:
      'https://images.squarespace-cdn.com/content/v1/682223996580df11260087bf/1765194349212-BLUU84676YS7FXMCCZN0/Property+Directors+Club+-+Logo+%281%29.png?format=1500w',
  },
  '8b111959-c6e1-4270-ac3a-d00065d72d22': {
    name: 'SHARE Network',
    contact_email: 'hello@share-network.co.uk',
    photo_url: 'https://share-network.co.uk/wp-content/uploads/2026/05/share-logo.png',
  },
  'da868b8e-9aec-4498-9b23-453c91b19ff0': {
    name: 'Small Biz Big Chat Glasgow',
    contact_email: 'hello@rhiannonlouden.co.uk',
  },
  '253284d9-d28b-4600-bead-585cb0ab06da': {
    name: 'The Business Breakfast',
    contact_email: 'info@thebusinessbreakfast.co.uk',
    photo_url:
      'https://www.thebusinessbreakfast.co.uk/wp-content/uploads/2023/05/cropped-RONJAREBRAND8-1.png',
  },
  '22e5c52b-422e-498d-a7bd-08008414739c': {
    name: 'WIBN Carlisle',
    contact_email: 'helen.schollar@wibn.co.uk',
    photo_url: WIBN_LOGO,
  },
  '97b424cf-d992-4c2f-bdef-2f8beee58981': {
    name: 'WIBN Keswick & Cockermouth',
    contact_email: 'helen.schollar@wibn.co.uk',
    photo_url: WIBN_LOGO,
  },
  '0d502804-4b17-4c6b-b102-5ad77878eaf2': { name: 'WIBN Suffolk', photo_url: WIBN_LOGO },
  '6506d964-bd2c-4727-8569-b3344666c7a4': {
    name: 'Zouk Tea Bar & Grill',
    contact_email: 'events@zoukteabar.co.uk',
  },
};

const PLATFORM_HOST_RE = /(^|\.)(eventbrite\.|meetup\.com|tickettailor\.com|lu\.ma|luma\.com|facebook\.com)/i;

function isPlatformUrl(u) {
  try {
    return PLATFORM_HOST_RE.test(new URL(u).hostname);
  } catch {
    return false;
  }
}

function cipsPatch(name) {
  const m = name.match(/^CIPS \(Chartered Institute of Procurement & Supply\)\s*-\s*(.+)$/i);
  if (!m) return null;
  const branch = m[1].trim().toLowerCase();
  return {
    name,
    contact_email: CIPS_BRANCH_EMAILS[branch] || CIPS_FALLBACK_EMAIL,
    photo_url: CIPS_LOGO,
  };
}

async function latestEventImage(sb, organiserId) {
  const { data } = await sb
    .from('events')
    .select('image_url')
    .eq('organiser_id', organiserId)
    .not('image_url', 'is', null)
    .order('starts_at', { ascending: false })
    .limit(1);
  const url = data?.[0]?.image_url || '';
  return url ? url.replace(/\?.*$/, '') : null;
}

async function main() {
  const sb = getSupabaseAdmin();
  const { data: orgs, error } = await sb
    .from('organisers')
    .select('id,name,contact_email,email,photo_url,website')
    .eq('listing_status', 'published');
  if (error) throw error;

  const gaps = orgs.filter((o) => !(o.contact_email || o.email) || !o.photo_url);
  console.log(APPLY ? 'APPLY' : 'DRY-RUN', gaps.length, 'published organisers missing email or logo\n');

  const stillMissing = [];
  for (const o of gaps) {
    const p = PATCHES[o.id] || cipsPatch(o.name) || {};
    const patch = {};
    if (!(o.contact_email || o.email) && p.contact_email) {
      patch.contact_email = p.contact_email.toLowerCase();
      patch.email = p.contact_email.toLowerCase();
    }
    if (!o.photo_url) {
      const logo = p.photo_url || (await latestEventImage(sb, o.id));
      if (logo) patch.photo_url = logo;
    }
    if (p.website && (!o.website || isPlatformUrl(o.website) || p.website !== o.website)) {
      patch.website = p.website;
    }

    const hasEmail = !!(o.contact_email || o.email || patch.contact_email);
    const hasLogo = !!(o.photo_url || patch.photo_url);
    if (!hasEmail || !hasLogo) {
      stillMissing.push(`${o.name}: ${[!hasEmail && 'email', !hasLogo && 'logo'].filter(Boolean).join(' + ')}`);
    }
    if (!Object.keys(patch).length) continue;

    console.log(
      o.name.slice(0, 60).padEnd(60),
      patch.contact_email || '-',
      patch.photo_url ? 'logo✓' : '',
      patch.website ? `web→${patch.website}` : ''
    );
    if (!APPLY) continue;
    const { error: upErr } = await sb.from('organisers').update(patch).eq('id', o.id);
    if (upErr) throw upErr;
  }

  console.log(`\nStill missing (${stillMissing.length}):`);
  for (const s of stillMissing) console.log('  ' + s);
  if (!APPLY) console.log('\nRe-run with --apply to write.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
