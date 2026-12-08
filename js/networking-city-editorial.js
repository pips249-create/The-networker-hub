/**
 * Client mirror of api/_lib/networking-city-editorial.js (Manchester first).
 * Fills scene / organisers / hubs when SSR did not already paint them.
 */
(function (global) {
  var CITY_EDITORIAL = {
    manchester: {
      scene:
        'Manchester’s business scene runs from tech and digital teams around MediaCityUK and Spinningfields to property, finance and creative agencies across the Northern Quarter and Deansgate. Some people want a structured weekly referral room. Others want an after-work drink with no pitch. The right format matters more than the postcode.',
      organisersHeading: 'Organisers who meet in Manchester',
      hubsHeading: 'Where groups meet',
      organisers: [
        {
          name: 'Greater Manchester Chamber of Commerce',
          slug: 'greater-manchester-chamber-of-commerce',
          blurb:
            'The region’s largest independent business membership body. Leaders’ lunches, women’s network sessions, clinics and member events across Manchester.',
        },
        {
          name: 'BNI Spinningfields (Manchester - Mid Morning)',
          slug: 'bni-spinningfields-manchester-mid-morning',
          blurb:
            'Weekly mid-morning referral chapter in Spinningfields. Structured visitor meetings for local businesses that want consistent B2B introductions.',
        },
        {
          name: 'Institute of Directors - North West',
          slug: 'institute-of-directors-north-west',
          blurb:
            'Director-level networking and events for Greater Manchester and the wider North West — festive socials, city mixers and members’ sessions.',
        },
        {
          name: 'Ladies in Business',
          slug: 'ladies-in-business',
          blurb:
            'A Manchester community for women in business — entrepreneurs and professionals — with social and business sessions, including padel networking.',
        },
        {
          name: 'Pro 5 Networking Manchester',
          slug: 'pro-5-networking-manchester',
          blurb:
            'Golf-led business networking for founders, directors and senior decision-makers meeting in the Manchester area.',
        },
      ],
      hubs: [
        { name: 'Deansgate', blurb: 'Hotel breakfasts and centre-of-town rooms.' },
        {
          name: 'Spinningfields',
          blurb: 'Lunch forums, referral chapters and professional services.',
        },
        { name: 'Northern Quarter', blurb: 'Creative open nights and coworking mixers.' },
        {
          name: 'Salford Quays / MediaCityUK',
          blurb: 'Tech, digital and founder rooms.',
        },
      ],
    },
    glasgow: {
      scene:
        'Glasgow’s calendar runs from Merchant City and the city centre to Finnieston, the West End and rooms along the Clyde (including the SEC). Weekly referral chapters sit next to founder coffees, chamber lunches and FSB mixers. Pick the format first — structured breakfast, open mixer, or sector room — then the neighbourhood.',
      organisersHeading: 'Organisers who meet in Glasgow',
      hubsHeading: 'Where groups meet',
      organisers: [
        {
          name: 'Chamber of Commerce — Glasgow',
          slug: 'chamber-of-trade-glasgow',
          blurb:
            'Independent membership body for Glasgow business. Lunches, forums and member sessions across the city.',
        },
        {
          name: 'Founders Coffee Club Glasgow',
          slug: 'founders-coffee-club-glasgow',
          blurb:
            'Monthly coffee meetup for founders, freelancers and small business owners — conversation-led, not pitch-heavy.',
        },
        {
          name: 'BNI Nexus Glasgow',
          slug: 'bni-nexus-glasgow',
          blurb:
            'Weekly BNI chapter in Bellahouston. Structured visitor mornings for local owners exchanging referrals.',
        },
        {
          name: 'Scottish Women in Business (SWIB)',
          slug: 'scottish-women-in-business-swib',
          blurb:
            'Scotland’s network for women in business — Glasgow socials, festive parties and collaborative sessions.',
        },
        {
          name: 'Glasgow Business Club',
          slug: 'glasgow-business-club',
          blurb:
            'Established Glasgow network with speaker lunches and guest-friendly sessions in city venues.',
        },
        {
          name: 'FSB Scotland',
          slug: 'fsb-federation-of-small-businesses-scotland',
          blurb:
            'Federation of Small Businesses Connect sessions in Glasgow and across Scotland for owners and the self-employed.',
        },
      ],
      hubs: [
        {
          name: 'Merchant City / city centre',
          blurb: 'Breakfast chapters, chamber lunches and after-work mixers.',
        },
        {
          name: 'Finnieston / West End',
          blurb: 'Founder coffees and evening rooms west of the centre.',
        },
        {
          name: 'Clyde / SEC',
          blurb: 'Larger conferences, exhibitions and waterfront networking.',
        },
        {
          name: 'Southside / Bellahouston',
          blurb: 'Weekly referral chapters and local owner breakfasts.',
        },
      ],
    },
  };

  function getCityEditorial(slug) {
    return CITY_EDITORIAL[String(slug || '').trim().toLowerCase()] || null;
  }

  function monthListingsHeading(date) {
    var d = date instanceof Date ? date : new Date();
    try {
      return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(d);
    } catch (e) {
      return String(d.getFullYear());
    }
  }

  function initials(name) {
    var parts = String(name || '')
      .replace(/[()–—-].*$/, '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }

  function setText(el, text) {
    if (el) el.textContent = text;
  }

  function renderScene(editorial) {
    var section = document.getElementById('networking-region-scene');
    if (!section || !editorial || !editorial.scene) return;
    if (section.getAttribute('data-hub-ssr-editorial') === '1') {
      section.hidden = false;
      return;
    }
    section.innerHTML = '';
    var p = document.createElement('p');
    p.className = 'networking-region-scene-copy';
    p.textContent = editorial.scene;
    section.appendChild(p);
    section.hidden = false;
  }

  function renderOrganisers(editorial) {
    var section = document.getElementById('networking-region-organisers');
    var list = document.getElementById('networking-region-org-list');
    var heading = document.getElementById('networking-region-organisers-heading');
    if (!section || !editorial || !editorial.organisers || !editorial.organisers.length) return;
    if (section.getAttribute('data-hub-ssr-editorial') === '1') {
      section.hidden = false;
      return;
    }
    if (!list) return;
    setText(heading, editorial.organisersHeading || 'Organisers');
    list.textContent = '';
    editorial.organisers.forEach(function (org) {
      var article = document.createElement('article');
      article.className = 'networking-region-org-card';

      var media = document.createElement('a');
      media.className = 'networking-region-org-media';
      media.href = '/organisers/' + encodeURIComponent(org.slug);
      var fallback = document.createElement('span');
      fallback.className = 'networking-region-org-fallback';
      fallback.setAttribute('aria-hidden', 'true');
      fallback.textContent = initials(org.name);
      media.appendChild(fallback);

      var body = document.createElement('div');
      body.className = 'networking-region-org-body';
      var name = document.createElement('h3');
      name.className = 'networking-region-org-name';
      var nameLink = document.createElement('a');
      nameLink.href = '/organisers/' + encodeURIComponent(org.slug);
      nameLink.textContent = org.name;
      name.appendChild(nameLink);
      var blurb = document.createElement('p');
      blurb.className = 'networking-region-org-blurb';
      blurb.textContent = org.blurb;
      body.appendChild(name);
      body.appendChild(blurb);

      article.appendChild(media);
      article.appendChild(body);
      list.appendChild(article);
    });
    section.hidden = false;
  }

  function renderHubs(editorial) {
    var section = document.getElementById('networking-region-hubs');
    var list = document.getElementById('networking-region-hub-list');
    var heading = document.getElementById('networking-region-hubs-heading');
    if (!section || !editorial || !editorial.hubs || !editorial.hubs.length) return;
    if (section.getAttribute('data-hub-ssr-editorial') === '1') {
      section.hidden = false;
      return;
    }
    if (!list) return;
    setText(heading, editorial.hubsHeading || 'Where groups meet');
    list.textContent = '';
    editorial.hubs.forEach(function (hub) {
      var li = document.createElement('li');
      li.className = 'networking-region-hub-item';
      var strong = document.createElement('strong');
      strong.className = 'networking-region-hub-name';
      strong.textContent = hub.name;
      var span = document.createElement('span');
      span.className = 'networking-region-hub-blurb';
      span.textContent = hub.blurb;
      li.appendChild(strong);
      li.appendChild(span);
      list.appendChild(li);
    });
    section.hidden = false;
  }

  function applyListingsHeading(slug) {
    if (!getCityEditorial(slug)) return;
    var heading = document.getElementById('all-heading');
    if (!heading) return;
    heading.textContent = monthListingsHeading(new Date());
  }

  function mountCityEditorial(slug) {
    var editorial = getCityEditorial(slug);
    if (!editorial) {
      var scene = document.getElementById('networking-region-scene');
      var orgs = document.getElementById('networking-region-organisers');
      var hubs = document.getElementById('networking-region-hubs');
      if (scene && scene.getAttribute('data-hub-ssr-editorial') !== '1') scene.hidden = true;
      if (orgs && orgs.getAttribute('data-hub-ssr-editorial') !== '1') orgs.hidden = true;
      if (hubs && hubs.getAttribute('data-hub-ssr-editorial') !== '1') hubs.hidden = true;
      return;
    }
    applyListingsHeading(slug);
    renderScene(editorial);
    renderOrganisers(editorial);
    renderHubs(editorial);
  }

  global.HUB_getCityEditorial = getCityEditorial;
  global.HUB_monthListingsHeading = monthListingsHeading;
  global.HUB_mountCityEditorial = mountCityEditorial;
})(typeof window !== 'undefined' ? window : globalThis);
