/**
 * Enhances the shared events directory when served at /networking/industry/:slug.
 * The allow-list mirrors api/_lib/networking-niches.js.
 */
(function () {
  var NICHES = {
    property: { nicheId: 'property', name: 'Property', heading: 'Property networking events', kicker: 'Your property community' },
    construction: { nicheId: 'construction', name: 'Construction', heading: 'Construction networking events', kicker: 'Your construction community' },
    women: { nicheId: 'women-only', name: "Women's", heading: "Women's networking events", kicker: 'Your women in business community' },
    'sports-golf': { nicheId: 'sports-golf', name: 'Sports & golf', heading: 'Sports & golf networking events', kicker: 'Network on the course and in the stands' },
    marketing: { nicheId: 'marketing', name: 'Marketing', heading: 'Marketing networking events', kicker: 'Your marketing community' },
  };
  window.HUB_NETWORKING_NICHES = NICHES;

  var match = String(window.location.pathname || '').match(/^\/networking\/industry\/([^/]+)\/?$/);
  if (!match) return;

  var slug;
  try {
    slug = decodeURIComponent(match[1]).toLowerCase();
  } catch (e) {
    return;
  }
  var niche = NICHES[slug];
  if (!niche) return;

  window.hubNicheLanding = {
    slug: slug,
    nicheId: niche.nicheId,
    name: niche.name,
    heading: niche.heading,
  };
  document.body.classList.add('networking-region-page', 'networking-niche-page');
  document.body.setAttribute('data-niche', slug);

  function byId(id) {
    return document.getElementById(id);
  }

  function setText(id, text) {
    var el = byId(id);
    if (el) el.textContent = text;
  }

  setText('events-hero-badge', 'UK industry networking directory');
  var heading = byId('events-hero-heading');
  if (heading) {
    heading.innerHTML = '<span class="accent"></span> networking events';
    heading.querySelector('.accent').textContent = niche.name;
  }
  var lede = byId('events-hero-lede');
  if (lede) {
    lede.innerHTML =
      'Discover upcoming ' +
      niche.heading.toLowerCase().replace(/&/g, '&amp;') +
      ' across the UK.<br>Filter by online/in person, date, location and price.';
  }

  var intro = byId('networking-region-intro');
  if (intro) {
    intro.hidden = false;
    intro.setAttribute('data-niche', slug);
    var kicker = intro.querySelector('.networking-region-kicker');
    if (kicker) kicker.textContent = niche.kicker;
  }
  var introHeading = byId('networking-region-intro-heading');
  if (introHeading) {
    introHeading.innerHTML = '<span class="networking-region-name-accent"></span> networking across the UK';
    introHeading.querySelector('.networking-region-name-accent').textContent = niche.name;
  }
  var introCopy = byId('networking-region-intro-copy');
  if (introCopy && !introCopy.getAttribute('data-hub-ssr-answer')) {
    introCopy.textContent =
      'Browse upcoming ' +
      niche.heading.toLowerCase() +
      ' across the UK. Filter by location, date and price, then book with the organiser.';
  }

  var faq = byId('networking-region-faq');
  if (faq) faq.hidden = !faq.getAttribute('data-hub-ssr-faq');

  var landmark = byId('networking-region-skyline');
  if (landmark) landmark.hidden = true;

  var organiserLink = byId('networking-region-organiser-link');
  if (organiserLink) organiserLink.hidden = false;

  var related = byId('networking-region-county-link');
  if (related) {
    var links = Object.keys(NICHES)
      .filter(function (key) {
        return key !== slug;
      })
      .map(function (key) {
        return '<a href="/networking/industry/' + key + '">' + NICHES[key].name.replace(/&/g, '&amp;') + '</a>';
      });
    related.innerHTML = 'More industry networking: ' + links.join(', ') + '.';
    related.hidden = false;
  }

  var partnerShell = byId('networking-region-city-partner');
  var partnerSlot = 'networking_niche_partner_' + slug;
  if (partnerShell && window.CmsAdBlocks && window.CmsAdBlocks.mountCityPartnerSlot) {
    window.CmsAdBlocks.mountCityPartnerSlot(partnerShell, partnerSlot);
  }
})();
