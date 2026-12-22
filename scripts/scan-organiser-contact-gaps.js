#!/usr/bin/env node
/**
 * Find published organisers missing contact email or logo, and scrape their
 * websites (home + /contact) for candidate emails and logo images.
 *
 *   node scripts/scan-organiser-contact-gaps.js > /tmp/org-gap-candidates.json
 */
require('dotenv').config({ path: 'local.env' });
require('dotenv').config({ path: '.env.local' });

const { getSupabaseAdmin } = require('../api/_lib/supabase');

const PLATFORM_HOST = /eventbrite\.|meetup\.com|facebook\.com|linkedin\.com|tickettailor\.|lu\.ma|bni\.com$|bni\.co\.uk$/i;
const JUNK_EMAIL =
  /(example\.|sentry|wixpress|schema\.org|\.png|\.jpg|\.jpeg|\.gif|\.webp|\.svg|\.css|\.js|noreply|no-reply|donotreply|cloudflare|godaddy|domain\.com|email\.com|yourdomain|@sentry|@2x)/i;

async function fetchText(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh) NetworkerHub/1.0', Accept: 'text/html' },
    });
    if (!res.ok) return { html: '', finalUrl: url };
    return { html: (await res.text()).slice(0, 1500000), finalUrl: res.url || url };
  } catch {
    return { html: '', finalUrl: url };
  } finally {
    clearTimeout(t);
  }
}

function absUrl(base, u) {
  if (!u) return '';
  u = u.replace(/&amp;/g, '&').trim();
  if (/^data:/i.test(u)) return '';
  try {
    return new URL(u, base).toString();
  } catch {
    return '';
  }
}

function extract(html, base) {
  const host = (() => {
    try {
      return new URL(base).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  })();
  const mailtos = [...html.matchAll(/mailto:([^"'?\s>]+)/gi)].map((m) => decodeURIComponent(m[1]));
  const plain = html.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
  const emails = [...new Set([...mailtos, ...plain].map((e) => e.toLowerCase().trim()))].filter(
    (e) => !JUNK_EMAIL.test(e) && e.length < 80
  );
  // Prefer emails on the organiser's own domain.
  emails.sort((a, b) => (b.endsWith(host) ? 1 : 0) - (a.endsWith(host) ? 1 : 0));

  const logos = [];
  for (const m of html.matchAll(/<img[^>]+>/gi)) {
    const tag = m[0];
    if (!/logo/i.test(tag)) continue;
    const src = (tag.match(/\s(?:data-src|src)=["']([^"']+)["']/i) || [])[1];
    const abs = absUrl(base, src);
    if (abs && !/sponsor|partner|client|footer-badge/i.test(tag)) logos.push(abs);
  }
  const og =
    (html.match(/property=["']og:image["'][^>]*content=["']([^"']+)/i) ||
      html.match(/content=["']([^"']+)["'][^>]*property=["']og:image["']/i) ||
      [])[1];
  const touch = (html.match(/rel=["']apple-touch-icon[^"']*["'][^>]*href=["']([^"']+)/i) || [])[1];
  return {
    emails: emails.slice(0, 6),
    logos: [...new Set(logos)].slice(0, 4),
    og: absUrl(base, og),
    touchIcon: absUrl(base, touch),
  };
}

async function main() {
  const sb = getSupabaseAdmin();
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb
      .from('organisers')
      .select('id,name,website,contact_email,email,photo_url')
      .eq('listing_status', 'published')
      .range(from, from + 999);
    if (error) throw error;
    all.push(...data);
    if (data.length < 1000) break;
  }
  const missing = all.filter((o) => !(o.contact_email || o.email) || !o.photo_url);
  const results = [];
  const queue = missing.slice();
  async function worker() {
    while (queue.length) {
      const o = queue.shift();
      const row = {
        id: o.id,
        name: o.name,
        website: o.website || '',
        hasEmail: Boolean(o.contact_email || o.email),
        hasLogo: Boolean(o.photo_url),
        emails: [],
        logos: [],
        og: '',
        touchIcon: '',
      };
      let host = '';
      try {
        host = new URL(o.website).hostname;
      } catch {
        /* no site */
      }
      if (host && !PLATFORM_HOST.test(host)) {
        const home = await fetchText(o.website);
        const a = extract(home.html, home.finalUrl);
        let b = { emails: [], logos: [] };
        if (!a.emails.length) {
          const origin = new URL(home.finalUrl).origin;
          for (const p of ['/contact', '/contact-us', '/contact/']) {
            const c = await fetchText(origin + p);
            b = extract(c.html, c.finalUrl);
            if (b.emails.length) break;
          }
        }
        row.emails = [...new Set([...a.emails, ...b.emails])].slice(0, 6);
        row.logos = [...new Set([...a.logos, ...(b.logos || [])])].slice(0, 4);
        row.og = a.og;
        row.touchIcon = a.touchIcon;
      }
      results.push(row);
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  results.sort((x, y) => x.name.localeCompare(y.name));
  process.stdout.write(JSON.stringify(results, null, 1));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
