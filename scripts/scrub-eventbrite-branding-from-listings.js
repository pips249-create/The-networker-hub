#!/usr/bin/env node
/**
 * Remove Eventbrite (and similar) branding from published Link Out price labels
 * and descriptions. Cards should show price / "Enquire for price" / "Get tickets",
 * not "Book on Eventbrite".
 *
 * Usage:
 *   node scripts/scrub-eventbrite-branding-from-listings.js
 *   node scripts/scrub-eventbrite-branding-from-listings.js --apply
 */
require('dotenv').config({ path: 'local.env' });
require('dotenv').config({ path: '.env.local' });

const { getSupabaseAdmin } = require('../api/_lib/supabase');
const { normalizeExternalPriceLabel } = require('../api/_lib/connected-booking-util');

const APPLY = process.argv.includes('--apply');
const PAGE = 500;

function scrubDescription(raw) {
  let text = String(raw || '');
  if (!text) return text;

  const replacements = [
    [/Booking on Eventbrite is essential\.?/gi, 'Online booking is essential.'],
    [/Register interest on Eventbrite\.?/gi, 'Register interest online.'],
    [/Register (free )?on Eventbrite\.?/gi, 'Register $1online.'],
    [/reserve your spot via Eventbrite\.?/gi, 'reserve your spot online.'],
    [/Free to (attend|book)[ —\-]*book via Eventbrite\.?/gi, 'Free to $1 — book online.'],
    [/Free to book (via|on) Eventbrite\.?/gi, 'Free to book online.'],
    [/Book free (via|on) Eventbrite\.?/gi, 'Book free online.'],
    [/free to book on Eventbrite/gi, 'free to book online'],
    [/Book via Eventbrite\s*\/\s*GAMBICA\.?/gi, 'Book online via GAMBICA.'],
    [/Book via Eventbrite\s*\/\s*skiptonbusiness\.co\.uk\.?/gi, 'Book online via skiptonbusiness.co.uk.'],
    [/Book via Eventbrite\s*\/\s*propertyandpoppadoms\.co\.uk\.?/gi, 'Book online via propertyandpoppadoms.co.uk.'],
    [/Book via Eventbrite\s*\(([^)]+)\)\.?/gi, 'Book online ($1).'],
    [/Book via Eventbrite\.?/gi, 'Book online.'],
    [/Book (free )?on Eventbrite\.?/gi, 'Book $1online.'],
    [/book via Eventbrite\.?/gi, 'book online.'],
    [/Enquire on Eventbrite\.?/gi, 'Enquire online.'],
    [/Tickets from £([\d,.]+) via Eventbrite\.?/gi, 'Tickets from £$1 online.'],
    [/Tickets via Eventbrite\.?/gi, 'Tickets available online.'],
    [/Tickets from about £([\d,.]+)(\s*\+\s*VAT)? on Eventbrite\.?/gi, 'Tickets from about £$1$2.'],
    [/Tickets typically from about £([\d,.]+) on Eventbrite\.?/gi, 'Tickets typically from about £$1.'],
    [/Tickets from about £([\d,.]+) on Eventbrite\.?/gi, 'Tickets from about £$1.'],
    [/venue confirmed on Eventbrite/gi, 'venue confirmed when you book'],
    [/linked on Eventbrite/gi, 'linked when you book'],
    [/check Eventbrite or contact/gi, 'check the booking page or contact'],
    [/Small Eventbrite booking fee/gi, 'Small online booking fee'],
    [/all Eventbrite booking fees/gi, 'all booking fees'],
    [/and Eventbrite fees/gi, 'and booking fees'],
    [/\+\s*Eventbrite fees/gi, '+ booking fees'],
    [/the public Eventbrite ticket/gi, 'the public ticket'],
    [/via the chapter\s*\/\s*Eventbrite/gi, 'via the chapter booking page'],
    [/(Book|Details|Reserve|Tickets?)\s*\/\s*(details|reserve)?\s*:?\s*https?:\/\/(?:www\.)?eventbrite\.(?:co\.uk|com)\/[^\s)]+/gi, 'Book online'],
    [/https?:\/\/(?:www\.)?eventbrite\.(?:co\.uk|com)\/[^\s)]+/gi, ''],
    [/\s+on Eventbrite(?=[.\s,]|$)/gi, ' online'],
    [/\s+via Eventbrite(?=[.\s,]|$)/gi, ' online'],
    [/\bEventbrite\b/gi, ''],
  ];

  for (const [re, to] of replacements) {
    text = text.replace(re, to);
  }

  // Clean doubled spaces / awkward "Book  online"
  text = text.replace(/\bBook\s+online\b/gi, 'Book online');
  text = text.replace(/\bbook\s+online\b/gi, 'book online');
  text = text.replace(/[ \t]{2,}/g, ' ');
  text = text.replace(/ \n/g, '\n');
  text = text.replace(/\.\s*\./g, '.');
  return text.trim();
}

function labelNeedsUpdate(raw) {
  const next = normalizeExternalPriceLabel(raw);
  return next && next !== String(raw || '').trim();
}

function descriptionNeedsUpdate(raw) {
  const next = scrubDescription(raw);
  return next !== String(raw || '').trim();
}

async function fetchAll(sb) {
  const rows = [];
  let from = 0;
  for (;;) {
    const { data, error } = await sb
      .from('events')
      .select('id,title,status,external_price_label,description')
      .eq('status', 'published')
      .or(
        [
          'external_price_label.ilike.%Eventbrite%',
          'external_price_label.ilike.%Ticket Tailor%',
          'description.ilike.%Eventbrite%',
        ].join(',')
      )
      .range(from, from + PAGE - 1);
    if (error) throw error;
    if (!data || !data.length) break;
    rows.push(...data);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return rows;
}

async function main() {
  const sb = getSupabaseAdmin();
  const rows = await fetchAll(sb);
  let labelUpdates = 0;
  let descUpdates = 0;
  let skipped = 0;

  console.log(APPLY ? 'APPLY' : 'DRY-RUN', 'candidates', rows.length);

  for (const row of rows) {
    const patch = {};
    if (labelNeedsUpdate(row.external_price_label)) {
      patch.external_price_label = normalizeExternalPriceLabel(row.external_price_label);
      labelUpdates += 1;
    }
    if (descriptionNeedsUpdate(row.description)) {
      patch.description = scrubDescription(row.description);
      descUpdates += 1;
    }
    if (!Object.keys(patch).length) {
      skipped += 1;
      continue;
    }
    if (!APPLY) {
      if (patch.external_price_label) {
        console.log('LABEL', row.title, '→', patch.external_price_label);
      }
      if (patch.description) {
        const before = String(row.description || '');
        const after = patch.description;
        const idx = before.toLowerCase().indexOf('eventbrite');
        console.log(
          'DESC',
          row.title,
          '|',
          before.slice(Math.max(0, idx - 30), idx + 40).replace(/\s+/g, ' '),
          '→',
          after.slice(Math.max(0, after.toLowerCase().indexOf('online') - 20), after.toLowerCase().indexOf('online') + 40).replace(/\s+/g, ' ')
        );
      }
      continue;
    }
    const { error } = await sb.from('events').update(patch).eq('id', row.id);
    if (error) throw error;
  }

  console.log({ labelUpdates, descUpdates, skipped, mode: APPLY ? 'applied' : 'dry-run' });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
