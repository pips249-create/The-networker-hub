#!/usr/bin/env node
/**
 * Create (or fill gaps on) organisers for the Young Professionals niche push.
 * Prints name → id for scripts/data/yp-events.json.
 *
 *   node scripts/ensure-yp-organisers.js          # dry run
 *   node scripts/ensure-yp-organisers.js --apply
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

const ORGS = [
  {
    name: 'JCI London',
    match: 'JCI London',
    website: 'https://www.jciuk.org.uk/groups/profile/11',
    contactEmail: 'President@jcilondon.org.uk',
    logoUrl: 'https://cdn.evbuc.com/images/230975649/93834274/1/original.20220216-110440',
    linkedinUrl: 'https://www.linkedin.com/company/jci-london',
    description:
      'JCI London is the London chapter of Junior Chamber International, a non-profit network for young professionals and entrepreneurs aged 18 to 40. Members develop leadership skills, run community projects and meet peers through socials, training and business events across the capital.',
    industries: ['Young professionals'],
  },
  {
    name: 'JCI Edinburgh',
    match: 'JCI Edinburgh',
    website: 'https://jciscotland.org.uk/get-involved/edinburgh',
    contactEmail: 'info@jciedinburgh.org.uk',
    logoUrl: 'https://cdn.evbuc.com/images/1178507701/133149537790/1/original.20260226-132628',
    linkedinUrl: 'https://www.linkedin.com/company/jciedinburgh',
    description:
      'JCI Edinburgh is the Edinburgh chapter of Junior Chamber International, a global non-profit for young professionals and entrepreneurs aged 18 to 40. It runs networking, personal development, social enterprise and charity events across the city, including its annual Charity Burns Night.',
    industries: ['Young professionals'],
  },
  {
    name: 'New London Architecture (NLA)',
    match: 'New London Architecture',
    website: 'https://nla.london/',
    contactEmail: 'events@nla.london',
    logoUrl: 'https://nla.london/build/images/default/social-1200x630.jpg?id=cb4f8dc5815a2d1cf03a',
    linkedinUrl: 'https://www.linkedin.com/company/new-london-architecture',
    description:
      "New London Architecture (NLA) brings together people from across London's built environment to shape a better city. Its NextGen programme runs monthly networking evenings at member venues for emerging professionals two to ten years into their careers.",
    industries: ['Construction', 'Property', 'Young professionals'],
  },
  {
    name: 'Insurance Institute of Cardiff',
    match: 'Insurance Institute of Cardiff',
    website: 'https://www.localinstitutes.cii.co.uk/cardiff/home',
    contactEmail: 'novus@ciicardiff.co.uk',
    logoUrl: 'https://cli.imgix.net/media/9303/rs_cardiff_rgb.png',
    description:
      "The Insurance Institute of Cardiff is the local institute of the Chartered Insurance Institute (CII). Its Novus group runs CPD sessions, socials and networking for early-career insurance and financial services professionals with less than ten years' experience.",
    industries: ['Finance', 'Young professionals'],
  },
  {
    name: 'G4C North East (Generation for Change)',
    match: 'G4C North East',
    website: 'https://cene.org.uk/g4c/g4c-tees-valley/',
    contactEmail: 'g4cnortheast@gmail.com',
    logoUrl: 'https://cdn.evbuc.com/images/1197332441/5030271128/1/original.20261105-103604',
    linkedinUrl: 'https://www.linkedin.com/company/generation-4-change-north-east',
    description:
      'G4C (Generation for Change) is the young professionals arm of Constructing Excellence. The North East and Tees Valley groups run networking, CPD, site visits and socials for students, apprentices and early-career professionals across construction and the built environment.',
    industries: ['Construction', 'Young professionals'],
  },
  {
    name: 'NextGen Healthcare Network',
    match: 'NextGen Healthcare Network',
    website: 'https://www.nextgenhealthcarenetwork.co.uk/',
    contactEmail: 'team@nextgenhealthcarenetwork.co.uk',
    logoUrl: 'https://cdn.evbuc.com/images/1176432058/238270579960/1/original.20260202-090951',
    description:
      'The NextGen Healthcare Network is a free, multi-disciplinary network for healthcare construction, estates development and management professionals with five to fifteen years of experience. It runs coffee catch-ups, after-work drinks, workshops and working groups across the UK, supported by Turner & Townsend, McLaughlin & Harvey and WSP.',
    industries: ['Construction', 'Young professionals'],
  },
  {
    name: 'Psychology Out Loud',
    match: 'Psychology Out Loud',
    website: 'https://www.eventbrite.co.uk/o/psychology-out-loud-121629120445',
    contactEmail: 'info@twapsychology.co.uk',
    logoUrl: 'https://cdn.evbuc.com/images/1198592814/3010383343001/1/original.20261124-082921',
    description:
      'Psychology Out Loud is run by clinical psychologists Dr Shadiq Joseph and Dr Indiana Montaque. It creates spaces for honest conversations about psychology, including meet-ups for undergraduates, assistant psychologists and early-career psychologists in London.',
    industries: ['Young professionals'],
  },
  {
    name: 'NatWest Accelerator Warwick',
    match: 'NatWest Accelerator Warwick',
    website: 'https://www.natwest.com/business/business-services/entrepreneur-accelerator.html',
    contactEmail: 'warwickaccelerator@natwest.com',
    logoUrl: 'https://cdn.evbuc.com/images/993220883/780642692253/1/original.20250326-145416',
    description:
      'The NatWest Accelerator hub at the University of Warwick supports students, local entrepreneurs and business owners with coaching, events and co-working at The Junction. Its Young Founders community is for 18 to 25 year olds with ideas, side hustles and early-stage businesses.',
    industries: ['Young professionals'],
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
      org = await createGroup({
        name: o.name,
        website: o.website,
        contactEmail: o.contactEmail,
        logoUrl: o.logoUrl,
        linkedinUrl: o.linkedinUrl,
        description: o.description,
        listingStatus: 'published',
        verificationStatus: 'Pending',
        industries: normalizeEventNicheTags(o.industries),
      });
    } else {
      const patch = {};
      if (!(org.contact_email || org.email)) {
        patch.contact_email = o.contactEmail;
        patch.email = o.contactEmail;
      }
      if (!org.photo_url) patch.photo_url = o.logoUrl;
      if (!org.website) patch.website = o.website;
      const tags = normalizeEventNicheTags([...(org.industries || []), ...o.industries]);
      if (tags.length !== (org.industries || []).length) patch.industries = tags;
      if (Object.keys(patch).length) await sb.from('organisers').update(patch).eq('id', org.id);
    }
    await assignUniqueOrganiserSlug(sb, org.id, o.name);
    console.log(org.id + ' | ' + o.name);
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
