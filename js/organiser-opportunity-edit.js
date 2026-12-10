/**
 * Business opportunity listing editor.
 */
(function () {
  const params = new URLSearchParams(location.search);
  // Mutable: dual image upload may create the row on the first request, then
  // fail on the cover — keep the id so retry PATCHes instead of duplicating.
  let editId = params.get('id') || '';
  const checkoutCancelled = params.get('checkout') === 'cancelled';
  const checkoutStart = params.get('checkout') === 'start';
  const justSubmitted = params.get('submitted') === '1';
  const isEmbedDrawer = params.get('embed') === '1' || window.self !== window.top;

  function adoptOpportunityEditId(opportunityId) {
    const id = String(opportunityId || '').trim();
    if (!id || editId === id) return;
    editId = id;
    try {
      const next = new URLSearchParams(location.search);
      next.set('id', id);
      const query = next.toString();
      history.replaceState({}, '', location.pathname + (query ? '?' + query : ''));
    } catch (_err) {
      /* ignore */
    }
  }

  if (isEmbedDrawer) {
    document.documentElement.classList.add('ee-embed-drawer-root');
    if (document.body) document.body.classList.add('ee-embed-drawer');
  }

  let photoFile = null;
  let logoFile = null;
  let currentOpportunity = null;
  let oeFormBaseline = '';
  let oeFormDirty = false;
  let oeSkipUnloadGuard = false;
  let openDaysBound = false;

  const LISTING_MONTHLY_EX_VAT = 25;
  const LISTING_VAT_RATE = 0.2;
  const PAY_STRIPE_BUTTON_HTML =
    '<span class="oe-pay-stripe-label">Pay with <img src="../assets/stripe-wordmark.png" alt="Stripe" width="56" height="24" decoding="async"></span>';

  function setPayStripeButtonLoading(loading) {
    const payStripeBtn = document.getElementById('oe-pay-stripe');
    if (!payStripeBtn) return;
    if (loading) {
      payStripeBtn.disabled = true;
      payStripeBtn.textContent = 'Opening secure checkout…';
      return;
    }
    payStripeBtn.disabled = false;
    payStripeBtn.innerHTML = PAY_STRIPE_BUTTON_HTML;
  }

  const OPPORTUNITY_TYPES = [
    'franchise',
    'partnership',
    'affiliate',
    'networking',
    'network-marketing',
    'business-opportunity',
    'distributorship',
  ];

  /** Legacy type — kept for load/display only; new listings use Commitment instead. */
  const LEGACY_SIDE_HUSTLE_TYPE = 'side-hustle';
  const SIDE_HUSTLE_COMMITMENT = 'Side hustle — few hours a week';

  const CAPITAL_TYPES = ['franchise', 'distributorship', 'business-opportunity', 'network-marketing', 'partnership'];

  const AFFILIATE_TYPE = 'affiliate';

  /** Types that must never appear together on one listing (last tick wins). */
  const TYPE_INCOMPATIBLE = {
    franchise: ['network-marketing'],
    networking: ['network-marketing'],
    'network-marketing': ['franchise', 'networking'],
  };

  const TYPE_LABELS = {
    franchise: 'Franchise',
    'side-hustle': 'Side hustle',
    partnership: 'Partnership',
    affiliate: 'Affiliate',
    networking: 'Networking / Ambassador',
    'network-marketing': 'Network marketing',
    'business-opportunity': 'Business opportunity',
    distributorship: 'Distributorship',
  };

  const TYPE_CATEGORY_HINTS = {
    franchise: 'retail',
    networking: 'networking',
    'network-marketing': 'network-marketing',
  };

  const MAX_CATEGORIES = 2;

  const CATEGORY_LABELS = {
    cleaning: 'Cleaning',
    'home-services': 'Home services & trades',
    food: 'Food & Drink',
    retail: 'Retail & E-commerce',
    tech: 'Tech & Digital',
    health: 'Health & Fitness',
    medical: 'Medical & clinical',
    beauty: 'Beauty & Wellness',
    property: 'Property',
    automotive: 'Automotive',
    education: 'Education & Coaching',
    childcare: 'Childcare & Family',
    care: 'Care & support',
    finance: 'Finance, legal & admin',
    recruitment: 'Recruitment & staffing',
    pets: 'Pets & Animals',
    leisure: 'Leisure, travel & hospitality',
    networking: 'Networking',
    'network-marketing': 'Network marketing',
    mlm: 'Network marketing', // legacy slug — normalised on load/save
    general: 'Other',
  };

  const OE_STEP_ORDER = ['details', 'host', 'meta', 'photo', 'submit'];

  let oeStepsConfirmed = {
    details: false,
    host: false,
    meta: false,
    photo: false,
  };
  let oeFlowRevealAll = false;

  const LISTING_REGION_BROAD = [
    { slug: 'uk-wide', label: 'UK-wide' },
    { slug: 'england', label: 'England' },
    { slug: 'scotland', label: 'Scotland' },
    { slug: 'wales', label: 'Wales' },
    { slug: 'northern-ireland', label: 'Northern Ireland' },
    { slug: 'remote', label: 'Remote / Online' },
    { slug: 'london', label: 'London (all areas)' },
  ];

  const LISTING_REGION_BROAD_SLUGS = new Set(
    LISTING_REGION_BROAD.map(function (row) {
      return row.slug;
    })
  );

  const LISTING_REGION_SPECIFIC_VALUE = '__specific__';

  const LISTING_REGION_GROUPS = [
    {
      label: 'Nationwide',
      regions: [
        { slug: 'uk-wide', label: 'UK-wide' },
        { slug: 'england', label: 'England' },
        { slug: 'scotland', label: 'Scotland' },
        { slug: 'wales', label: 'Wales' },
        { slug: 'northern-ireland', label: 'Northern Ireland' },
        { slug: 'remote', label: 'Remote / Online' },
      ],
    },
    {
      label: 'Counties',
      regions: [
        { slug: 'berkshire', label: 'Berkshire' },
        { slug: 'buckinghamshire', label: 'Buckinghamshire' },
        { slug: 'cambridgeshire', label: 'Cambridgeshire' },
        { slug: 'cheshire', label: 'Cheshire' },
        { slug: 'devon', label: 'Devon' },
        { slug: 'dorset', label: 'Dorset' },
        { slug: 'essex', label: 'Essex' },
        { slug: 'hampshire', label: 'Hampshire' },
        { slug: 'hertfordshire', label: 'Hertfordshire' },
        { slug: 'kent', label: 'Kent' },
        { slug: 'lancashire', label: 'Lancashire' },
        { slug: 'norfolk', label: 'Norfolk' },
        { slug: 'oxfordshire', label: 'Oxfordshire' },
        { slug: 'shropshire', label: 'Shropshire' },
        { slug: 'staffordshire', label: 'Staffordshire' },
        { slug: 'suffolk', label: 'Suffolk' },
        { slug: 'surrey', label: 'Surrey' },
        { slug: 'sussex', label: 'Sussex' },
        { slug: 'warwickshire', label: 'Warwickshire' },
        { slug: 'yorkshire', label: 'Yorkshire' },
      ],
    },
    {
      label: 'Wider regions',
      regions: [
        { slug: 'north-west', label: 'North West England' },
        { slug: 'north-east', label: 'North East England' },
        { slug: 'east-midlands', label: 'East Midlands' },
        { slug: 'west-midlands', label: 'West Midlands' },
        { slug: 'east-of-england', label: 'East of England' },
        { slug: 'south-east', label: 'South East England' },
        { slug: 'south-west', label: 'South West England' },
      ],
    },
    {
      label: 'London',
      regions: [
        { slug: 'london', label: 'London (all areas)' },
        { slug: 'central-london', label: 'Central London' },
        { slug: 'north-london', label: 'North London' },
        { slug: 'south-london', label: 'South London' },
        { slug: 'east-london', label: 'East London' },
        { slug: 'west-london', label: 'West London' },
      ],
    },
    {
      label: 'Cities & towns',
      regions: [
        { slug: 'belfast', label: 'Belfast' },
        { slug: 'birmingham', label: 'Birmingham' },
        { slug: 'bournemouth', label: 'Bournemouth' },
        { slug: 'brighton', label: 'Brighton' },
        { slug: 'bristol', label: 'Bristol' },
        { slug: 'cambridge', label: 'Cambridge' },
        { slug: 'cardiff', label: 'Cardiff' },
        { slug: 'chester', label: 'Chester' },
        { slug: 'edinburgh', label: 'Edinburgh' },
        { slug: 'glasgow', label: 'Glasgow' },
        { slug: 'leeds', label: 'Leeds' },
        { slug: 'leicester', label: 'Leicester' },
        { slug: 'liverpool', label: 'Liverpool' },
        { slug: 'manchester', label: 'Manchester' },
        { slug: 'newcastle', label: 'Newcastle' },
        { slug: 'nottingham', label: 'Nottingham' },
        { slug: 'oxford', label: 'Oxford' },
        { slug: 'reading', label: 'Reading' },
        { slug: 'sheffield', label: 'Sheffield' },
        { slug: 'york', label: 'York' },
      ],
    },
  ];

  const LISTING_REGIONS = LISTING_REGION_GROUPS.reduce(function (acc, group) {
    return acc.concat(group.regions);
  }, []);

  const LISTING_REGION_LEGACY = {
    online: 'remote',
  };

  function listingRegionBySlug(slug) {
    let key = String(slug || '').trim().toLowerCase();
    if (LISTING_REGION_LEGACY[key]) key = LISTING_REGION_LEGACY[key];
    return LISTING_REGIONS.find((row) => row.slug === key) || null;
  }

  function getSelectedListingRegion() {
    const broadEl = document.getElementById('oe-region-broad');
    if (broadEl && broadEl.value && broadEl.value !== LISTING_REGION_SPECIFIC_VALUE) {
      return listingRegionBySlug(broadEl.value);
    }
    const slug = String(document.getElementById('oe-region')?.value || '').trim();
    return listingRegionBySlug(slug);
  }

  function formatListingLocation(region, detail) {
    const row = region || null;
    if (!row) return '';
    const extra = String(detail || '').trim();
    return extra ? row.label + ' — ' + extra : row.label;
  }

  function parseStoredListingLocation(stored, regionSlug) {
    let slugFromRow = String(regionSlug || '').trim().toLowerCase();
    if (slugFromRow === 'online') slugFromRow = 'remote';
    const text = String(stored || '').trim();
    if (slugFromRow && listingRegionBySlug(slugFromRow)) {
      const row = listingRegionBySlug(slugFromRow);
      if (text) {
        const norm = text.toLowerCase();
        const labelNorm = row.label.toLowerCase();
        if (norm.startsWith(labelNorm + ' — ') || norm.startsWith(labelNorm + ' - ')) {
          const sep = text.indexOf('—') >= 0 ? '—' : '-';
          return { slug: slugFromRow, detail: text.slice(text.indexOf(sep) + 1).trim() };
        }
      }
      return { slug: slugFromRow, detail: '' };
    }
    if (!text) return { slug: '', detail: '' };
    const norm = text.toLowerCase();
    if (/remote|online/.test(norm)) return { slug: 'remote', detail: '' };
    if (/uk.?wide|nationwide/.test(norm)) return { slug: 'uk-wide', detail: '' };
    if (/^england$/.test(norm)) return { slug: 'england', detail: '' };
    if (/^scotland$/.test(norm)) return { slug: 'scotland', detail: '' };
    if (/^wales$/.test(norm)) return { slug: 'wales', detail: '' };
    if (/northern ireland/.test(norm)) return { slug: 'northern-ireland', detail: '' };
    for (let i = 0; i < LISTING_REGIONS.length; i++) {
      const row = LISTING_REGIONS[i];
      const labelNorm = row.label.toLowerCase();
      if (norm === labelNorm || norm === row.slug) return { slug: row.slug, detail: '' };
      if (norm.startsWith(labelNorm + ' — ') || norm.startsWith(labelNorm + ' - ')) {
        return {
          slug: row.slug,
          detail: text.slice(text.indexOf('—') + 1).trim() || text.slice(text.indexOf('-') + 1).trim(),
        };
      }
      if (norm.includes(row.slug) || norm.includes(labelNorm.split(' ')[0])) {
        return { slug: row.slug, detail: '' };
      }
    }
    return { slug: '', detail: text };
  }

  function populateListingRegionBroadSelect() {
    const select = document.getElementById('oe-region-broad');
    if (!select || select.dataset.regionsPopulated === '1') return;
    LISTING_REGION_BROAD.forEach(function (row) {
      const opt = document.createElement('option');
      opt.value = row.slug;
      opt.textContent = row.label;
      select.appendChild(opt);
    });
    const specific = document.createElement('option');
    specific.value = LISTING_REGION_SPECIFIC_VALUE;
    specific.textContent = 'A specific city or county…';
    select.appendChild(specific);
    select.dataset.regionsPopulated = '1';
  }

  function populateListingRegionSelect() {
    const select = document.getElementById('oe-region');
    if (!select || select.dataset.regionsPopulated === '1') return;
    LISTING_REGION_GROUPS.forEach(function (group) {
      if (group.label === 'Nationwide') return;
      const optgroup = document.createElement('optgroup');
      optgroup.label = group.label;
      group.regions.forEach(function (row) {
        if (group.label === 'London' && row.slug === 'london') return;
        const opt = document.createElement('option');
        opt.value = row.slug;
        opt.textContent = row.label;
        optgroup.appendChild(opt);
      });
      if (optgroup.children.length) select.appendChild(optgroup);
    });
    select.dataset.regionsPopulated = '1';
  }

  function syncListingRegionPickers() {
    const broadEl = document.getElementById('oe-region-broad');
    const specificWrap = document.getElementById('oe-region-specific-wrap');
    const specificEl = document.getElementById('oe-region');
    if (!broadEl) return;
    const isSpecific = broadEl.value === LISTING_REGION_SPECIFIC_VALUE;
    if (specificWrap) specificWrap.hidden = !isSpecific;
    if (specificEl) {
      if (isSpecific) specificEl.setAttribute('required', 'required');
      else specificEl.removeAttribute('required');
    }
  }

  function setListingRegionSlug(slug) {
    const key = String(slug || '').trim().toLowerCase();
    const broadEl = document.getElementById('oe-region-broad');
    const specificEl = document.getElementById('oe-region');
    if (!broadEl) return;
    if (key && LISTING_REGION_BROAD_SLUGS.has(key)) {
      broadEl.value = key;
      if (specificEl) specificEl.value = '';
    } else if (key) {
      broadEl.value = LISTING_REGION_SPECIFIC_VALUE;
      populateListingRegionSelect();
      if (specificEl) specificEl.value = key;
    } else {
      broadEl.value = '';
      if (specificEl) specificEl.value = '';
    }
    syncListingRegionPickers();
  }

  function bindListingRegionPickers() {
    populateListingRegionBroadSelect();
    populateListingRegionSelect();
    const broadEl = document.getElementById('oe-region-broad');
    if (broadEl) {
      broadEl.addEventListener('change', function () {
        syncListingRegionPickers();
        if (broadEl.value !== LISTING_REGION_SPECIFIC_VALUE) {
          const specificEl = document.getElementById('oe-region');
          if (specificEl) specificEl.value = '';
        }
        document.getElementById('oe-location-field')?.classList.remove('is-invalid');
        refreshCompleteness();
      });
    }
    const specificEl = document.getElementById('oe-region');
    if (specificEl) {
      specificEl.addEventListener('change', function () {
        document.getElementById('oe-location-field')?.classList.remove('is-invalid');
        refreshCompleteness();
      });
    }
    syncListingRegionPickers();
  }

  function getSelectedTypes() {
    return Array.from(document.querySelectorAll('#oe-type-group input[name="oe-type"]:checked'))
      .map((input) => input.value.trim())
      .filter(Boolean);
  }

  function setSelectedTypes(types) {
    const selected = new Set((types || []).filter(Boolean));
    document.querySelectorAll('#oe-type-group input[name="oe-type"]').forEach((input) => {
      input.checked = selected.has(input.value);
    });
  }

  function getSelectedCategories() {
    return Array.from(document.querySelectorAll('#oe-category-group input[name="oe-category"]:checked'))
      .map((input) => normalizeCategoryId(input.value))
      .filter(Boolean)
      .slice(0, MAX_CATEGORIES);
  }

  function setSelectedCategories(categories) {
    const selected = (categories || [])
      .map(normalizeCategoryId)
      .filter(Boolean)
      .slice(0, MAX_CATEGORIES);
    const selectedSet = new Set(selected);
    document.querySelectorAll('#oe-category-group input[name="oe-category"]').forEach((input) => {
      input.checked = selectedSet.has(input.value);
    });
    syncCategoryLimitHint(false);
  }

  function normalizeCategoryId(raw) {
    const id = String(raw || '')
      .trim()
      .toLowerCase();
    if (!id) return '';
    if (id === 'mlm') return 'network-marketing';
    return id;
  }

  function categoriesFromOpportunity(opp) {
    const ordered = [];
    const seen = {};
    function add(raw) {
      const id = normalizeCategoryId(raw);
      if (!id || seen[id]) return;
      seen[id] = true;
      ordered.push(id);
    }
    if (Array.isArray(opp && opp.categories)) {
      opp.categories.forEach(add);
    }
    add(opp && opp.category);
    (opp && opp.tags ? opp.tags : []).forEach(function (tag) {
      const t = String(tag || '').trim();
      if (/^cat-/.test(t)) add(t.slice(4));
    });
    return ordered.slice(0, MAX_CATEGORIES);
  }

  function syncCategoryLimitHint(show) {
    const hint = document.getElementById('oe-category-limit-hint');
    if (hint) hint.hidden = !show;
  }

  function reconcileCategorySelection(changedInput) {
    if (!changedInput) return;
    if (!changedInput.checked) {
      syncCategoryLimitHint(false);
      return;
    }
    const checkedCount = document.querySelectorAll(
      '#oe-category-group input[name="oe-category"]:checked'
    ).length;
    if (checkedCount <= MAX_CATEGORIES) {
      syncCategoryLimitHint(false);
      return;
    }
    changedInput.checked = false;
    syncCategoryLimitHint(true);
  }

  function dropIncompatibleTypes(types) {
    const list = (types || []).filter(Boolean);
    if (list.length < 2) return list;
    const keep = [];
    list.forEach(function (type) {
      const blocked = TYPE_INCOMPATIBLE[type] || [];
      const conflicts = keep.some(function (kept) {
        return blocked.indexOf(kept) !== -1 || (TYPE_INCOMPATIBLE[kept] || []).indexOf(type) !== -1;
      });
      if (conflicts) {
        // Prefer the earlier (primary) type when loading legacy multi-selects.
        return;
      }
      keep.push(type);
    });
    return keep;
  }

  function normalizeExclusiveTypes(types) {
    let list = (types || []).filter(Boolean);
    if (list.indexOf(AFFILIATE_TYPE) !== -1) {
      if (list.length === 1) return list;
      const hasCapital = list.some((type) => CAPITAL_TYPES.indexOf(type) !== -1);
      if (hasCapital) list = list.filter((type) => type !== AFFILIATE_TYPE);
      else return [AFFILIATE_TYPE];
    }
    return dropIncompatibleTypes(list);
  }

  function uncheckTypes(typeIds) {
    const cleared = [];
    (typeIds || []).forEach(function (id) {
      const input = document.querySelector('#oe-type-group input[value="' + id + '"]');
      if (input && input.checked) {
        input.checked = false;
        cleared.push(id);
      }
    });
    return cleared;
  }

  function reconcileTypeSelection(changedInput) {
    if (!changedInput) return [];
    const value = changedInput.value;
    const nowChecked = changedInput.checked;
    if (value === AFFILIATE_TYPE && nowChecked) {
      const before = getSelectedTypes().filter(function (t) {
        return t !== AFFILIATE_TYPE;
      });
      setSelectedTypes([AFFILIATE_TYPE]);
      return before;
    }
    if (value !== AFFILIATE_TYPE && nowChecked) {
      const cleared = [];
      const affiliateInput = document.querySelector('#oe-type-group input[value="' + AFFILIATE_TYPE + '"]');
      if (affiliateInput && affiliateInput.checked) {
        affiliateInput.checked = false;
        cleared.push(AFFILIATE_TYPE);
      }
      return cleared.concat(uncheckTypes(TYPE_INCOMPATIBLE[value] || []));
    }
    return [];
  }

  function showClearedTypeConflictNote(keptType, clearedTypes) {
    const note = document.getElementById('oe-type-mode-note');
    if (!note || !clearedTypes || !clearedTypes.length) return;
    const modelConflict = clearedTypes.some(function (t) {
      return t === 'franchise' || t === 'networking' || t === 'network-marketing';
    });
    if (!modelConflict && clearedTypes.indexOf(AFFILIATE_TYPE) === -1) return;
    if (clearedTypes.indexOf(AFFILIATE_TYPE) !== -1 && keptType !== AFFILIATE_TYPE) {
      note.innerHTML =
        '<strong>Affiliate cannot combine with other types.</strong> Affiliate was cleared so your investment-style types stay selected.';
      note.className = 'oe-type-mode-note is-mixed';
      note.hidden = false;
      return;
    }
    if (keptType === AFFILIATE_TYPE) {
      note.innerHTML =
        '<strong>Affiliate listing.</strong> Other types were cleared — Affiliate is selected on its own.';
      note.className = 'oe-type-mode-note is-affiliate';
      note.hidden = false;
      return;
    }
    const labels = clearedTypes
      .filter(function (t) {
        return t !== AFFILIATE_TYPE;
      })
      .map(function (t) {
        return TYPE_LABELS[t] || t;
      })
      .join(', ');
    if (!labels) return;
    note.innerHTML =
      '<strong>Those types can&rsquo;t be combined.</strong> Cleared ' +
      labels +
      '. Network marketing stays separate from Franchise and Networking / Ambassador.';
    note.className = 'oe-type-mode-note is-mixed';
    note.hidden = false;
  }

  function isAffiliateStyleListing(types) {
    const list = types || getSelectedTypes();
    if (list.indexOf('affiliate') === -1) return false;
    return !list.some((type) => CAPITAL_TYPES.indexOf(type) !== -1);
  }

  function isDistributorshipListing(types) {
    const list = types || getSelectedTypes();
    return list.indexOf('distributorship') !== -1 && !isAffiliateStyleListing(list);
  }

  function coerceLegacyAffiliateTypes(types, meta) {
    const list = (types || []).slice();
    if (list.indexOf('affiliate') !== -1) return list;
    if (list.indexOf('partnership') === -1) return list;
    const capitalOthers = ['franchise', 'distributorship', 'business-opportunity', 'network-marketing'];
    if (list.some((type) => capitalOthers.indexOf(type) !== -1)) return list;
    if (!metaValue(meta, /^commission$/i)) return list;
    const investRaw = String(metaValue(meta, /^investment$/i) || '').trim();
    if (investRaw) {
      if (!/^(unlimited|n\/?a|tbc|tba|contact|enquire|varies|negotiable|on request)$/i.test(investRaw)) {
        const num = parseInt(investRaw.replace(/[^0-9]/g, ''), 10);
        if (!Number.isNaN(num) && num > 0) return list;
      }
    }
    return list.map((type) => (type === 'partnership' ? 'affiliate' : type));
  }

  function formatGbp(amount) {
    return '£' + amount.toFixed(2);
  }

  function updateListingPriceBreakdown() {
    const subtotal = LISTING_MONTHLY_EX_VAT;
    const vat = Math.round(subtotal * LISTING_VAT_RATE * 100) / 100;
    const total = subtotal + vat;
    const subtotalEl = document.getElementById('oe-price-subtotal');
    const vatEl = document.getElementById('oe-price-vat');
    const totalEl = document.getElementById('oe-price-total');
    if (subtotalEl) subtotalEl.textContent = formatGbp(subtotal);
    if (vatEl) vatEl.textContent = formatGbp(vat);
    if (totalEl) totalEl.textContent = formatGbp(total);
    return 1;
  }

  function syncAffiliateFormMode(options) {
    const types = getSelectedTypes();
    const affiliate = isAffiliateStyleListing(types);
    const distributorship = isDistributorshipListing(types);
    const wasAffiliate = syncAffiliateFormMode.lastAffiliate === true;
    const capitalWrap = document.getElementById('oe-fields-capital');
    const affiliateWrap = document.getElementById('oe-fields-affiliate');
    const distWrap = document.getElementById('oe-fields-distributorship');
    const investmentEl = document.getElementById('oe-investment');
    const commissionEl = document.getElementById('oe-commission');
    const promoteEl = document.getElementById('oe-promote');
    const suitsEl = document.getElementById('oe-suits');
    const investmentIncludesEl = document.getElementById('oe-investment-includes');
    const metaHeading = document.getElementById('oe-card-meta-heading');
    const metaLead = document.getElementById('oe-card-meta-lead');
    const investmentShortcuts = document.getElementById('oe-investment-shortcuts');
    const capitalModeHint = document.getElementById('oe-capital-mode-hint');
    const investmentLabel = document.getElementById('oe-investment-label');
    const investmentHint = document.getElementById('oe-investment-hint');
    const includesLabel = document.getElementById('oe-investment-includes-label');
    const includesHint = document.getElementById('oe-investment-includes-hint');
    const locationDetailLabel = document.getElementById('oe-location-detail-label');
    const locationDetailHint = document.getElementById('oe-location-detail-hint');
    const locationDetailEl = document.getElementById('oe-location-detail');
    const extraKeyEl = document.getElementById('oe-extra-key');
    const extraValEl = document.getElementById('oe-extra-val');
    if (capitalWrap) capitalWrap.hidden = affiliate;
    if (affiliateWrap) affiliateWrap.hidden = !affiliate;
    if (distWrap) distWrap.hidden = !distributorship;
    if (capitalModeHint) capitalModeHint.hidden = !distributorship;
    if (investmentShortcuts) investmentShortcuts.hidden = affiliate;
    if (investmentEl) {
      if (affiliate) investmentEl.removeAttribute('required');
      else investmentEl.setAttribute('required', 'required');
      investmentEl.placeholder = distributorship
        ? 'e.g. £2,500 opening stock + VAT, or £5,000 package'
        : 'e.g. £9,500 + VAT or £12,000 total';
    }
    if (investmentLabel) {
      investmentLabel.textContent = distributorship
        ? 'Startup cost / stock deposit'
        : 'Investment required';
    }
    if (investmentHint) {
      investmentHint.innerHTML = distributorship
        ? 'What someone pays to start as a distributor or reseller — stock deposit, territory fee, starter kit, or package total. Use <strong>+ VAT</strong> when tax is extra.'
        : 'Enter the figure you show to prospects. Use <strong>+ VAT</strong> if tax is extra, or write <strong>inc VAT</strong> / <strong>total package</strong> when that&apos;s clearer — e.g. <strong>£9,500 + VAT</strong> or <strong>£12,000 total</strong>. We don&apos;t add VAT automatically.';
    }
    if (includesLabel) {
      includesLabel.innerHTML = distributorship
        ? 'What&apos;s included in this startup cost? <span class="ee-optional">(optional)</span>'
        : 'What&apos;s included in this investment? <span class="ee-optional">(optional)</span>';
    }
    if (includesHint) {
      includesHint.textContent = distributorship
        ? 'One item per line — e.g. opening stock, samples, POS, training, exclusive territory rights. The Networker UK does not verify this breakdown.'
        : 'Help browsers trust your listing — one item per line (e.g. training, starter kit, insurance registration). The Networker UK does not verify this breakdown.';
    }
    if (investmentIncludesEl) {
      investmentIncludesEl.placeholder = distributorship
        ? 'Opening stock\nSamples / demo kit\nPOS materials\nTerritory rights\nTraining'
        : 'Training\nStarter kit\nInsurance registration\nMarketing materials';
    }
    if (locationDetailLabel) {
      locationDetailLabel.innerHTML = distributorship
        ? 'Territory detail <span class="ee-optional">(optional)</span>'
        : 'Specific area <span class="ee-optional">(optional)</span>';
    }
    if (locationDetailHint) {
      locationDetailHint.textContent = distributorship
        ? 'Which counties, postcodes, or channels they can cover — e.g. “North West exclusive” or “UK online only”.'
        : 'Add detail if needed — e.g. “North Manchester only” or “3 territories left”.';
    }
    if (locationDetailEl) {
      locationDetailEl.placeholder = distributorship
        ? 'e.g. North West exclusive, or leave blank for the whole region'
        : 'e.g. North Manchester, or leave blank for the whole region';
    }
    if (extraKeyEl) {
      extraKeyEl.placeholder = distributorship ? 'e.g. Territories available' : 'e.g. Territories left';
    }
    if (extraValEl) {
      extraValEl.placeholder = distributorship ? 'e.g. 4 regions left' : 'e.g. 6';
    }
    if (commissionEl) {
      if (affiliate) commissionEl.setAttribute('required', 'required');
      else commissionEl.removeAttribute('required');
    }
    if (promoteEl) {
      if (affiliate) promoteEl.setAttribute('required', 'required');
      else promoteEl.removeAttribute('required');
    }
    if (metaHeading) {
      metaHeading.textContent = affiliate
        ? 'Card highlights — affiliate'
        : distributorship
          ? 'Card highlights — distributorship'
          : 'Card highlights';
    }
    if (metaLead) {
      metaLead.textContent = affiliate
        ? 'Commission and what partners promote appear on your card — not franchise-style investment.'
        : distributorship
          ? 'Startup cost, territory, and stock terms appear on your listing card.'
          : 'Investment, region, and commitment appear in the meta row on your listing card.';
    }
    if (wasAffiliate !== affiliate) {
      if (affiliate) {
        if (investmentEl) investmentEl.value = '';
        if (investmentIncludesEl) investmentIncludesEl.value = '';
      } else {
        if (commissionEl) commissionEl.value = '';
        if (promoteEl) promoteEl.value = '';
        if (suitsEl) suitsEl.value = '';
      }
    }
    updateTypeModeNote(types, affiliate);
    updateFcaAttestVisibility();
    refreshCompleteness();
    syncAffiliateFormMode.lastAffiliate = affiliate;
  }

  function updateTypeModeNote(types, affiliateMode) {
    const note = document.getElementById('oe-type-mode-note');
    if (!note) return;
    const list = types || getSelectedTypes();
    if (!list.length) {
      note.hidden = true;
      note.textContent = '';
      note.className = 'oe-type-mode-note';
      return;
    }
    const hasAffiliate = list.indexOf('affiliate') !== -1;
    const hasCapital = list.some((type) => CAPITAL_TYPES.indexOf(type) !== -1);
    const affiliate = affiliateMode != null ? affiliateMode : isAffiliateStyleListing(list);
    const hasFranchise = list.indexOf('franchise') !== -1;
    const hasNetworking = list.indexOf('networking') !== -1;
    const hasNetworkMarketing = list.indexOf('network-marketing') !== -1;

    if (affiliate) {
      note.innerHTML =
        '<strong>Affiliate listing.</strong> Commission and what you promote go in <strong>Card highlights</strong> when that section appears — investment is not required.';
      note.className = 'oe-type-mode-note is-affiliate';
      note.hidden = false;
      return;
    }
    if (list.indexOf('distributorship') !== -1 && list.length === 1) {
      note.innerHTML =
        '<strong>Distributorship / reseller.</strong> Use Card highlights for startup cost, stock, and territory rights someone can take on — not for selling an existing distribution company.';
      note.className = 'oe-type-mode-note';
      note.hidden = false;
      return;
    }
    if (hasAffiliate && hasCapital) {
      note.innerHTML =
        '<strong>Affiliate cannot combine with other types.</strong> We kept your investment-style types — untick those if this is a pure affiliate programme.';
      note.className = 'oe-type-mode-note is-mixed';
      note.hidden = false;
      return;
    }
    if (hasNetworkMarketing && (hasFranchise || hasNetworking)) {
      note.innerHTML =
        '<strong>Those types can&rsquo;t be combined.</strong> Network marketing stays separate from Franchise and Networking / Ambassador.';
      note.className = 'oe-type-mode-note is-mixed';
      note.hidden = false;
      return;
    }
    if (list.length > 1) {
      note.textContent =
        'Multiple types selected — your listing appears under each filter. Make sure they all describe the same opportunity.';
      note.className = 'oe-type-mode-note';
      note.hidden = false;
      return;
    }
    note.hidden = true;
    note.textContent = '';
    note.className = 'oe-type-mode-note';
  }

  function listingHasStripeSubscription(opp) {
    return Boolean(
      String((opp && (opp.listingStripeSubscriptionId || opp.listing_stripe_subscription_id)) || '').trim()
    );
  }

  function listingPaymentPanelVisible() {
    const panel = document.getElementById('oe-listing-payment');
    const billing = document.getElementById('oe-listing-billing');
    if (!panel) return false;

    if (currentOpportunity && currentOpportunity.listingPaymentActive) {
      panel.hidden = true;
      syncListingBillingPanel(true);
      return false;
    }

    if (billing) billing.hidden = true;
    panel.hidden = false;
    const lead = document.getElementById('oe-listing-payment-lead');
    const note = document.getElementById('oe-actions-note');
    const payStripeBtn = document.getElementById('oe-pay-stripe');
    const approval = String(
      (currentOpportunity && currentOpportunity.approvalStatus) || ''
    ).trim();
    if (approval === 'Approved') {
      panel.classList.add('is-awaiting-payment');
      if (payStripeBtn) payStripeBtn.hidden = false;
      if (lead) {
        lead.innerHTML =
          'Your listing is <strong>approved</strong>. Pay via Stripe to start your <strong>monthly subscription of £25 + VAT</strong> (£30 total) — it goes live on the directory immediately. You can cancel any time from this page after you subscribe.';
      }
      if (note) {
        note.textContent =
          'Billed monthly via Stripe — cancel any time with Manage or cancel subscription on this page.';
      }
    } else {
      panel.classList.remove('is-awaiting-payment');
      if (payStripeBtn) payStripeBtn.hidden = true;
      if (isSubmittedAwaitingApproval(currentOpportunity)) {
        if (lead) {
          lead.innerHTML =
            'Your listing is <strong>awaiting approval</strong>. Change the fields you need, then choose <strong>Update submission</strong>. Everything else stays as it is. After we approve, start a <strong>monthly subscription of £25 + VAT</strong> (£30 total) and it goes live immediately.';
        }
        if (note) {
          note.textContent =
            'No charge until approved. Updates stay on this listing — you do not submit a new opportunity.';
        }
      } else {
        if (lead) {
          lead.innerHTML =
            'Review everything below, then submit for approval — no charge yet. After we approve it, start a <strong>monthly subscription of £25 + VAT</strong> (£30 total) and it goes live immediately. You can cancel any time from this page once subscribed.';
        }
        if (note) {
          note.textContent =
            'Review your listing, then submit for approval. You can still change it afterwards and update the same submission until we approve or deny.';
        }
      }
    }
    return true;
  }

  function listingShowsBillingPanel(opp) {
    if (!opp) return false;
    if (opp.listingPaymentActive) return true;
    return listingHasStripeSubscription(opp);
  }

  function syncListingBillingPanel(forceShow) {
    const billing = document.getElementById('oe-listing-billing');
    if (!billing) return;
    const active = Boolean(
      forceShow || listingShowsBillingPanel(currentOpportunity)
    );
    billing.hidden = !active;
    const stepHint = document.getElementById('oe-listing-billing-step-hint');
    if (stepHint) stepHint.hidden = !active;
    if (!active) return;

    const lead = document.getElementById('oe-listing-billing-lead');
    const expiry = document.getElementById('oe-listing-billing-expiry');
    const manageBtn = document.getElementById('oe-manage-listing-billing');
    const invoicesBtn = document.getElementById('oe-view-vat-invoices');
    const hasSub = listingHasStripeSubscription(currentOpportunity);

    if (lead) {
      lead.innerHTML = hasSub
        ? 'Your listing is billed <strong>£25/month + VAT</strong> (£30) via Stripe until you cancel. VAT invoices below are private to your organiser account (not on the public listing). Use Manage or cancel for card updates or cancellation.'
        : 'This listing was granted as a <strong>complimentary</strong> term (no Stripe charge). Your account statement below is kept here automatically — no VAT is due because no payment was taken.';
    }
    if (expiry) {
      const until = currentOpportunity && currentOpportunity.listingExpiresAt;
      if (until) {
        expiry.hidden = false;
        expiry.textContent =
          'Current period covers you until ' +
          new Date(until).toLocaleDateString('en-GB', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          }) +
          '.';
      } else {
        expiry.hidden = true;
        expiry.textContent = '';
      }
    }
    if (manageBtn) {
      manageBtn.hidden = !hasSub;
      manageBtn.disabled = !hasSub;
    }
    if (invoicesBtn) {
      invoicesBtn.hidden = false;
      invoicesBtn.setAttribute('href', '#vat-invoices');
      invoicesBtn.removeAttribute('data-oe-vat-mailto');
      invoicesBtn.textContent = hasSub ? 'VAT invoices' : 'Account statement';
    }
    loadListingVatInvoices({ force: false });
    maybeScrollToVatInvoices();
  }

  let listingInvoicesLoadedFor = '';
  let listingInvoicesLoading = false;

  function escapeListingInvoiceText(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderListingVatInvoices(invoices) {
    const list = document.getElementById('oe-listing-invoices-list');
    const status = document.getElementById('oe-listing-invoices-status');
    if (!list || !status) return;

    const rows = Array.isArray(invoices) ? invoices : [];
    if (!rows.length) {
      list.hidden = true;
      list.innerHTML = '';
      status.hidden = false;
      status.textContent =
        'No paid invoices yet. After your first payment, monthly VAT invoices will appear here.';
      return;
    }

    status.hidden = true;
    status.textContent = '';
    list.hidden = false;
    list.innerHTML = rows
      .map(function (inv) {
        const isComp =
          String(inv.kind || '').toLowerCase() === 'complimentary' ||
          String(inv.status || '').toLowerCase() === 'complimentary';
        const dateLabel = escapeListingInvoiceText(
          inv.periodLabel || (isComp ? 'Complimentary listing' : 'Paid invoice')
        );
        const number = escapeListingInvoiceText(inv.number || '');
        const amounts = isComp
          ? '£0 · no VAT charged'
          : [inv.amountExVat, inv.amountVat, inv.amountPaid].filter(Boolean).length
            ? escapeListingInvoiceText(
                (inv.amountExVat || '') +
                  ' + VAT ' +
                  (inv.amountVat || '') +
                  ' = ' +
                  (inv.amountPaid || '')
              )
            : escapeListingInvoiceText(inv.amountPaid || '');
        const pdfUrl = String(inv.invoicePdfUrl || inv.invoiceUrl || '').trim();
        const hostedUrl = String(inv.hostedInvoiceUrl || '').trim();
        let actions = '';
        if (pdfUrl) {
          actions +=
            '<a href="' +
            escapeListingInvoiceText(pdfUrl) +
            '" target="_blank" rel="noopener noreferrer">Download PDF</a>';
        }
        if (hostedUrl && hostedUrl !== pdfUrl) {
          actions +=
            '<a href="' +
            escapeListingInvoiceText(hostedUrl) +
            '" target="_blank" rel="noopener noreferrer">View invoice</a>';
        }
        if (!actions) {
          actions = isComp
            ? '<span class="oe-listing-invoice-detail">On your account · no download needed</span>'
            : '<span class="oe-listing-invoice-detail">Receipt kept on your account</span>';
        }
        const detailExtra = inv.detail
          ? '<span class="oe-listing-invoice-detail">' +
            escapeListingInvoiceText(inv.detail) +
            '</span>'
          : '';
        return (
          '<li class="oe-listing-invoice-row">' +
          '<div class="oe-listing-invoice-meta">' +
          '<span class="oe-listing-invoice-date">' +
          dateLabel +
          '</span>' +
          '<span class="oe-listing-invoice-detail">' +
          (number
            ? (isComp ? 'Statement ' : 'Invoice ') + number + (amounts ? ' · ' : '')
            : '') +
          amounts +
          '</span>' +
          detailExtra +
          '</div>' +
          '<div class="oe-listing-invoice-actions">' +
          actions +
          '</div>' +
          '</li>'
        );
      })
      .join('');
  }

  async function loadListingVatInvoices(options) {
    const opts = options || {};
    const status = document.getElementById('oe-listing-invoices-status');
    const list = document.getElementById('oe-listing-invoices-list');
    const billing = document.getElementById('oe-listing-billing');
    if (!billing || billing.hidden) return;
    if (!editId) return;
    if (!opts.force && listingInvoicesLoadedFor === editId) return;
    if (listingInvoicesLoading) return;
    listingInvoicesLoading = true;
    if (status) {
      status.hidden = false;
      status.textContent = listingHasStripeSubscription(currentOpportunity)
        ? 'Loading invoices…'
        : 'Loading account statement…';
    }
    try {
      const res = await api(
        '/api/organiser/opportunity-listing-invoices?opportunityId=' +
          encodeURIComponent(editId),
        { method: 'GET' }
      );
      if (!res.ok) {
        throw new Error(
          (res.data && (res.data.message || res.data.error)) || 'Could not load invoices.'
        );
      }
      listingInvoicesLoadedFor = editId;
      renderListingVatInvoices(res.data && res.data.invoices);
      maybeScrollToVatInvoices();
    } catch (err) {
      if (status) {
        status.hidden = false;
        status.textContent = String((err && err.message) || 'Could not load invoices.');
      }
      if (list) {
        list.hidden = true;
        list.innerHTML = '';
      }
    } finally {
      listingInvoicesLoading = false;
    }
  }

  function maybeScrollToVatInvoices() {
    if (String(window.location.hash || '').toLowerCase() !== '#vat-invoices') return;
    const target = document.getElementById('vat-invoices');
    const billing = document.getElementById('oe-listing-billing');
    if (!target || (billing && billing.hidden)) return;
    requestAnimationFrame(function () {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function isSubmittedAwaitingApproval(opportunity) {
    if (!opportunity) return false;
    const approval = String(opportunity.approvalStatus || '').trim();
    return approval === 'Pending Review' && Boolean(opportunity.reviewSubmittedAt);
  }

  function isPendingReviewLocked() {
    // Awaiting-approval listings stay editable so a change updates the same submission.
    return false;
  }

  function applyPendingReviewLockedUi() {
    const locked = isPendingReviewLocked(currentOpportunity);
    document.body.classList.toggle('is-pending-review-locked', locked);
    ['oe-save-draft', 'oe-save-draft-sticky', 'oe-submit'].forEach(function (id) {
      const btn = document.getElementById(id);
      if (!btn) return;
      if (locked) {
        btn.disabled = true;
        if (id === 'oe-submit') btn.hidden = true;
      } else {
        btn.disabled = false;
        if (id === 'oe-submit') btn.hidden = false;
      }
    });
    const form = document.getElementById('oe-form');
    if (!form) return;
    form.querySelectorAll('input, textarea, select, button').forEach(function (el) {
      if (
        el.id === 'oe-submit' ||
        el.id === 'oe-save-draft' ||
        el.id === 'oe-save-draft-sticky' ||
        el.closest('.oe-danger-zone') ||
        el.closest('.oe-page-nav')
      ) {
        return;
      }
      if (locked) {
        el.disabled = true;
        el.setAttribute('data-locked-by-review', '1');
      } else if (el.getAttribute('data-locked-by-review') === '1') {
        el.disabled = false;
        el.removeAttribute('data-locked-by-review');
      }
    });
  }

  function opportunityApprovalStatus(opportunity) {
    return String(
      (opportunity && (opportunity.approvalStatus || opportunity.approval_status)) || ''
    ).trim();
  }

  function opportunityAwaitingListingPayment(opportunity) {
    if (!opportunity) return false;
    return opportunityApprovalStatus(opportunity) === 'Approved' && !opportunity.listingPaymentActive;
  }

  function clearCheckoutStartParam() {
    try {
      if (!window.history || !window.history.replaceState) return;
      const clean = new URL(window.location.href);
      if (!clean.searchParams.has('checkout')) return;
      clean.searchParams.delete('checkout');
      window.history.replaceState({}, '', clean.pathname + clean.search + clean.hash);
    } catch {
      /* ignore */
    }
  }

  function opportunityListingIsLive(opp) {
    if (!opp) return false;
    const status = String(opp.status || 'draft').toLowerCase();
    const approval = String(opp.approvalStatus || '').trim();
    return (
      Boolean(opp.listingPaymentActive) &&
      approval === 'Approved' &&
      (status === 'published' || status === 'live')
    );
  }

  function opportunityCanUnpublish(opp) {
    if (!opp) return false;
    const status = String(opp.status || '').toLowerCase();
    if (status === 'unpublished') return false;
    if (opportunityListingIsLive(opp)) return true;
    const approval = String(opp.approvalStatus || '').trim();
    if (approval === 'Approved') return true;
    return status === 'published' || status === 'live';
  }

  function opportunityCanDeleteDraft(opp) {
    if (!opp) return false;
    if (opp.listingPaymentActive) return false;
    if (opp.listingPaidAt) return false;
    if (opp.listingStripeSubscriptionId) return false;
    return true;
  }

  async function openListingBillingPortal() {
    if (!editId) {
      showAlert('Save your listing before managing billing.', true);
      return;
    }
    if (!listingHasStripeSubscription(currentOpportunity)) {
      showAlert(
        'No Stripe subscription is linked yet. Email hi@thenetworkeruk.com and we will help you cancel.',
        true
      );
      return;
    }

    const manageBtn = document.getElementById('oe-manage-listing-billing');
    const dangerBtn = document.getElementById('oe-manage-billing-danger');
    const buttons = [manageBtn, dangerBtn].filter(Boolean);
    buttons.forEach(function (btn) {
      btn.disabled = true;
      btn.dataset.prevLabel = btn.textContent;
      btn.textContent = 'Opening Stripe…';
    });

    try {
      const res = await api('/api/organiser/opportunity-listing-portal', {
        method: 'POST',
        body: JSON.stringify({
          opportunityId: editId,
          returnUrl: window.location.href,
        }),
      });
      if (!res.ok || !res.data || !res.data.url) {
        throw new Error(
          (res.data && (res.data.message || res.data.error)) || 'Could not open billing portal.'
        );
      }
      window.location.href = res.data.url;
    } catch (err) {
      showAlert(String((err && err.message) || 'Could not open billing portal.'), true);
      buttons.forEach(function (btn) {
        btn.disabled = false;
        if (btn.dataset.prevLabel) btn.textContent = btn.dataset.prevLabel;
      });
    }
  }

  async function unpublishCurrentOpportunityListing() {
    if (!editId || !currentOpportunity) return;
    const label = currentOpportunity.title || 'this listing';
    const hasSub = listingHasStripeSubscription(currentOpportunity);
    const ok = window.confirm(
      'Unpublish "' +
        label +
        '"?\n\n' +
        'It will be removed from the public business opportunities directory immediately. Existing enquiries stay in your dashboard.\n\n' +
        (hasSub
          ? 'Unpublishing does not stop billing. Use “Manage or cancel subscription” on this page if you want to cancel charges.'
          : 'If you were billed for this listing, email hi@thenetworkeruk.com to cancel.')
    );
    if (!ok) return;
    const res = await api('/api/organiser/opportunities', {
      method: 'POST',
      body: JSON.stringify({ action: 'unpublish', id: editId }),
    });
    if (!res.ok) {
      showAlert(res.data.message || res.data.error || 'Could not unpublish this listing.', true);
      return;
    }
    showAlert(res.data.message || 'Listing unpublished.', false);
    if (res.data.opportunity) syncListingStatusUi(res.data.opportunity);
    syncDangerZoneUi();
    syncListingBillingPanel();
  }

  async function deleteCurrentOpportunityDraft() {
    if (!editId || !currentOpportunity) return;
    const label = currentOpportunity.title || 'this draft';
    const ok = window.confirm(
      'Permanently delete "' +
        label +
        '"?\n\nThis cannot be undone. Use this only for drafts that have never been paid for.'
    );
    if (!ok) return;
    const res = await api('/api/organiser/opportunities', {
      method: 'POST',
      body: JSON.stringify({ action: 'delete', id: editId }),
    });
    if (!res.ok) {
      showAlert(res.data.message || res.data.error || 'Could not delete this listing.', true);
      return;
    }
    formDirty = false;
    if (window.HubOrganiserActions && window.HubOrganiserActions.goToBusinessOpportunities) {
      window.HubOrganiserActions.goToBusinessOpportunities();
    } else {
      location.href = '/organiser/#business-listings';
    }
  }

  function syncDangerZoneUi() {
    const zone = document.getElementById('oe-danger-zone');
    const unpublishBtn = document.getElementById('oe-unpublish-listing');
    const deleteBtn = document.getElementById('oe-delete-draft');
    const billingBtn = document.getElementById('oe-manage-billing-danger');
    const invoicesBtn = document.getElementById('oe-vat-invoices-danger');
    const lede = document.getElementById('oe-danger-zone-lede');
    const note = document.getElementById('oe-danger-zone-note');
    if (!zone || !editId || !currentOpportunity) {
      if (zone) zone.hidden = true;
      return;
    }
    const canUnpublish = opportunityCanUnpublish(currentOpportunity);
    const canDelete = opportunityCanDeleteDraft(currentOpportunity);
    const canManageBilling = listingHasStripeSubscription(currentOpportunity);
    const canShowInvoices = listingShowsBillingPanel(currentOpportunity);
    if (!canUnpublish && !canDelete && !canManageBilling && !canShowInvoices) {
      zone.hidden = true;
      return;
    }
    zone.hidden = false;
    if (unpublishBtn) unpublishBtn.hidden = !canUnpublish;
    if (deleteBtn) deleteBtn.hidden = !canDelete;
    if (billingBtn) billingBtn.hidden = !canManageBilling;
    if (invoicesBtn) {
      invoicesBtn.hidden = !canShowInvoices;
      if (canShowInvoices) {
        invoicesBtn.setAttribute('href', '#vat-invoices');
        invoicesBtn.removeAttribute('data-oe-vat-mailto');
        invoicesBtn.textContent = canManageBilling ? 'VAT invoices' : 'Account statement';
      }
    }
    if (lede) {
      if (canShowInvoices && canManageBilling && canUnpublish) {
        lede.textContent =
          'Download VAT invoices near the top of this page, cancel billing any time, or hide this listing from the public directory without stopping the subscription.';
      } else if (canShowInvoices && canManageBilling) {
        lede.textContent =
          'Download VAT invoices near the top of this page, or manage your card / cancel the monthly listing subscription.';
      } else if (canShowInvoices && canUnpublish) {
        lede.textContent =
          'Your complimentary account statement is near the top of this page. You can also hide this listing from the public directory.';
      } else if (canShowInvoices) {
        lede.textContent =
          'Your complimentary account statement is near the top of this page — no charge was taken, so no VAT invoice is due.';
      } else if (canUnpublish) {
        lede.textContent = 'Hide this listing from the public directory.';
      } else {
        lede.textContent = 'Remove this unpaid draft permanently.';
      }
    }
    if (note) {
      note.hidden = !(canUnpublish && canManageBilling);
      note.textContent =
        canUnpublish && canManageBilling
          ? 'Unpublishing hides the listing but does not cancel billing — use Manage or cancel subscription to stop charges. VAT invoices stay on this page.'
          : '';
    }
  }

  function applyLiveListingResubmitUi() {
    const live = opportunityListingIsLive(currentOpportunity);
    document.body.classList.toggle('is-live-listing-resubmit', live);
    const notice = document.getElementById('oe-live-listing-notice');
    if (notice) notice.hidden = !live;
    if (!live) return;

    const actionsNote = document.getElementById('oe-actions-note');
    if (actionsNote) {
      actionsNote.textContent = currentOpportunity && currentOpportunity.hasPendingChanges
        ? 'Changes are awaiting approval — your current listing stays live. You can keep editing and submit again.'
        : 'Your current listing stays live until we approve edits. Submit changes for reapproval when you are ready — your monthly subscription stays active.';
    }
    setOpenDaysSaveOnlyVisible(true);
  }

  function submittedApprovalMessage(updatedExisting) {
    if (updatedExisting) {
      return 'Submission updated. This listing is still awaiting approval — we kept everything you did not change.';
    }
    return 'Submitted for approval. You can still change details on this page and update the same submission until we approve or deny it.';
  }

  function primarySubmitLabel() {
    if (opportunityListingIsLive(currentOpportunity)) return 'Submit changes for reapproval';
    const approval = String(
      (currentOpportunity && currentOpportunity.approvalStatus) || ''
    ).trim();
    if (approval === 'Approved') return 'Pay via Stripe →';
    if (approval === 'Rejected') return 'Resubmit for approval';
    if (isSubmittedAwaitingApproval(currentOpportunity)) return 'Update submission';
    return 'Submit for approval';
  }

  function syncPrimarySubmitButton() {
    const submitBtn = document.getElementById('oe-submit');
    if (submitBtn) submitBtn.textContent = primarySubmitLabel();
  }

  function investmentHasVatSuffix(value) {
    return /\b(\+|plus\s+)?vat\b/i.test(String(value || '')) || /\binc\.?\s*vat\b/i.test(String(value || ''));
  }

  function applyInvestmentVatSuffix(investmentEl) {
    if (!investmentEl) return;
    let value = String(investmentEl.value || '').trim();
    if (!value) {
      investmentEl.focus();
      return;
    }
    if (/^(on request|£?\s*0|free|no upfront( cost)?)$/i.test(value)) {
      investmentEl.focus();
      return;
    }
    if (investmentHasVatSuffix(value)) {
      investmentEl.focus();
      return;
    }
    investmentEl.value = value + ' + VAT';
  }

  function syncInvestmentVatChip() {
    const chip = document.getElementById('oe-investment-add-vat');
    const investmentEl = document.getElementById('oe-investment');
    if (!chip || !investmentEl) return;
    const value = String(investmentEl.value || '').trim();
    const hasVat = investmentHasVatSuffix(value);
    const blocked = !value || /^(on request|£?\s*0|free|no upfront( cost)?)$/i.test(value);
    chip.classList.toggle('is-active', hasVat);
    chip.setAttribute('aria-pressed', hasVat ? 'true' : 'false');
    chip.disabled = blocked && !hasVat;
    chip.title = hasVat
      ? 'VAT already noted on this figure'
      : blocked
        ? 'Enter an investment figure first'
        : 'Append + VAT to this figure';
  }

  function parseInvestmentFromForm() {
    const raw = document.getElementById('oe-investment')?.value.trim() || '';
    if (!raw) return null;
    const num = parseInt(raw.replace(/[^0-9]/g, ''), 10);
    return Number.isNaN(num) ? null : num;
  }

  function hasHighRiskOpportunityType() {
    if (isAffiliateStyleListing()) return false;
    const types = getSelectedTypes();
    return types.some((type) => CAPITAL_TYPES.indexOf(type) !== -1);
  }

  function requiresFcaDisclaimer() {
    const investment = parseInvestmentFromForm();
    return hasHighRiskOpportunityType() || (investment != null && investment >= 10000);
  }

  function updateFcaAttestVisibility() {
    const panel = document.getElementById('oe-fca-attest-panel');
    const wrap = document.getElementById('oe-fca-attest-wrap');
    const lead = document.getElementById('oe-fca-attest-lead');
    if (!panel || !wrap) return;
    const show = requiresFcaDisclaimer();
    panel.hidden = !show;
    if (lead) {
      const investment = parseInvestmentFromForm();
      if (investment != null && investment >= 10000 && !hasHighRiskOpportunityType()) {
        lead.textContent =
          'Required because your investment is £10,000 or more — confirm this before submitting.';
      } else {
        lead.textContent =
          'Required before you submit franchise, partnership, distributorship, or high-investment listings.';
      }
    }
    if (!show) {
      const box = document.getElementById('oe-fca-attest');
      if (box) box.checked = false;
    }
  }

  async function startListingCheckout(opportunityId) {
    const submitBtn = document.getElementById('oe-submit');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Opening secure checkout…';
    }
    setPayStripeButtonLoading(true);
    const checkoutBody = { opportunityId: opportunityId };
    if (window.HubAffiliate && typeof window.HubAffiliate.getCode === 'function') {
      const affCode = window.HubAffiliate.getCode();
      if (affCode) checkoutBody.affiliateCode = affCode;
    }
    const approval = String(
      (currentOpportunity && currentOpportunity.approvalStatus) || ''
    ).trim();
    // Approved listings: server skips FCA re-check. Still send the box if the user ticked it.
    if (requiresFcaDisclaimer()) {
      checkoutBody.fcaDisclaimerAttested =
        approval === 'Approved' ||
        Boolean(document.getElementById('oe-fca-attest')?.checked);
    }
    const res = await api('/api/organiser/opportunity-listing-checkout', {
      method: 'POST',
      body: JSON.stringify(checkoutBody),
    });
    if (res.ok && res.data.url) {
      location.href = res.data.url;
      return;
    }
    const msg =
      res.data.error === 'stripe_not_configured'
        ? 'Listing checkout is not configured yet — contact support.'
        : res.data.message || res.data.error || 'Could not start checkout';
    showAlert(msg);
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = primarySubmitLabel();
    }
    setPayStripeButtonLoading(false);
    document.body.classList.remove('oe-checkout-start');
    const checkoutLoading = window.organiserPageLoading;
    if (checkoutLoading && checkoutLoading.hide) checkoutLoading.hide();
  }

  async function api(path, opts) {
    let res;
    try {
      res = await fetch(path, {
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', ...(opts && opts.headers) },
        ...opts,
      });
    } catch (err) {
      // Safari often surfaces flaky mobile network as TypeError: "Load failed".
      const detail = String((err && err.message) || err || '').trim();
      return {
        ok: false,
        status: 0,
        data: {
          error: 'network_error',
          message:
            'Connection interrupted — check your signal and try again.' +
            (detail && detail !== 'Load failed' && detail !== 'Failed to fetch' ? ' (' + detail + ')' : ''),
        },
        networkError: true,
      };
    }
    let data = {};
    try {
      data = await res.json();
    } catch {
      // Vercel returns non-JSON (often empty/HTML) when the JSON body exceeds ~4.5MB —
      // common when logo + cover are both sent as base64 in one request.
      if (res.status === 413) {
        data = {
          error: 'payload_too_large',
          message:
            'Your logo and cover photo are too large to upload together. Try smaller JPG or PNG files (under 1MB each) and save again.',
        };
      } else if (!res.ok) {
        data = {
          error: 'bad_response',
          message:
            'Could not save opportunity — the server returned an unexpected response. Try smaller images, or email hi@thenetworkeruk.com if it keeps happening.',
        };
      } else {
        data = {};
      }
    }
    return { ok: res.ok, status: res.status, data: data && typeof data === 'object' ? data : {} };
  }

  function toDatetimeLocalValue(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = function (n) {
      return String(n).padStart(2, '0');
    };
    return (
      d.getFullYear() +
      '-' +
      pad(d.getMonth() + 1) +
      '-' +
      pad(d.getDate()) +
      'T' +
      pad(d.getHours()) +
      ':' +
      pad(d.getMinutes())
    );
  }

  let openDayRowSeq = 0;

  function nextOpenDayRowKey() {
    openDayRowSeq += 1;
    return 'r' + openDayRowSeq;
  }

  function isoToOpenDayParts(iso) {
    const local = toDatetimeLocalValue(iso);
    if (!local) return { date: '', time: '' };
    const split = local.split('T');
    return {
      date: split[0] || '',
      time: String(split[1] || '').slice(0, 5),
    };
  }

  function combineOpenDayDateAndTime(dateKeyStr, timeStr) {
    const parts = String(dateKeyStr || '').trim().split('-').map(Number);
    const y = parts[0];
    const m = parts[1];
    const d = parts[2];
    if (!y || !m || !d) return '';
    const qt = window.OrganiserQuarterTime;
    const rounded = qt ? qt.roundToQuarterHour(timeStr) : String(timeStr || '10:00').trim() || '10:00';
    const timeParts = rounded.split(':').map(Number);
    const hh = timeParts[0] || 0;
    const mm = timeParts[1] || 0;
    const tz = window.HubEventTimezone;
    if (tz && typeof tz.londonWallToUtcIso === 'function') {
      return tz.londonWallToUtcIso(y, m, d, hh, mm);
    }
    return new Date(y, m - 1, d, hh, mm, 0).toISOString();
  }

  function openDayIsOnline(day) {
    return String((day && day.addressLine) || '').trim().toLowerCase() === 'online';
  }

  function initOpenDayRowTimeSelects(row) {
    const qt = window.OrganiserQuarterTime;
    if (!qt || !row) return;
    const startEl = row.querySelector('.oe-open-day-start-time');
    const endEl = row.querySelector('.oe-open-day-end-time');
    if (!startEl || !endEl) return;
    const startVal = startEl.getAttribute('data-time-value') || '10:00';
    const endVal = endEl.getAttribute('data-time-value') || '';
    qt.populateSelect(startEl, startVal);
    qt.populateSelect(endEl, endVal || '12:00');
    if (!endEl.querySelector('option[value=""]')) {
      endEl.insertAdjacentHTML('afterbegin', '<option value="">No end time</option>');
    }
    endEl.value = endVal;
    if (typeof endEl._quarterSyncUi === 'function') endEl._quarterSyncUi();
  }

  function syncOpenDayRowFormatFields(row) {
    if (!row) return;
    const rowKey = row.getAttribute('data-row-key') || '';
    const onlineRadio = row.querySelector(
      'input[name="oeOpenDayFormat-' + rowKey + '"][value="online"]'
    );
    const online = onlineRadio && onlineRadio.checked;
    const addressWrap = row.querySelector('.oe-open-day-address-wrap');
    const cityWrap = row.querySelector('.oe-open-day-city-wrap');
    const postcodeWrap = row.querySelector('.oe-open-day-postcode-wrap');
    const addressInput = row.querySelector('.oe-open-day-address');
    const venueInput = row.querySelector('.oe-open-day-venue');
    if (addressWrap) addressWrap.hidden = online;
    if (cityWrap) cityWrap.hidden = online;
    if (postcodeWrap) postcodeWrap.hidden = online;
    if (addressInput) {
      addressInput.required = !online;
      if (online) addressInput.value = '';
    }
    if (venueInput) {
      venueInput.placeholder = online ? 'e.g. Zoom intro call' : 'e.g. Head office';
    }
  }

  function initOpenDayRowsInList(list) {
    if (!list) return;
    list.querySelectorAll('.oe-open-day-row').forEach(function (row) {
      initOpenDayRowTimeSelects(row);
      syncOpenDayRowFormatFields(row);
    });
  }

  function openDayRowHtml(day) {
    const d = day || {};
    const rowKey = nextOpenDayRowKey();
    const online = openDayIsOnline(d);
    const startParts = isoToOpenDayParts(d.startsAt);
    const endParts = isoToOpenDayParts(d.endsAt);
    const esc = function (value) {
      return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;');
    };
    return (
      '<div class="oe-open-day-row" data-open-day-id="' +
      esc(d.id) +
      '" data-row-key="' +
      rowKey +
      '">' +
      '<fieldset class="oe-open-day-format-fieldset">' +
      '<legend>Format</legend>' +
      '<label class="oe-open-day-format-option">' +
      '<input type="radio" name="oeOpenDayFormat-' +
      rowKey +
      '" value="in-person"' +
      (online ? '' : ' checked') +
      ' required /> In-person open day / visit</label>' +
      '<label class="oe-open-day-format-option">' +
      '<input type="radio" name="oeOpenDayFormat-' +
      rowKey +
      '" value="online"' +
      (online ? ' checked' : '') +
      ' /> Online talk / call</label>' +
      '</fieldset>' +
      '<div class="oe-open-day-row-grid">' +
      '<label class="oe-open-day-label">Date' +
      '<input type="date" class="oe-open-day-date" value="' +
      esc(startParts.date) +
      '" required /></label>' +
      '<label class="oe-open-day-label">Start time' +
      '<select class="oe-open-day-start-time" data-time-value="' +
      esc(startParts.time || '10:00') +
      '" required></select></label>' +
      '<label class="oe-open-day-label">End time <span class="ee-optional">(optional)</span>' +
      '<select class="oe-open-day-end-time" data-time-value="' +
      esc(endParts.time) +
      '"></select></label>' +
      '<label class="oe-open-day-label">Venue name <span class="ee-optional">(optional)</span>' +
      '<input type="text" class="oe-open-day-venue" maxlength="120" placeholder="e.g. Head office" value="' +
      esc(d.venueName) +
      '" /></label>' +
      '<label class="oe-open-day-label oe-open-day-address-wrap">Address' +
      '<input type="text" class="oe-open-day-address" maxlength="200" placeholder="Street address" value="' +
      esc(online ? '' : d.addressLine) +
      '" required /></label>' +
      '<label class="oe-open-day-label oe-open-day-city-wrap">City / town <span class="ee-optional">(optional)</span>' +
      '<input type="text" class="oe-open-day-city" maxlength="80" value="' +
      esc(d.city) +
      '" /></label>' +
      '<label class="oe-open-day-label oe-open-day-postcode-wrap">Postcode <span class="ee-optional">(optional)</span>' +
      '<input type="text" class="oe-open-day-postcode" maxlength="20" value="' +
      esc(d.postcode) +
      '" /></label>' +
      '</div>' +
      '<p class="ee-hint oe-open-day-time-note">Times use 15-minute steps (UK local).</p>' +
      '<label class="oe-open-day-label">Notes for visitors <span class="ee-optional">(optional)</span>' +
      '<input type="text" class="oe-open-day-notes" maxlength="400" placeholder="e.g. Parking at rear, arrive 10 mins early" value="' +
      esc(d.notes) +
      '" /></label>' +
      '<button type="button" class="ee-btn ee-btn-outline oe-open-day-remove" style="font-size:12px;padding:6px 10px;margin-top:8px">Remove</button>' +
      (d.interestCount
        ? '<p class="ee-hint oe-open-day-interest-count" style="margin:8px 0 0">' +
          String(d.interestCount) +
          ' interest registration' +
          (Number(d.interestCount) === 1 ? '' : 's') +
          '</p>'
        : '') +
      '</div>'
    );
  }

  function renderOpenDaysEditor(days) {
    const list = document.getElementById('oe-open-days-list');
    if (!list) return;
    openDayRowSeq = 0;
    const rows = Array.isArray(days) ? days : [];
    list.innerHTML = rows.map(openDayRowHtml).join('');
    initOpenDayRowsInList(list);
  }

  function collectOpenDaysFromForm() {
    const list = document.getElementById('oe-open-days-list');
    if (!list) return [];
    const qt = window.OrganiserQuarterTime;
    const out = [];
    list.querySelectorAll('.oe-open-day-row').forEach(function (row, index) {
      const rowKey = row.getAttribute('data-row-key') || '';
      const dateVal = String((row.querySelector('.oe-open-day-date') || {}).value || '').trim();
      const startEl = row.querySelector('.oe-open-day-start-time');
      const endEl = row.querySelector('.oe-open-day-end-time');
      if (qt && startEl && endEl) {
        qt.syncPairFromUi(startEl.id, endEl.id);
      }
      const startTime = String((startEl || {}).value || '').trim();
      const endTime = String((endEl || {}).value || '').trim();
      const startsAt = combineOpenDayDateAndTime(dateVal, startTime);
      const endsAt = endTime ? combineOpenDayDateAndTime(dateVal, endTime) : '';
      const formatOnline = row.querySelector(
        'input[name="oeOpenDayFormat-' + rowKey + '"][value="online"]'
      );
      const online = formatOnline && formatOnline.checked;
      let addressLine = String((row.querySelector('.oe-open-day-address') || {}).value || '').trim();
      let venueName = String((row.querySelector('.oe-open-day-venue') || {}).value || '').trim();
      if (online) {
        addressLine = 'Online';
        if (!venueName) venueName = 'Online talk';
      }
      if (!startsAt && !addressLine) return;
      out.push({
        id: String(row.getAttribute('data-open-day-id') || '').trim() || undefined,
        startsAt: startsAt,
        endsAt: endsAt || null,
        venueName: venueName,
        addressLine: addressLine,
        city: String((row.querySelector('.oe-open-day-city') || {}).value || '').trim(),
        postcode: String((row.querySelector('.oe-open-day-postcode') || {}).value || '').trim(),
        notes: String((row.querySelector('.oe-open-day-notes') || {}).value || '').trim(),
        sortOrder: index,
      });
    });
    return out;
  }

  function setOpenDaysSaveOnlyVisible(visible) {
    const btn = document.getElementById('oe-open-days-save-only');
    if (btn) btn.hidden = !visible;
  }

  function setOpenDaysSaveStatus(message, kind) {
    const el = document.getElementById('oe-open-days-save-status');
    if (!el) return;
    const text = String(message || '').trim();
    if (!text) {
      el.hidden = true;
      el.textContent = '';
      el.style.color = '';
      return;
    }
    el.hidden = false;
    el.textContent = text;
    el.style.color = kind === 'error' ? '#b91c1c' : kind === 'success' ? '#166534' : '';
  }

  function bindOpenDaysEditor() {
    if (openDaysBound) return;
    openDaysBound = true;
    const addBtn = document.getElementById('oe-open-day-add');
    const list = document.getElementById('oe-open-days-list');
    const saveOnlyBtn = document.getElementById('oe-open-days-save-only');
    if (addBtn) {
      addBtn.addEventListener('click', function () {
        if (!list) return;
        list.insertAdjacentHTML('beforeend', openDayRowHtml({}));
        const row = list.lastElementChild;
        if (row) {
          initOpenDayRowTimeSelects(row);
          syncOpenDayRowFormatFields(row);
        }
      });
    }
    if (list) {
      list.addEventListener('click', function (e) {
        const btn = e.target.closest('.oe-open-day-remove');
        if (!btn) return;
        const row = btn.closest('.oe-open-day-row');
        if (row) row.remove();
      });
      list.addEventListener('change', function (e) {
        const input = e.target.closest('input[type="radio"][name^="oeOpenDayFormat-"]');
        if (!input) return;
        const row = input.closest('.oe-open-day-row');
        if (row) syncOpenDayRowFormatFields(row);
      });
    }
    if (saveOnlyBtn) {
      saveOnlyBtn.addEventListener('click', async function () {
        const opportunityId =
          (currentOpportunity && currentOpportunity.id) || editId || '';
        if (!opportunityId) {
          setOpenDaysSaveStatus('Save the listing once first, then you can update open days alone.', 'error');
          return;
        }
        saveOnlyBtn.disabled = true;
        setOpenDaysSaveStatus('Saving open days…', null);
        try {
          const result = await saveOpenDaysForOpportunity(opportunityId);
          if (!result.ok) {
            setOpenDaysSaveStatus(result.message || 'Could not save open days.', 'error');
            return;
          }
          if (Array.isArray(result.openDays)) {
            renderOpenDaysEditor(result.openDays);
          }
          setOpenDaysSaveStatus('Open days saved — listing details unchanged.', 'success');
        } catch (err) {
          setOpenDaysSaveStatus((err && err.message) || 'Could not save open days.', 'error');
        } finally {
          saveOnlyBtn.disabled = false;
        }
      });
    }
  }

  async function loadOpenDaysForEdit(opportunityId) {
    if (!opportunityId) {
      renderOpenDaysEditor([]);
      return;
    }
    const res = await api(
      '/api/organiser/opportunity-open-days?opportunityId=' + encodeURIComponent(opportunityId)
    );
    if (res.ok && Array.isArray(res.data.openDays)) {
      renderOpenDaysEditor(res.data.openDays);
    } else {
      renderOpenDaysEditor([]);
    }
  }

  async function saveOpenDaysForOpportunity(opportunityId) {
    if (!opportunityId) return { ok: true };
    const openDays = collectOpenDaysFromForm();
    for (let i = 0; i < openDays.length; i++) {
      if (!openDays[i].startsAt) {
        return { ok: false, message: 'Each open day needs a date and start time.' };
      }
      if (!openDays[i].addressLine) {
        return { ok: false, message: 'Each in-person open day needs an address.' };
      }
    }
    const res = await api('/api/organiser/opportunity-open-days', {
      method: 'PUT',
      body: JSON.stringify({ opportunityId: opportunityId, openDays: openDays }),
    });
    if (!res.ok) {
      return {
        ok: false,
        message: res.data.message || res.data.error || 'Could not save open days.',
      };
    }
    if (Array.isArray(res.data.openDays)) renderOpenDaysEditor(res.data.openDays);
    return { ok: true, openDays: res.data.openDays || [] };
  }

  function syncSavedOpportunityMedia(opportunity) {
    if (!opportunity) return;
    if (opportunity.imageUrl) {
      const photoUrlInput = document.getElementById('oe-photo-url');
      if (photoUrlInput) photoUrlInput.value = opportunity.imageUrl;
      const preview = document.getElementById('oe-photo-preview');
      const placeholder = document.getElementById('oe-photo-placeholder');
      const previewImg = document.getElementById('oe-photo-preview-img');
      if (previewImg) previewImg.src = opportunity.imageUrl;
      if (preview) preview.hidden = false;
      if (placeholder) placeholder.hidden = true;
      photoFile = null;
    }
    if (opportunity.logoUrl) {
      const logoUrlInput = document.getElementById('oe-logo-url');
      if (logoUrlInput) logoUrlInput.value = opportunity.logoUrl;
      const logoPreview = document.getElementById('oe-logo-preview');
      const logoPlaceholder = document.getElementById('oe-logo-placeholder');
      const logoPreviewImg = document.getElementById('oe-logo-preview-img');
      if (logoPreviewImg) {
        logoPreviewImg.src = opportunity.logoUrl;
        syncLogoPreviewContrast(logoPreviewImg, opportunity.logoUrl);
      }
      if (logoPreview) logoPreview.hidden = false;
      if (logoPlaceholder) logoPlaceholder.hidden = true;
      logoFile = null;
    }
    refreshListingPreview();
  }

  function showAlert(msg) {
    const el = document.getElementById('oe-alert');
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.textContent = msg;
    el.hidden = false;
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function showRejectionBanner(opportunity) {
    const el = document.getElementById('oe-rejection-banner');
    if (!el) return;
    const approval = String((opportunity && opportunity.approvalStatus) || '').trim();
    const note = String((opportunity && opportunity.rejectionNote) || '').trim();
    if (!note) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    if (approval === 'Rejected') {
      el.innerHTML =
        '<strong>This listing was not approved</strong>' +
        '<p>Please update your listing to address the points below, then resubmit for review.</p>' +
        '<p>' +
        esc(note) +
        '</p>';
      el.hidden = false;
      return;
    }
    if (opportunityListingIsLive(opportunity) && !opportunity.hasPendingChanges) {
      el.innerHTML =
        '<strong>Your proposed changes were not approved</strong>' +
        '<p>Your live listing is unchanged. Update below and submit again if you would like.</p>' +
        '<p>' +
        esc(note) +
        '</p>';
      el.hidden = false;
      return;
    }
    el.hidden = true;
    el.innerHTML = '';
  }

  function oeProgressiveFlowActive() {
    return !editId && !oeFlowRevealAll;
  }

  function oeShowGlobalHints() {
    if (!oeProgressiveFlowActive()) return true;
    return Boolean(oeStepsConfirmed.photo);
  }

  function clearStepErrors() {
    document.querySelectorAll('.oe-step-error').forEach(function (el) {
      el.hidden = true;
      el.textContent = '';
    });
  }

  function showStepError(stepKey, msg) {
    showAlert('');
    clearStepErrors();
    if (!msg) return;
    const card = document.querySelector('.oe-step-card[data-oe-step="' + stepKey + '"]');
    if (!card) return;
    let el = card.querySelector('.oe-step-error');
    if (!el) {
      el = document.createElement('p');
      el.className = 'oe-step-error';
      el.setAttribute('role', 'alert');
      const body = card.querySelector('.oe-step-body') || card;
      body.insertBefore(el, body.firstChild);
    }
    el.textContent = msg;
    el.hidden = false;
  }

  function bindStepFeedbackClear() {
    [
      'oe-title',
      'oe-desc',
      'oe-about',
      'oe-host',
      'oe-email',
      'oe-investment',
      'oe-commission',
      'oe-promote',
      'oe-region-broad',
      'oe-region',
    ].forEach(function (id) {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', function () {
        showAlert('');
        clearStepErrors();
      });
      el.addEventListener('change', function () {
        showAlert('');
        clearStepErrors();
      });
    });
    document.querySelectorAll('#oe-type-group input[name="oe-type"]').forEach(function (input) {
      input.addEventListener('change', function () {
        showAlert('');
        clearStepErrors();
      });
    });
  }

  function syncListingStatusUi(opportunity) {
    if (opportunity) currentOpportunity = opportunity;
    const opp = currentOpportunity;
    const badge = document.getElementById('oe-status-badge');
    if (badge && opp) {
      const status = String(opp.status || 'draft').toLowerCase();
      const approval = String(opp.approvalStatus || '').trim();
      let label = 'Draft';
      let cls = 'is-draft';
      if (opp.listingPaymentActive && status === 'published' && approval === 'Approved') {
        label = 'Live';
        cls = 'is-published';
      } else if (status === 'unpublished') {
        label = 'Unpublished';
        cls = 'is-draft';
      } else if (approval === 'Approved') {
        label = 'Approved — pay to go live';
        cls = 'is-awaiting-payment';
      } else if (approval === 'Rejected') {
        label = 'Not approved';
        cls = 'is-draft';
      } else if (isSubmittedAwaitingApproval(opp)) {
        label = 'Awaiting approval';
        cls = 'is-awaiting-approval';
      } else if (approval === 'Pending Review') {
        label = 'Draft — not submitted';
        cls = 'is-draft';
      } else if (status === 'published') {
        label = 'Awaiting approval';
        cls = 'is-awaiting-approval';
      }
      badge.textContent = label;
      badge.className = 'ee-status-badge ' + cls;
      badge.hidden = false;
    }

    const notice = document.getElementById('oe-submitted-notice');
    if (notice) notice.hidden = !isSubmittedAwaitingApproval(opp);

    const submitted = isSubmittedAwaitingApproval(opp);
    const draftLabel = submitted ? 'Save changes' : 'Save as draft';
    ['oe-save-draft', 'oe-save-draft-sticky'].forEach(function (id) {
      const btn = document.getElementById(id);
      if (btn) btn.textContent = draftLabel;
    });
    const draftBarCopy = document.querySelector('#oe-draft-bar .oe-draft-bar-copy');
    if (draftBarCopy) {
      draftBarCopy.textContent = submitted
        ? 'Change what you need, then save. This listing stays in the approval queue.'
        : 'Save your progress any time — only a title is needed for a draft.';
    }

    syncPrimarySubmitButton();
    listingPaymentPanelVisible();
    applyLiveListingResubmitUi();
    applyPendingReviewLockedUi();
    syncDangerZoneUi();
  }

  function showStatusBadge(opportunity) {
    syncListingStatusUi(opportunity);
  }

  function metaValue(meta, keyRe) {
    for (let i = 0; i < (meta || []).length; i++) {
      if (keyRe.test(meta[i].key)) return meta[i].val;
    }
    return '';
  }

  function prefillFromOpportunity(opp) {
    currentOpportunity = opp;
    document.getElementById('oe-title').value = opp.title || '';
    const typeTags = (opp.tags || []).filter((tag) => OPPORTUNITY_TYPES.includes(tag));
    const rawTypes = typeTags.length ? typeTags : opp.type ? [opp.type] : [];
    const hadSideHustle =
      rawTypes.indexOf(LEGACY_SIDE_HUSTLE_TYPE) !== -1 ||
      String(opp.type || '') === LEGACY_SIDE_HUSTLE_TYPE ||
      (opp.tags || []).indexOf(LEGACY_SIDE_HUSTLE_TYPE) !== -1;
    const formatTypes = rawTypes.filter((t) => t !== LEGACY_SIDE_HUSTLE_TYPE);
    setSelectedTypes(normalizeExclusiveTypes(coerceLegacyAffiliateTypes(formatTypes, opp.meta)));
    setSelectedCategories(categoriesFromOpportunity(opp));
    document.getElementById('oe-desc').value = opp.desc || '';
    document.getElementById('oe-about').value = (opp.about || []).join('\n\n');
    document.getElementById('oe-host').value = opp.host || '';
    document.getElementById('oe-companies-house').value = metaValue(opp.meta, /^companies house$/i);
    document.getElementById('oe-email').value = opp.contactEmail || '';
    document.getElementById('oe-investment').value = metaValue(opp.meta, /^investment$/i);
    document.getElementById('oe-investment-includes').value = metaValue(opp.meta, /^investment includes$/i);
    syncInvestmentVatChip();
    const exclusivityEl = document.getElementById('oe-territory-exclusivity');
    const moqEl = document.getElementById('oe-moq');
    if (exclusivityEl) exclusivityEl.value = metaValue(opp.meta, /^territory exclusivity$/i);
    if (moqEl) moqEl.value = metaValue(opp.meta, /^minimum order$/i);
    const commissionEl = document.getElementById('oe-commission');
    const promoteEl = document.getElementById('oe-promote');
    const suitsEl = document.getElementById('oe-suits');
    if (commissionEl) commissionEl.value = metaValue(opp.meta, /^commission$/i);
    if (promoteEl) promoteEl.value = metaValue(opp.meta, /^what you promote$/i);
    if (suitsEl) suitsEl.value = metaValue(opp.meta, /^who it suits$/i);
    const cookieWindowEl = document.getElementById('oe-cookie-window');
    if (cookieWindowEl) cookieWindowEl.value = metaValue(opp.meta, /^cookie window$/i);
    const parsed = parseStoredListingLocation(
      metaValue(opp.meta, /^location$/i) || metaValue(opp.meta, /^territory$/i),
      opp.regionSlug || opp.region_slug
    );
    document.getElementById('oe-location-detail').value = parsed.detail || '';
    setListingRegionSlug(parsed.slug || '');
    const commitmentEl = document.getElementById('oe-commitment');
    let commitmentVal = metaValue(opp.meta, /^commitment$/i);
    if (hadSideHustle && !String(commitmentVal || '').trim()) {
      commitmentVal = SIDE_HUSTLE_COMMITMENT;
    }
    if (commitmentEl) commitmentEl.value = commitmentVal;
    syncAffiliateFormMode();
    if (opp.reviewSubmittedAt && requiresFcaDisclaimer()) {
      const fcaBox = document.getElementById('oe-fca-attest');
      if (fcaBox) fcaBox.checked = true;
    }

    const usedKeys = new Set([
      'investment',
      'investment includes',
      'location',
      'commitment',
      'companies house',
      'commission',
      'what you promote',
      'who it suits',
      'cookie window',
      'territory exclusivity',
      'minimum order',
    ]);
    const extra = (opp.meta || []).find((m) => {
      const k = String(m.key || '').toLowerCase();
      return !usedKeys.has(k) && !/^(return|earnings|revenue|income|profit)/i.test(m.key);
    });
    if (extra) {
      document.getElementById('oe-extra-key').value = extra.key;
      document.getElementById('oe-extra-val').value = extra.val;
    }

    if (opp.logoUrl) {
      document.getElementById('oe-logo-url').value = opp.logoUrl;
      const logoPreview = document.getElementById('oe-logo-preview');
      const logoPlaceholder = document.getElementById('oe-logo-placeholder');
      const logoPreviewImg = document.getElementById('oe-logo-preview-img');
      if (logoPreviewImg) {
        logoPreviewImg.src = opp.logoUrl;
        syncLogoPreviewContrast(logoPreviewImg, opp.logoUrl);
      }
      if (logoPreview) logoPreview.hidden = false;
      if (logoPlaceholder) logoPlaceholder.hidden = true;
    }

    if (opp.imageUrl) {
      document.getElementById('oe-photo-url').value = opp.imageUrl;
      const preview = document.getElementById('oe-photo-preview');
      const placeholder = document.getElementById('oe-photo-placeholder');
      const previewImg = document.getElementById('oe-photo-preview-img');
      if (previewImg) previewImg.src = opp.imageUrl;
      if (preview) preview.hidden = false;
      if (placeholder) placeholder.hidden = true;
    }

    showStatusBadge(opp);
    showRejectionBanner(opp);
    document.getElementById('oe-page-title').textContent = 'Edit opportunity';
    updateListingPriceBreakdown();
    refreshCompleteness();
    oeFlowRevealAll = true;
    syncOpportunitySteps({ revealAll: true });
  }

  function logoSuggestsDarkPad(url) {
    if (window.CmsSponsorFields && window.CmsSponsorFields.logoUrlSuggestsDarkBand) {
      return window.CmsSponsorFields.logoUrlSuggestsDarkBand(url);
    }
    var path = String(url || '')
      .split('?')[0]
      .split('#')[0]
      .toLowerCase();
    return /(?:^|[\/_\-.])(?:logo[_-]?)?(?:text[_-]?)?white(?:[\/_\-.]|$)/.test(path);
  }

  function syncLogoPreviewContrast(img, src) {
    if (!img) return;
    var dark = logoSuggestsDarkPad(src || img.src || '');
    img.classList.toggle('is-logo-dark', dark);
  }

  function bindLogoUpload() {
    const zone = document.getElementById('oe-logo-zone');
    const fileInput = document.getElementById('oe-logo-file');
    const preview = document.getElementById('oe-logo-preview');
    const placeholder = document.getElementById('oe-logo-placeholder');
    const previewImg = document.getElementById('oe-logo-preview-img');
    const clearBtn = document.getElementById('oe-logo-clear');
    const urlInput = document.getElementById('oe-logo-url');

    function showPreview(src) {
      if (previewImg) {
        previewImg.src = src;
        syncLogoPreviewContrast(previewImg, src);
      }
      if (preview) preview.hidden = false;
      if (placeholder) placeholder.hidden = true;
    }

    function resetPreview() {
      logoFile = null;
      if (fileInput) fileInput.value = '';
      if (preview) preview.hidden = true;
      if (placeholder) placeholder.hidden = false;
      if (previewImg) {
        previewImg.removeAttribute('src');
        previewImg.classList.remove('is-logo-dark');
      }
      if (window.hubClearLogoQualityHint) {
        window.hubClearLogoQualityHint(document.getElementById('oe-logo-quality-hint'));
      }
      refreshListingPreview();
    }

    function setLogoFile(file) {
      logoFile = file;
      const reader = new FileReader();
      reader.onload = function () {
        showPreview(reader.result);
        refreshListingPreview();
      };
      reader.readAsDataURL(file);
      refreshCompleteness();
      syncVisualRequirement(false);
    }

    if (zone && window.hubBindImageUpload) {
      window.hubBindImageUpload({
        zone,
        fileInput,
        onFile: setLogoFile,
        qualityHintEl: document.getElementById('oe-logo-quality-hint'),
      });
    }
    if (zone) {
      zone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (fileInput) fileInput.click();
        }
      });
    }
    if (clearBtn) {
      clearBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        resetPreview();
        if (urlInput) urlInput.value = '';
        refreshCompleteness();
        syncVisualRequirement(false);
      });
    }
    if (urlInput) {
      urlInput.addEventListener('input', function () {
        const url = String(urlInput.value || '').trim();
        if (url) showPreview(url);
        refreshCompleteness();
        syncVisualRequirement(false);
        refreshListingPreview();
        if (window.hubCheckLogoUrlQuality) {
          window.hubCheckLogoUrlQuality(url, document.getElementById('oe-logo-quality-hint'));
        }
      });
    }
  }

  function bindPhotoUpload() {
    const zone = document.getElementById('oe-photo-zone');
    const fileInput = document.getElementById('oe-photo-file');
    const preview = document.getElementById('oe-photo-preview');
    const placeholder = document.getElementById('oe-photo-placeholder');
    const previewImg = document.getElementById('oe-photo-preview-img');
    const clearBtn = document.getElementById('oe-photo-clear');

    function showPreview(src) {
      if (previewImg) previewImg.src = src;
      if (preview) preview.hidden = false;
      if (placeholder) placeholder.hidden = true;
    }

    function resetPreview() {
      photoFile = null;
      if (fileInput) fileInput.value = '';
      if (preview) preview.hidden = true;
      if (placeholder) placeholder.hidden = false;
      if (previewImg) previewImg.removeAttribute('src');
      const hint = document.getElementById('oe-photo-quality-hint');
      if (hint) {
        hint.hidden = true;
        hint.textContent = '';
      }
      refreshListingPreview();
    }

    function setPhotoFile(file) {
      photoFile = file;
      const reader = new FileReader();
      reader.onload = function () {
        showPreview(reader.result);
        refreshListingPreview();
      };
      reader.readAsDataURL(file);
      refreshCompleteness();
      syncVisualRequirement(false);
    }

    if (zone && window.hubBindImageUpload) {
      window.hubBindImageUpload({
        zone,
        fileInput,
        onFile: setPhotoFile,
        qualityHintEl: document.getElementById('oe-photo-quality-hint'),
        uploadOptions: { coverQuality: true },
      });
    }
    if (zone) {
      zone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (fileInput) fileInput.click();
        }
      });
    }
    if (clearBtn) {
      clearBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        resetPreview();
        const urlInput = document.getElementById('oe-photo-url');
        if (urlInput) urlInput.value = '';
        refreshCompleteness();
        syncVisualRequirement(false);
      });
    }
    const photoUrlInput = document.getElementById('oe-photo-url');
    if (photoUrlInput) {
      photoUrlInput.addEventListener('input', function () {
        const url = String(photoUrlInput.value || '').trim();
        const hint = document.getElementById('oe-photo-quality-hint');
        if (url) showPreview(url);
        refreshCompleteness();
        syncVisualRequirement(false);
        refreshListingPreview();
        if (!hint) return;
        if (!url || !/^https?:\/\//i.test(url)) {
          hint.hidden = true;
          hint.textContent = '';
          return;
        }
        if (!window.hubMeasureImageUrl) return;
        window.hubMeasureImageUrl(url)
          .then(function (dims) {
            const longEdge = Math.max(dims.width, dims.height);
            const shortEdge = Math.min(dims.width, dims.height);
            if (longEdge >= 1200 && shortEdge >= 720) {
              hint.hidden = true;
              hint.textContent = '';
              return;
            }
            hint.textContent =
              'This image is ' +
              dims.width +
              '×' +
              dims.height +
              'px and may look soft on the browse page. Use a landscape photo at least 1200×750px for a sharp listing card.';
            hint.hidden = false;
          })
          .catch(function () {
            hint.hidden = true;
            hint.textContent = '';
          });
      });
    }
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = function () {
        reject(
          new Error(
            'Could not read that image. Try a JPG or PNG under 2MB, or paste an image URL instead.'
          )
        );
      };
      reader.readAsDataURL(file);
    });
  }

  function stripOpportunityMediaBase64(source) {
    const next = Object.assign({}, source || {});
    delete next.photoBase64;
    delete next.photoMime;
    delete next.photoFilename;
    delete next.logoBase64;
    delete next.logoMime;
    delete next.logoFilename;
    return next;
  }

  function clearOpportunityReviewFlags(source) {
    const next = Object.assign({}, source || {});
    delete next.submitForReview;
    if (String(next.action || '').trim() === 'submit_for_review') delete next.action;
    return next;
  }

  async function saveOpportunityRequest(opportunityId, body) {
    if (opportunityId) {
      return api('/api/organiser/opportunities', {
        method: 'PATCH',
        body: JSON.stringify({ id: opportunityId, ...body }),
      });
    }
    return api('/api/organiser/opportunities', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  /**
   * Never put logo + cover base64 in one JSON body — two ~2MB files become ~5MB+
   * after base64 and hit Vercel's request limit, which surfaces as a blank
   * "Could not save opportunity" on mobile.
   */
  async function saveOpportunityWithMedia(opportunityId, payload) {
    const wantsReview = Boolean(payload.submitForReview);
    const hasPhotoUpload = Boolean(payload.photoBase64);
    const hasLogoUpload = Boolean(payload.logoBase64);

    if (!(hasPhotoUpload && hasLogoUpload)) {
      return saveOpportunityRequest(opportunityId, payload);
    }

    const first = clearOpportunityReviewFlags(stripOpportunityMediaBase64(payload));
    first.logoBase64 = payload.logoBase64;
    first.logoMime = payload.logoMime;
    first.logoFilename = payload.logoFilename;

    const firstRes = await saveOpportunityRequest(opportunityId, first);
    if (!firstRes.ok) return firstRes;

    const savedId =
      (firstRes.data && firstRes.data.opportunity && firstRes.data.opportunity.id) || opportunityId;
    if (!savedId) {
      return {
        ok: false,
        status: 500,
        data: {
          error: 'opportunity_create_failed',
          message: 'Listing details saved but the cover photo could not be attached. Please try again.',
        },
      };
    }
    adoptOpportunityEditId(savedId);
    if (firstRes.data && firstRes.data.opportunity) {
      currentOpportunity = firstRes.data.opportunity;
      syncSavedOpportunityMedia(firstRes.data.opportunity);
    }

    const second = stripOpportunityMediaBase64(payload);
    second.photoBase64 = payload.photoBase64;
    second.photoMime = payload.photoMime;
    second.photoFilename = payload.photoFilename;
    if (wantsReview) {
      second.submitForReview = true;
      second.action = 'submit_for_review';
    }
    const secondRes = await saveOpportunityRequest(savedId, second);
    if (
      !secondRes.ok &&
      firstRes.data &&
      firstRes.data.opportunity &&
      !(secondRes.data && secondRes.data.opportunity)
    ) {
      secondRes.data = secondRes.data || {};
      secondRes.data.opportunity = firstRes.data.opportunity;
    }
    return secondRes;
  }

  function opportunitySaveErrorMessage(res) {
    const data = (res && res.data) || {};
    const err = String(data.error || '').trim();
    if (err === 'network_error') {
      return data.message || 'Connection interrupted — check your signal and try again.';
    }
    if (err === 'opportunities_unavailable') {
      return 'Opportunity listings are not available yet — contact support if this persists.';
    }
    if (err === 'cover_upload_failed' || err === 'payload_too_large') {
      return (
        data.message ||
        'Your logo or cover photo could not be uploaded. Try a smaller JPG or PNG (under 1MB each) and save again.'
      );
    }
    if (err === 'review_submission_failed') {
      return 'Your listing saved but could not be queued for review. Please try submitting again.';
    }
    if (err === 'live_listing_resubmit_required') {
      return 'Live listings must be submitted for reapproval. Use Submit changes for reapproval — your subscription stays active.';
    }
    if (err === 'pending_review_locked') {
      return 'This listing could not be updated. Change the fields you need and save again — it stays on the same submission.';
    }
    if (err === 'exclusive_brand_conflict') {
      return (
        data.message ||
        'Only one listing is allowed for this brand on The Networker UK. Another listing already holds that slot — contact hi@thenetworkeruk.com for help.'
      );
    }
    if (err === 'bad_response') {
      return (
        data.message ||
        'Could not save opportunity — the server returned an unexpected response. Try smaller images, or email hi@thenetworkeruk.com.'
      );
    }
    return data.message || err || 'Could not save opportunity';
  }

  function hasListingImage(payload) {
    if (photoFile || logoFile) return true;
    const p = payload || buildPayload('draft');
    if (String(p.photoUrl || '').trim() || String(p.logoUrl || '').trim()) return true;
    const logoPreview = document.getElementById('oe-logo-preview');
    const photoPreview = document.getElementById('oe-photo-preview');
    if (logoPreview && !logoPreview.hidden && document.getElementById('oe-logo-preview-img')?.src) {
      return true;
    }
    if (photoPreview && !photoPreview.hidden && document.getElementById('oe-photo-preview-img')?.src) {
      return true;
    }
    return false;
  }

  function syncVisualRequirement(showMissing) {
    const note = document.getElementById('oe-visual-requirement');
    if (!note) return;
    const missing = showMissing && !hasListingImage(buildPayload('draft'));
    note.hidden = !missing;
  }

  function scrollToValidationField(message) {
    const msg = String(message || '').toLowerCase();
    let id = '';
    if (/territory|location|region/.test(msg)) id = 'oe-region-broad';
    else if (/logo|photo|cover|image/.test(msg)) id = 'oe-card-photo';
    else if (/commission/.test(msg)) id = 'oe-commission';
    else if (/promote/.test(msg)) id = 'oe-promote';
    else if (/investment/.test(msg)) id = 'oe-investment';
    else if (/commitment/.test(msg)) id = 'oe-commitment';
    else if (/type/.test(msg)) id = 'oe-type-group';
    else if (/declaration|regulated investment/.test(msg)) id = 'oe-fca-attest-panel';
    if (!id) return;
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const focusable = el.querySelector('input, select, textarea, button');
    if (focusable && typeof focusable.focus === 'function') {
      focusable.focus({ preventScroll: true });
    }
    if (id === 'oe-region-broad' || id === 'oe-region') {
      document.getElementById('oe-location-field')?.classList.add('is-invalid');
    }
  }

  function buildMeta() {
    const meta = [];
    const affiliate = isAffiliateStyleListing();
    const region = getSelectedListingRegion();
    const locationDetail = document.getElementById('oe-location-detail')?.value.trim() || '';
    const location = formatListingLocation(region, locationDetail);
    const commitment = document.getElementById('oe-commitment').value.trim();
    const extraKey = document.getElementById('oe-extra-key').value.trim();
    const extraVal = document.getElementById('oe-extra-val').value.trim();

    if (affiliate) {
      const commission = document.getElementById('oe-commission')?.value.trim() || '';
      const promote = document.getElementById('oe-promote')?.value.trim() || '';
      const suits = document.getElementById('oe-suits')?.value.trim() || '';
      if (commission) meta.push({ key: 'Commission', val: commission });
      if (promote) meta.push({ key: 'What you promote', val: promote });
      if (suits) meta.push({ key: 'Who it suits', val: suits });
      const cookieWindow = document.getElementById('oe-cookie-window')?.value.trim() || '';
      if (cookieWindow) meta.push({ key: 'Cookie window', val: cookieWindow });
    } else {
      const investment = document.getElementById('oe-investment').value.trim();
      if (investment) meta.push({ key: 'Investment', val: investment });
      const includes = document.getElementById('oe-investment-includes').value.trim();
      if (includes) meta.push({ key: 'Investment includes', val: includes });
      if (isDistributorshipListing()) {
        const exclusivity = document.getElementById('oe-territory-exclusivity')?.value.trim() || '';
        const moq = document.getElementById('oe-moq')?.value.trim() || '';
        if (exclusivity) meta.push({ key: 'Territory exclusivity', val: exclusivity });
        if (moq) meta.push({ key: 'Minimum order', val: moq });
      }
    }

    const companiesHouse = document.getElementById('oe-companies-house')?.value.trim() || '';
    if (companiesHouse) meta.push({ key: 'Companies House', val: companiesHouse });
    if (location) meta.push({ key: 'Location', val: location });
    if (
      extraKey &&
      extraVal &&
      !/^(return|earnings|revenue|income|profit)/i.test(extraKey) &&
      !/^(commission|what you promote|who it suits|investment|territory exclusivity|minimum order)/i.test(extraKey)
    ) {
      meta.push({ key: extraKey, val: extraVal });
    }
    if (commitment) meta.push({ key: 'Commitment', val: commitment });
    return meta;
  }

  function buildPayload(listingStatus) {
    const types = getSelectedTypes();
    const categories = getSelectedCategories();
    const category = categories[0] || '';
    const region = getSelectedListingRegion();
    const locationDetail = document.getElementById('oe-location-detail')?.value.trim() || '';
    const tags = types.slice();
    categories.forEach(function (cat) {
      if (cat && cat !== 'general') {
        const tag = 'cat-' + cat;
        if (tags.indexOf(tag) === -1) tags.push(tag);
      }
    });

    const aboutText = document.getElementById('oe-about').value.trim();
    const aboutBlocks = aboutText
      ? aboutText
          .replace(/\r\n/g, '\n')
          .replace(/\r/g, '\n')
          .split(/\n\s*\n/)
          .map((p) => p.replace(/^\s+|\s+$/g, ''))
          .filter(Boolean)
      : [];

    return {
      title: document.getElementById('oe-title').value.trim(),
      type: types[0] || '',
      types,
      category,
      categories,
      description: document.getElementById('oe-desc').value.trim(),
      about: aboutBlocks,
      aboutText,
      host: document.getElementById('oe-host').value.trim(),
      contactEmail: document.getElementById('oe-email').value.trim(),
      location: formatListingLocation(region, locationDetail),
      regionSlug: region ? region.slug : '',
      meta: buildMeta(),
      tags,
      listingStatus,
      fcaDisclaimerAttested: requiresFcaDisclaimer()
        ? Boolean(document.getElementById('oe-fca-attest')?.checked)
        : false,
    };
  }

  function appendListingMediaUrls(payload) {
    const photoUrl = document.getElementById('oe-photo-url')?.value.trim();
    const logoUrl = document.getElementById('oe-logo-url')?.value.trim();
    if (photoUrl) payload.photoUrl = photoUrl;
    if (logoUrl) payload.logoUrl = logoUrl;
    return payload;
  }

  function moderationScanInput(payload, options) {
    const scan = window.HubOpportunityModerationScan;
    if (!scan || !scan.scanOpportunityRedFlags) return null;
    return scan.scanOpportunityRedFlags(payload, options);
  }

  function completenessInput() {
    return {
      title: document.getElementById('oe-title')?.value.trim(),
      types: getSelectedTypes(),
      affiliateStyle: isAffiliateStyleListing(),
      desc: document.getElementById('oe-desc')?.value.trim(),
      about: document.getElementById('oe-about')?.value.trim(),
      host: document.getElementById('oe-host')?.value.trim(),
      email: document.getElementById('oe-email')?.value.trim(),
      investment: document.getElementById('oe-investment')?.value.trim(),
      commission: document.getElementById('oe-commission')?.value.trim(),
      promote: document.getElementById('oe-promote')?.value.trim(),
      suits: document.getElementById('oe-suits')?.value.trim(),
      location: formatListingLocation(getSelectedListingRegion(), document.getElementById('oe-location-detail')?.value.trim()),
      regionSlug: getSelectedListingRegion()?.slug || '',
      commitment: document.getElementById('oe-commitment')?.value.trim(),
      investmentIncludes: document.getElementById('oe-investment-includes')?.value.trim(),
      companiesHouse: document.getElementById('oe-companies-house')?.value.trim(),
      logoUrl: document.getElementById('oe-logo-url')?.value.trim(),
      logoFile: logoFile,
      imageUrl: document.getElementById('oe-photo-url')?.value.trim(),
      imageFile: photoFile,
    };
  }

  function escHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function snapshotFormState() {
    try {
      return JSON.stringify(buildPayload('draft'));
    } catch {
      return '';
    }
  }

  function resetFormBaseline() {
    oeFormBaseline = snapshotFormState();
    oeFormDirty = false;
  }

  function markFormDirty() {
    oeFormDirty = true;
  }

  function hasUnsavedFormChanges() {
    if (oeSkipUnloadGuard || !oeFormDirty) return false;
    return snapshotFormState() !== oeFormBaseline;
  }

  function bindUnsavedGuard() {
    window.addEventListener('beforeunload', function (e) {
      if (!hasUnsavedFormChanges()) return;
      e.preventDefault();
      e.returnValue = '';
    });
    const form = document.getElementById('oe-form');
    if (!form) return;
    form.addEventListener('input', markFormDirty);
    form.addEventListener('change', markFormDirty);
  }

  function previewCoverUrl() {
    const photoImg = document.getElementById('oe-photo-preview-img');
    if (photoImg && photoImg.getAttribute('src')) return photoImg.getAttribute('src');
    const photoUrl = document.getElementById('oe-photo-url')?.value.trim();
    if (photoUrl) return photoUrl;
    if (currentOpportunity && currentOpportunity.displayCoverUrl) {
      return currentOpportunity.displayCoverUrl;
    }
    const logoImg = document.getElementById('oe-logo-preview-img');
    if (logoImg && logoImg.getAttribute('src')) return logoImg.getAttribute('src');
    return document.getElementById('oe-logo-url')?.value.trim() || '';
  }

  function previewHostsNearDuplicate(title, host) {
    const a = String(title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    const b = String(host || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    if (!a || !b) return false;
    if (a === b) return true;
    return a.indexOf(b) !== -1 || b.indexOf(a) !== -1;
  }

  function previewItemFromForm() {
    const payload = buildPayload('draft');
    const seed = {
      id: 'preview',
      title: payload.title || 'Your opportunity title',
      type: payload.type || payload.types[0] || 'franchise',
      tags: payload.tags || payload.types || [],
      host: payload.host || '',
      desc: payload.description || '',
      meta: payload.meta || [],
      category: payload.category || 'general',
      categories: payload.categories || [],
      imageUrl: previewCoverUrl(),
      logoUrl: payload.logoUrl || '',
    };
    const catalog = window.HubOpportunitiesCatalog;
    if (catalog && catalog.normalizeListing) {
      return catalog.normalizeListing(seed, 0);
    }
    return seed;
  }

  function previewInvestmentDisplay(item) {
    const catalog = window.HubOpportunitiesCatalog;
    if (isAffiliateStyleListing(item.tags || item.types || [])) {
      const commission = (item.meta || []).find(function (m) {
        return /^commission$/i.test(m.key);
      });
      return {
        value: (commission && commission.val) || 'On request',
        label: 'Commission',
      };
    }
    const investment = (item.meta || []).find(function (m) {
      return /^investment$/i.test(m.key);
    });
    if (investment && investment.val) {
      return { value: investment.val, label: 'Investment' };
    }
    if (catalog && catalog.parseInvestmentAmount) {
      const amount = catalog.parseInvestmentAmount(item.meta || []);
      if (amount != null && amount > 0) {
        return {
          value: 'From £' + Number(amount).toLocaleString('en-GB'),
          label: 'Investment',
        };
      }
    }
    return { value: 'On request', label: 'Investment' };
  }

  function buildBrowsePreviewHtml() {
    const item = previewItemFromForm();
    const catalog = window.HubOpportunitiesCatalog;
    const typeLabels = catalog ? catalog.TYPE_LABELS : TYPE_LABELS;
    const typeLabel = typeLabels[item.type] || item.type || 'Opportunity';
    const thumb = item.thumb || { emoji: '✦', gradient: 'linear-gradient(135deg,#fdf6e3,#f5e0a0)' };
    const cover = String(item.imageUrl || '').trim();
    const logoUrl = String(item.logoUrl || '').trim();
    const isLogoCover = Boolean(cover && logoUrl && cover === logoUrl);
    const commitment =
      document.getElementById('oe-commitment')?.value.trim() ||
      (item.filterTags && item.filterTags.indexOf('full-time') !== -1 ? 'Full-time' : 'Flexible');
    const price = previewInvestmentDisplay(item);
    const host = String(item.host || '').trim();
    const title = String(item.title || '').trim() || 'Your opportunity title';
    const showHost =
      host &&
      host.toLowerCase() !== 'provider' &&
      !previewHostsNearDuplicate(title, host);
    const locationLabel = item.locationLabel || formatListingLocation(getSelectedListingRegion(), '') || 'UK';
    const media = cover
      ? '<img src="' +
        escHtml(cover) +
        '" alt="" class="' +
        (isLogoCover ? 'is-logo-cover' : '') +
        '" />'
      : '<div class="oe-browse-preview-placeholder" style="background:' +
        escHtml(thumb.gradient) +
        '"><span aria-hidden="true">' +
        escHtml(thumb.emoji || '✦') +
        '</span></div>';

    return (
      '<article class="oe-browse-preview-card">' +
      '<div class="oe-browse-preview-media">' +
      media +
      '<span class="oe-browse-preview-category">' +
      escHtml(typeLabel) +
      '</span></div>' +
      '<div class="oe-browse-preview-body">' +
      '<div class="oe-browse-preview-top">' +
      '<span class="oe-browse-preview-commitment">' +
      escHtml(commitment) +
      '</span>' +
      '<div class="oe-browse-preview-price"><strong>' +
      escHtml(price.value) +
      '</strong><span>' +
      escHtml(price.label) +
      '</span></div></div>' +
      '<h3 class="oe-browse-preview-title">' +
      escHtml(title) +
      '</h3>' +
      (showHost ? '<p class="oe-browse-preview-host">' + escHtml(host) + '</p>' : '') +
      '<p class="oe-browse-preview-location">' +
      escHtml(locationLabel) +
      '</p></div></article>'
    );
  }

  function refreshListingPreview() {
    const show = stepTitleComplete();
    const html = show ? buildBrowsePreviewHtml() : '';
    document.querySelectorAll('[data-oe-preview-mount]').forEach(function (mount) {
      mount.innerHTML = html;
      mount.setAttribute('aria-hidden', show ? 'false' : 'true');
    });
    const photoWrap = document.getElementById('oe-live-preview-photo');
    if (photoWrap) photoWrap.hidden = !show;
  }

  function refreshSubmitSummary() {
    const recap = document.getElementById('oe-submit-recap');
    const list = document.getElementById('oe-submit-summary-list');
    const submitCard = document.getElementById('oe-card-submit');
    const submitVisible = submitCard && !submitCard.hidden;
    if (recap) recap.hidden = !submitVisible;
    if (!list || !submitVisible) return;

    const payload = buildPayload('draft');
    const region = getSelectedListingRegion();
    const rows = [
      ['Title', payload.title || '—'],
      ['Type', typeLabelsList(payload.types) || '—'],
      ['Category', categoryLabelsList(payload.categories) || '—'],
      ['Company', payload.host || '—'],
      ['Region', region ? region.label : '—'],
    ];
    if (isAffiliateStyleListing()) {
      const commission = (payload.meta || []).find(function (m) {
        return /^commission$/i.test(m.key);
      });
      const promote = (payload.meta || []).find(function (m) {
        return /^what you promote$/i.test(m.key);
      });
      rows.push(['Commission', (commission && commission.val) || '—']);
      rows.push(['Promote', (promote && promote.val) || '—']);
    } else {
      const investment = (payload.meta || []).find(function (m) {
        return /^investment$/i.test(m.key);
      });
      rows.push(['Investment', (investment && investment.val) || '—']);
    }
    const images = [];
    if (logoFile || payload.logoUrl) images.push('Logo');
    if (photoFile || payload.photoUrl) images.push('Cover photo');
    rows.push(['Images', images.length ? images.join(' + ') : 'None yet']);

    list.innerHTML = rows
      .map(function (row) {
        return (
          '<li><dt>' +
          escHtml(row[0]) +
          '</dt><dd>' +
          escHtml(row[1]) +
          '</dd></li>'
        );
      })
      .join('');
  }

  function typeLabelsList(types) {
    return (types || [])
      .map((type) => TYPE_LABELS[type] || type)
      .filter(Boolean)
      .join(', ');
  }

  function categoryLabel(value) {
    const id = String(value || '').trim();
    if (!id) return '';
    if (CATEGORY_LABELS[id]) return CATEGORY_LABELS[id];
    const input = document.querySelector('#oe-category-group input[name="oe-category"][value="' + id + '"]');
    if (input && input.closest('label')) {
      return input.closest('label').textContent.replace(/\s+/g, ' ').trim();
    }
    return id;
  }

  function categoryLabelsList(categories) {
    return (categories || [])
      .map((id) => categoryLabel(id))
      .filter(Boolean)
      .join(', ');
  }

  function maybeSuggestCategoryFromTypes() {
    const selected = getSelectedCategories();
    if (selected.length) return;
    const types = getSelectedTypes();
    for (let i = 0; i < types.length; i++) {
      const hint = TYPE_CATEGORY_HINTS[types[i]];
      if (hint) {
        setSelectedCategories([hint]);
        break;
      }
    }
  }

  function stepTitleComplete() {
    return (document.getElementById('oe-title')?.value.trim() || '').length >= 2;
  }

  function stepTypeComplete() {
    return getSelectedTypes().length > 0;
  }

  function stepDescComplete() {
    return (document.getElementById('oe-desc')?.value.trim() || '').length >= 8;
  }

  function stepHostComplete() {
    const host = document.getElementById('oe-host')?.value.trim() || '';
    const email = document.getElementById('oe-email')?.value.trim() || '';
    return host.length >= 2 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  }

  function stepMetaComplete() {
    if (!getSelectedListingRegion()) return false;
    if (isAffiliateStyleListing()) {
      return (
        !!(document.getElementById('oe-commission')?.value.trim() || '') &&
        !!(document.getElementById('oe-promote')?.value.trim() || '')
      );
    }
    return !!(document.getElementById('oe-investment')?.value.trim() || '');
  }

  function resetOeStepsFrom(stepKey) {
    const idx = OE_STEP_ORDER.indexOf(stepKey);
    if (idx === -1) return;
    for (let i = idx; i < OE_STEP_ORDER.length; i++) {
      const key = OE_STEP_ORDER[i];
      if (key === 'submit') continue;
      oeStepsConfirmed[key] = false;
    }
  }

  function updateOeStepSummaries() {
    const title = document.getElementById('oe-title')?.value.trim() || '';
    const types = getSelectedTypes();
    const categories = getSelectedCategories();
    const desc = document.getElementById('oe-desc')?.value.trim() || '';
    const detailsText = document.getElementById('oe-summary-details-text');
    if (detailsText) {
      let html = '<strong>' + escHtml(title || 'Untitled') + '</strong>';
      if (types.length) html += ' · ' + escHtml(typeLabelsList(types));
      if (categories.length) html += ' · ' + escHtml(categoryLabelsList(categories));
      if (desc) html += '<br><span>' + escHtml(desc.length > 120 ? desc.slice(0, 117) + '…' : desc) + '</span>';
      detailsText.innerHTML = html;
    }

    const host = document.getElementById('oe-host')?.value.trim() || '';
    const email = document.getElementById('oe-email')?.value.trim() || '';
    const hostText = document.getElementById('oe-summary-host-text');
    if (hostText) {
      hostText.innerHTML =
        '<strong>' +
        escHtml(host || 'Company') +
        '</strong> · ' +
        escHtml(email || 'No email yet');
    }

    const region = getSelectedListingRegion();
    const metaText = document.getElementById('oe-summary-meta-text');
    if (metaText) {
      const parts = [];
      if (region) parts.push(region.label);
      if (isAffiliateStyleListing()) {
        const commission = document.getElementById('oe-commission')?.value.trim();
        if (commission) parts.push(commission);
        const cookieWindow = document.getElementById('oe-cookie-window')?.value.trim();
        if (cookieWindow) parts.push(cookieWindow + ' cookie');
      } else {
        const investment = document.getElementById('oe-investment')?.value.trim();
        if (investment) parts.push(investment);
      }
      const commitment = document.getElementById('oe-commitment')?.value.trim();
      if (commitment) parts.push(commitment);
      metaText.innerHTML =
        parts.length > 0
          ? '<strong>' + escHtml(parts[0]) + '</strong>' + (parts.slice(1).length ? ' · ' + escHtml(parts.slice(1).join(' · ')) : '')
          : 'Card highlights added';
    }

    const photoText = document.getElementById('oe-summary-photo-text');
    if (photoText) {
      const hasLogo = hasListingImage(buildPayload('draft')) && (
        logoFile ||
        document.getElementById('oe-logo-url')?.value.trim() ||
        (document.getElementById('oe-logo-preview') && !document.getElementById('oe-logo-preview').hidden)
      );
      const hasCover =
        photoFile ||
        document.getElementById('oe-photo-url')?.value.trim() ||
        (document.getElementById('oe-photo-preview') && !document.getElementById('oe-photo-preview').hidden);
      const bits = [];
      if (hasLogo) bits.push('Logo');
      if (hasCover) bits.push('Cover photo');
      photoText.innerHTML =
        bits.length > 0
          ? '<strong>' + escHtml(bits.join(' + ')) + '</strong> added'
          : '<strong>No cover photo</strong> — logo only is fine';
    }
  }

  function setOeCardCollapsed(stepKey, collapsed) {
    const card = document.querySelector('.oe-step-card[data-oe-step="' + stepKey + '"]');
    const summary = document.getElementById('oe-summary-' + stepKey);
    if (card) card.classList.toggle('is-collapsed', Boolean(collapsed));
    if (summary) summary.hidden = !collapsed;
  }

  function syncOpportunitySteps(options) {
    const revealAll = oeFlowRevealAll || Boolean(options && options.revealAll) || Boolean(editId);
    updateOeStepSummaries();

    const draftBar = document.getElementById('oe-draft-bar');
    if (draftBar) draftBar.hidden = revealAll ? true : !stepTitleComplete();

    const completeness = document.getElementById('oe-listing-completeness');
    if (completeness) {
      const showProgress =
        revealAll || (oeStepsConfirmed.details && stepTitleComplete());
      completeness.hidden = !showProgress;
    }

    const moderationPanel = document.getElementById('oe-moderation-warnings');
    if (moderationPanel && oeProgressiveFlowActive() && !oeShowGlobalHints()) {
      moderationPanel.hidden = true;
    }

    if (revealAll) {
      oeStepsConfirmed.details = true;
      oeStepsConfirmed.host = true;
      oeStepsConfirmed.meta = true;
      oeStepsConfirmed.photo = true;
    }

    OE_STEP_ORDER.forEach(function (stepKey) {
      const card = document.querySelector('.oe-step-card[data-oe-step="' + stepKey + '"]');
      if (!card) return;

      if (stepKey === 'details') {
        card.hidden = false;
        if (revealAll) {
          setOeCardCollapsed('details', false);
        } else {
          setOeCardCollapsed('details', oeStepsConfirmed.details);
        }
        return;
      }

      if (stepKey === 'submit') {
        card.hidden = revealAll ? false : !oeStepsConfirmed.photo;
        return;
      }

      const stepIdx = OE_STEP_ORDER.indexOf(stepKey);
      const prevKey = OE_STEP_ORDER[stepIdx - 1];
      const prevConfirmed = revealAll || oeStepsConfirmed[prevKey];
      card.hidden = !prevConfirmed;

      if (revealAll) {
        setOeCardCollapsed(stepKey, false);
      } else {
        setOeCardCollapsed(stepKey, oeStepsConfirmed[stepKey]);
      }
    });

    refreshListingPreview();
    refreshSubmitSummary();
  }

  function confirmOeStep(stepKey) {
    if (stepKey === 'details') {
      if (!stepTitleComplete()) {
        showStepError('details', 'Enter an opportunity title (at least 2 characters).');
        document.getElementById('oe-title')?.focus();
        return false;
      }
      if (!stepTypeComplete()) {
        showStepError('details', 'Select at least one format.');
        return false;
      }
      if (!stepDescComplete()) {
        showStepError(
          'details',
          'Add a short description (at least 8 characters) for the browse card.'
        );
        document.getElementById('oe-desc')?.focus();
        return false;
      }
      oeStepsConfirmed.details = true;
      clearStepErrors();
      syncOpportunitySteps();
      const hostCard = document.getElementById('oe-card-host');
      if (hostCard) hostCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return true;
    }

    if (stepKey === 'host') {
      if (!stepHostComplete()) {
        showStepError('host', 'Enter your company name and a valid contact email.');
        return false;
      }
      oeStepsConfirmed.host = true;
      clearStepErrors();
      syncOpportunitySteps();
      document.getElementById('oe-card-meta')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return true;
    }

    if (stepKey === 'meta') {
      if (!stepMetaComplete()) {
        if (isAffiliateStyleListing()) {
          showStepError('meta', 'Enter commission, what you promote, and region.');
        } else {
          showStepError('meta', 'Enter investment and region.');
        }
        return false;
      }
      oeStepsConfirmed.meta = true;
      clearStepErrors();
      syncOpportunitySteps();
      document.getElementById('oe-card-photo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return true;
    }

    if (stepKey === 'photo') {
      oeStepsConfirmed.photo = true;
      clearStepErrors();
      syncOpportunitySteps();
      refreshModerationWarnings(false);
      document.getElementById('oe-card-submit')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return true;
    }

    return false;
  }

  function changeOeStep(stepKey) {
    resetOeStepsFrom(stepKey);
    syncOpportunitySteps();
    const card = document.querySelector('.oe-step-card[data-oe-step="' + stepKey + '"]');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function bindOpportunitySteps() {
    document.getElementById('oe-continue-details')?.addEventListener('click', function () {
      confirmOeStep('details');
    });
    document.getElementById('oe-continue-host')?.addEventListener('click', function () {
      confirmOeStep('host');
    });
    document.getElementById('oe-continue-meta')?.addEventListener('click', function () {
      confirmOeStep('meta');
    });
    document.getElementById('oe-continue-photo')?.addEventListener('click', function () {
      confirmOeStep('photo');
    });

    document.querySelectorAll('.oe-step-change').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const stepKey = btn.getAttribute('data-oe-change');
        if (stepKey) changeOeStep(stepKey);
      });
    });

    const titleEl = document.getElementById('oe-title');
    if (titleEl) {
      titleEl.addEventListener('input', function () {
        syncOpportunitySteps();
      });
    }

    const summaryFields = [
      'oe-desc',
      'oe-about',
      'oe-host',
      'oe-email',
      'oe-investment',
      'oe-commission',
      'oe-promote',
      'oe-cookie-window',
      'oe-region-broad',
      'oe-region',
      'oe-commitment',
      'oe-logo-url',
      'oe-photo-url',
    ];
    summaryFields.forEach(function (id) {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', syncOpportunitySteps);
      el.addEventListener('change', syncOpportunitySteps);
    });

    document.querySelectorAll('#oe-category-group input[name="oe-category"]').forEach(function (input) {
      input.addEventListener('change', function () {
        reconcileCategorySelection(this);
        syncOpportunitySteps();
      });
    });

    document.querySelectorAll('#oe-type-group input[name="oe-type"]').forEach(function (input) {
      input.addEventListener('change', function () {
        const cleared = reconcileTypeSelection(this);
        maybeSuggestCategoryFromTypes();
        syncAffiliateFormMode();
        if (cleared && cleared.length) showClearedTypeConflictNote(this.value, cleared);
        updateFcaAttestVisibility();
        syncOpportunitySteps();
      });
    });

    const stickyDraft = document.getElementById('oe-save-draft-sticky');
    if (stickyDraft) {
      stickyDraft.addEventListener('click', function () {
        saveOpportunity({ publish: false });
      });
    }
  }

  function refreshCompleteness() {
    const q = window.HubOpportunityQuality;
    const pctEl = document.getElementById('oe-completeness-pct');
    const fillEl = document.getElementById('oe-completeness-fill');
    const tipEl = document.getElementById('oe-completeness-tip');
    if (!q || !q.listingCompleteness || !pctEl || !fillEl) return;

    const result = q.listingCompleteness(completenessInput());
    pctEl.textContent = result.percent + '%';
    fillEl.style.width = result.percent + '%';

    if (tipEl) {
      if (result.missing && result.missing.length) {
        const next = result.missing[0];
        tipEl.textContent = 'Next: ' + next.label + (next.tip ? ' — ' + next.tip : '');
      } else {
        tipEl.textContent = 'Great — your listing has strong detail for browsers.';
      }
    }
    syncVisualRequirement(false);
    syncOpportunitySteps();
  }

  function bindCompletenessScan() {
    const fields = [
      'oe-title',
      'oe-desc',
      'oe-about',
      'oe-host',
      'oe-email',
      'oe-investment',
      'oe-investment-includes',
      'oe-commission',
      'oe-promote',
      'oe-suits',
      'oe-location-detail',
      'oe-region-broad',
      'oe-region',
      'oe-commitment',
      'oe-companies-house',
      'oe-logo-url',
      'oe-photo-url',
    ];
    fields.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', refreshCompleteness);
      el.addEventListener('change', refreshCompleteness);
    });
    document.querySelectorAll('#oe-type-group input[name="oe-type"]').forEach((input) => {
      input.addEventListener('change', refreshCompleteness);
    });
    document.querySelectorAll('#oe-category-group input[name="oe-category"]').forEach((input) => {
      input.addEventListener('change', refreshCompleteness);
    });
  }

  function formatModerationReason(reason) {
    const label = String(reason.label || '').replace(/</g, '&lt;');
    if (reason.id === 'missing_field') {
      const field = label.replace(/^Missing required field:\s*/i, '');
      return 'Add ' + field;
    }
    return label;
  }

  function renderModerationWarnings(scan, isDraft) {
    const panel = document.getElementById('oe-moderation-warnings');
    if (!panel) return;

    if (!scan || !scan.flagged || !scan.reasons || !scan.reasons.length) {
      panel.hidden = true;
      panel.innerHTML = '';
      return;
    }

    const allMissingFields = scan.reasons.every((reason) => reason.id === 'missing_field');
    const hasPolicyIssues = scan.reasons.some((reason) => reason.id !== 'missing_field');

    let title;
    let intro;
    let note;
    let panelClass;

    if (allMissingFields) {
      title = 'A few details still needed';
      intro = isDraft
        ? 'Add these before publishing so browsers can compare your opportunity:'
        : 'Add these so your listing shows clearly on opportunity cards:';
      note =
        'Investment, location, and format help people understand what you\u2019re offering.';
      panelClass = 'oe-moderation-warnings is-incomplete';
    } else {
      title = 'Please review';
      intro = isDraft
        ? 'Before you publish, please address the following:'
        : 'Please update the following to keep your listing live:';
      note = hasPolicyIssues
        ? 'We don\u2019t allow MLM-style recruitment, guaranteed income claims, or unregulated investment language.'
        : '';
      panelClass = 'oe-moderation-warnings is-flagged';
    }

    const items = scan.reasons
      .map((reason) => '<li>' + formatModerationReason(reason) + '</li>')
      .join('');

    panel.className = panelClass;
    panel.innerHTML =
      '<strong>' +
      title +
      '</strong>' +
      '<p>' +
      intro +
      '</p>' +
      '<ul>' +
      items +
      '</ul>' +
      (note ? '<p class="oe-moderation-warnings-note">' + note + '</p>' : '');
    panel.hidden = false;
  }

  let moderationScanTimer = null;

  function refreshModerationWarnings(isDraft) {
    const payload = buildPayload(isDraft ? 'draft' : 'published');
    const progressive = oeProgressiveFlowActive();
    const includeMissing = !progressive && !isDraft;
    const scan = moderationScanInput(payload, { includeMissingFields: includeMissing });
    if (
      progressive &&
      scan &&
      scan.flagged &&
      scan.reasons &&
      scan.reasons.every(function (reason) {
        return reason.id === 'missing_field';
      })
    ) {
      renderModerationWarnings(null, isDraft);
      return scan;
    }
    renderModerationWarnings(scan, isDraft);
    return scan;
  }

  function bindModerationScan() {
    const fields = [
      'oe-title',
      'oe-desc',
      'oe-about',
      'oe-host',
      'oe-investment',
      'oe-investment-includes',
      'oe-commission',
      'oe-promote',
      'oe-suits',
      'oe-cookie-window',
      'oe-location-detail',
      'oe-region-broad',
      'oe-region',
      'oe-commitment',
      'oe-companies-house',
      'oe-extra-key',
      'oe-extra-val',
    ];

    function scheduleScan() {
      if (moderationScanTimer) clearTimeout(moderationScanTimer);
      moderationScanTimer = setTimeout(function () {
        refreshModerationWarnings(!oeShowGlobalHints());
      }, 280);
    }

    fields.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', scheduleScan);
      el.addEventListener('change', scheduleScan);
    });

    document.querySelectorAll('#oe-type-group input[name="oe-type"]').forEach((input) => {
      input.addEventListener('change', scheduleScan);
    });
  }

  function validatePayload(payload, isDraft) {
    if (!payload.title) return 'Enter an opportunity title.';
    if (isDraft) return '';
    if (!payload.types || !payload.types.length) return 'Select at least one format.';
    if (!payload.description) return 'Add a short description for the card.';
    if (!payload.host) return 'Enter your business or company name.';
    if (!payload.contactEmail) return 'Enter a contact email for enquiries.';
    if (isAffiliateStyleListing(payload.types)) {
      if (!payload.meta.some((m) => /^commission$/i.test(m.key))) {
        return 'Enter the commission (e.g. 20% recurring or £50 per sale).';
      }
      if (!payload.meta.some((m) => /^what you promote$/i.test(m.key))) {
        return 'Say what partners promote.';
      }
    } else if (!payload.meta.some((m) => /^investment$/i.test(m.key))) {
      return 'Enter the investment required.';
    }
    if (!getSelectedListingRegion()) {
      return 'Select the region where this opportunity is available.';
    }
    if (!isDraft && !hasListingImage(payload)) {
      return 'Add a business logo or cover photo before submitting.';
    }
    if (requiresFcaDisclaimer() && !payload.fcaDisclaimerAttested) {
      return 'Confirm this is not a regulated investment and you will not make guaranteed return claims.';
    }

    const scan = moderationScanInput(payload, { includeMissingFields: true });
    renderModerationWarnings(scan, false);
    if (scan && scan.blocking) {
      const first = scan.reasons && scan.reasons[0] ? scan.reasons[0].label : 'prohibited content';
      return 'Please fix the content issues flagged above before continuing — ' + first + '.';
    }

    return '';
  }

  async function saveOpportunity(options) {
    const publish = options && options.publish;
    showAlert('');

    if (!publish && opportunityListingIsLive(currentOpportunity)) {
      showAlert(
        'Use Submit changes for reapproval when you are ready. Your monthly subscription stays active — no extra payment.'
      );
      return;
    }

    const hasActiveListing =
      currentOpportunity && currentOpportunity.listingPaymentActive && editId;
    const awaitingPayment = opportunityAwaitingListingPayment(currentOpportunity);

    // Approved + unpaid → Stripe checkout (no terms re-prompt — already accepted at submit).
    if (publish && awaitingPayment) {
      if (!editId && !(currentOpportunity && currentOpportunity.id)) {
        showAlert('Save your listing before starting checkout.');
        return;
      }
      const payloadCheck = buildPayload('draft');
      if (requiresFcaDisclaimer()) {
        payloadCheck.fcaDisclaimerAttested = true;
      }
      const validationError = validatePayload(payloadCheck, false);
      if (validationError) {
        showAlert(validationError);
        oeFlowRevealAll = true;
        syncOpportunitySteps({ revealAll: true });
        scrollToValidationField(validationError);
        syncVisualRequirement(true);
        return;
      }
      await startListingCheckout(editId || currentOpportunity.id);
      return;
    }

    if (publish && window.HubOrganiserTerms) {
      try {
        await window.HubOrganiserTerms.requireAcceptance();
      } catch (e) {
        return;
      }
    }

    const updatingQueuedSubmission = isSubmittedAwaitingApproval(currentOpportunity);

    // hasActiveListing already computed above
    const payload = buildPayload(publish && hasActiveListing ? 'published' : 'draft');
    appendListingMediaUrls(payload);
    if (publish && (!hasActiveListing || opportunityListingIsLive(currentOpportunity))) {
      payload.submitForReview = true;
      payload.action = 'submit_for_review';
    }
    const validationError = validatePayload(
      payload,
      !publish && !updatingQueuedSubmission
    );
    if (validationError) {
      showAlert(validationError);
      oeFlowRevealAll = true;
      syncOpportunitySteps({ revealAll: true });
      scrollToValidationField(validationError);
      syncVisualRequirement(true);
      return;
    }

    const submitBtn = document.getElementById('oe-submit');
    const draftBtn = document.getElementById('oe-save-draft');
    const loading = window.organiserPageLoading;
    let redirecting = false;
    const submitLabel = submitBtn ? submitBtn.textContent : '';

    [submitBtn, draftBtn].forEach((b) => {
      if (b) b.disabled = true;
    });
    if (submitBtn && publish) {
      submitBtn.textContent = updatingQueuedSubmission ? 'Updating…' : 'Submitting…';
    }
    if (loading) {
      loading.show(
        publish
          ? hasActiveListing
            ? 'Submitting changes for reapproval'
            : updatingQueuedSubmission
              ? 'Updating submission'
              : 'Preparing submission'
          : updatingQueuedSubmission
            ? 'Saving changes'
            : 'Saving draft'
      );
    }

    try {
      if (photoFile) {
        payload.photoBase64 = await readFileAsBase64(photoFile);
        payload.photoMime = photoFile.type;
        payload.photoFilename = photoFile.name;
      }

      if (logoFile) {
        payload.logoBase64 = await readFileAsBase64(logoFile);
        payload.logoMime = logoFile.type;
        payload.logoFilename = logoFile.name;
      }

      if (loading && publish) {
        loading.show(
          hasActiveListing
            ? 'Submitting changes for reapproval'
            : updatingQueuedSubmission
              ? 'Updating submission'
              : 'Submitting for review'
        );
      } else if (loading && photoFile && logoFile) {
        loading.show(updatingQueuedSubmission ? 'Uploading images' : 'Uploading logo and cover');
      }

      let res;
      try {
        res = await saveOpportunityWithMedia(editId, payload);
      } catch (e) {
        showAlert((e && e.message) || 'Could not save opportunity');
        return;
      }

      if (!res.ok) {
        showAlert(opportunitySaveErrorMessage(res));
        return;
      }

      const opportunity = res.data.opportunity || {};
      currentOpportunity = opportunity;
      syncSavedOpportunityMedia(opportunity);
      syncListingStatusUi(opportunity);

      const openDaysSave = await saveOpenDaysForOpportunity(opportunity.id || editId);
      if (!openDaysSave.ok) {
        showAlert(
          (openDaysSave.message || 'Open days could not be saved.') +
            ' Your listing details were saved — fix open days and save again.'
        );
        return;
      }

      if (publish && !hasActiveListing) {
        const queued =
          Boolean(opportunity.reviewSubmittedAt) ||
          String(opportunity.approvalStatus || '').trim() === 'Pending Review';
        if (!queued) {
          showAlert(
            'Your listing saved but is not in the approval queue yet. Click Submit for approval again — if this keeps happening, contact support.'
          );
          return;
        }
      }

      if (!publish) {
        if (!editId && opportunity.id) {
          if (isEmbedDrawer && window.parent && window.parent !== window) {
            window.parent.postMessage(
              { type: 'hub-opportunity-saved', draft: true, id: opportunity.id, title: opportunity.title || '' },
              window.location.origin
            );
            location.replace('/organiser/opportunity-edit?id=' + encodeURIComponent(opportunity.id) + '&embed=1');
            return;
          }
          location.href = '/organiser/opportunity-edit?id=' + encodeURIComponent(opportunity.id);
          return;
        }
        if (isEmbedDrawer && window.parent && window.parent !== window) {
          window.parent.postMessage(
            {
              type: 'hub-opportunity-saved',
              draft: true,
              id: opportunity.id || editId,
              title: opportunity.title || '',
            },
            window.location.origin
          );
          return;
        }
        showAlert(
          updatingQueuedSubmission
            ? 'Changes saved on this submission. It stays in the approval queue.'
            : 'Draft saved.'
        );
        resetFormBaseline();
        return;
      }

      if (hasActiveListing) {
        if (isEmbedDrawer && window.parent && window.parent !== window) {
          window.parent.postMessage(
            {
              type: 'hub-opportunity-saved',
              draft: false,
              pendingReview: true,
              id: opportunity.id || editId,
              title: opportunity.title || '',
            },
            window.location.origin
          );
          return;
        }
        showAlert(
          'Changes submitted for reapproval. Your current listing stays live until we approve — your subscription continues unchanged.'
        );
        resetFormBaseline();
        syncListingStatusUi(opportunity);
        return;
      }

      if (updatingQueuedSubmission) {
        if (isEmbedDrawer && window.parent && window.parent !== window) {
          window.parent.postMessage(
            {
              type: 'hub-opportunity-saved',
              draft: false,
              pendingReview: true,
              id: opportunity.id || editId,
              title: opportunity.title || '',
            },
            window.location.origin
          );
          return;
        }
        showAlert(submittedApprovalMessage(true));
        resetFormBaseline();
        syncListingStatusUi(opportunity);
        return;
      }

      if (isEmbedDrawer && window.parent && window.parent !== window) {
        window.parent.postMessage(
          {
            type: 'hub-opportunity-saved',
            draft: false,
            pendingReview: true,
            id: opportunity.id || editId,
            title: opportunity.title || '',
          },
          window.location.origin
        );
        return;
      }

      const submittedId = opportunity.id || editId;
      if (submittedId) {
        oeSkipUnloadGuard = true;
        redirecting = true;
        if (loading) loading.hide();
        location.replace(
          '/organiser/opportunity-edit?id=' +
            encodeURIComponent(submittedId) +
            '&submitted=1' +
            (isEmbedDrawer ? '&embed=1' : '')
        );
        return;
      }

      showAlert(submittedApprovalMessage());
      resetFormBaseline();
    } finally {
      if (!redirecting) {
        if (loading) loading.hide();
        [submitBtn, draftBtn].forEach((b) => {
          if (b) b.disabled = false;
        });
        if (submitBtn) submitBtn.textContent = submitLabel;
        syncPrimarySubmitButton();
      }
    }
  }

  async function init() {
    bindListingRegionPickers();

    const actions = window.HubOrganiserActions;
    if (actions) {
      const loggedIn = await actions.requireLogin('/organiser/opportunity-edit' + location.search);
      if (!loggedIn) return;
      try {
        await fetch('/api/auth/hub-mode', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'organiser' }),
        });
      } catch (e) {
        /* non-fatal */
      }
    }

    if (checkoutStart && editId) {
      document.body.classList.add('oe-checkout-start');
      const checkoutLoading = window.organiserPageLoading;
      if (checkoutLoading && checkoutLoading.show) {
        checkoutLoading.show('Opening secure checkout');
      }
    }

    bindLogoUpload();
    bindPhotoUpload();
    bindModerationScan();
    bindCompletenessScan();
    bindStepFeedbackClear();
    bindOpportunitySteps();
    bindUnsavedGuard();
    refreshModerationWarnings(true);
    refreshCompleteness();

    const investmentEl = document.getElementById('oe-investment');
    if (investmentEl) {
      investmentEl.addEventListener('input', function () {
        updateFcaAttestVisibility();
        syncInvestmentVatChip();
      });
      investmentEl.addEventListener('change', updateFcaAttestVisibility);
    }
    document.querySelectorAll('.oe-investment-chip').forEach((btn) => {
      btn.addEventListener('click', function () {
        const investmentEl = document.getElementById('oe-investment');
        if (!investmentEl) return;
        const action = btn.getAttribute('data-investment-action') || '';
        if (action === 'add-vat') {
          applyInvestmentVatSuffix(investmentEl);
        } else {
          const value = btn.getAttribute('data-investment-value') || '';
          if (value) investmentEl.value = value;
        }
        investmentEl.dispatchEvent(new Event('input', { bubbles: true }));
        investmentEl.focus();
        refreshCompleteness();
        updateFcaAttestVisibility();
        syncInvestmentVatChip();
      });
    });
    syncInvestmentVatChip();
    syncAffiliateFormMode();
    updateFcaAttestVisibility();
    syncOpportunitySteps();

    const backLink = document.getElementById('oe-back-link');
    if (backLink) {
      if (editId) {
        backLink.textContent = '← Back to My business opportunities';
      }
      backLink.addEventListener('click', function (e) {
        e.preventDefault();
        if (window.HubOrganiserActions && window.HubOrganiserActions.goToBusinessOpportunities) {
          window.HubOrganiserActions.goToBusinessOpportunities();
        } else {
          location.href = '/organiser/#business-overview';
        }
      });
    }

    updateListingPriceBreakdown();
    listingPaymentPanelVisible();
    syncPrimarySubmitButton();

    if (checkoutCancelled) {
      showAlert(
        'Checkout was cancelled. Your listing stays approved — pay via Stripe when you are ready to go live.'
      );
    }

    const loadWork = async () => {
      bindOpenDaysEditor();
      if (editId) {
        document.getElementById('oe-page-title').textContent = 'Edit opportunity';
        setOpenDaysSaveOnlyVisible(true);
        const res = await api('/api/organiser/opportunities?id=' + encodeURIComponent(editId));
        if (res.ok && res.data.opportunity) {
          prefillFromOpportunity(res.data.opportunity);
          await loadOpenDaysForEdit(editId);
        } else if (res.networkError || res.data.error === 'network_error') {
          showAlert(
            res.data.message ||
              'Connection interrupted while loading this listing — check your signal and refresh.'
          );
        } else {
          showAlert('Could not load this opportunity. Check you have access to this listing.');
        }
        return;
      }

      setOpenDaysSaveOnlyVisible(false);
      renderOpenDaysEditor([]);
      if (actions) {
        const session = await actions.fetchSession();
        const emailEl = document.getElementById('oe-email');
        if (emailEl && session?.user?.email && !emailEl.value) {
          emailEl.value = session.user.email;
        }
      }
    };

    const loading = window.organiserPageLoading;
    try {
      if (loading && loading.run) {
        await loading.run('Loading', loadWork);
      } else {
        if (loading) loading.show('Loading');
        try {
          await loadWork();
        } finally {
          if (loading) loading.hide();
        }
      }
    } catch (err) {
      showAlert(
        'Could not load this page — check your connection and refresh. ' +
          String((err && err.message) || '')
      );
    }

    document.getElementById('oe-unpublish-listing')?.addEventListener('click', function () {
      unpublishCurrentOpportunityListing().catch(function (err) {
        showAlert(String((err && err.message) || 'Could not unpublish listing.'), true);
      });
    });
    document.getElementById('oe-delete-draft')?.addEventListener('click', function () {
      deleteCurrentOpportunityDraft().catch(function (err) {
        showAlert(String((err && err.message) || 'Could not delete draft.'), true);
      });
    });
    document.getElementById('oe-manage-listing-billing')?.addEventListener('click', function () {
      openListingBillingPortal().catch(function (err) {
        showAlert(String((err && err.message) || 'Could not open billing.'), true);
      });
    });
    document.getElementById('oe-manage-billing-danger')?.addEventListener('click', function () {
      openListingBillingPortal().catch(function (err) {
        showAlert(String((err && err.message) || 'Could not open billing.'), true);
      });
    });
    function jumpToVatInvoices(e) {
      if (e) e.preventDefault();
      if (window.history && window.history.replaceState) {
        const next = new URL(window.location.href);
        next.hash = 'vat-invoices';
        window.history.replaceState(null, '', next.pathname + next.search + next.hash);
      } else {
        window.location.hash = 'vat-invoices';
      }
      loadListingVatInvoices({ force: true }).then(function () {
        maybeScrollToVatInvoices();
      });
    }
    document.getElementById('oe-view-vat-invoices')?.addEventListener('click', jumpToVatInvoices);
    document.getElementById('oe-vat-invoices-danger')?.addEventListener('click', jumpToVatInvoices);
    window.addEventListener('hashchange', function () {
      maybeScrollToVatInvoices();
    });
    document.getElementById('oe-pay-stripe')?.addEventListener('click', function () {
      const id = editId || (currentOpportunity && currentOpportunity.id);
      if (!id) {
        showAlert('Save your listing before starting checkout.');
        return;
      }
      startListingCheckout(id).catch(function (err) {
        showAlert(String((err && err.message) || 'Could not start checkout.'), true);
      });
    });

    syncOpportunitySteps({ revealAll: !!editId });
    resetFormBaseline();
    refreshListingPreview();
    refreshSubmitSummary();

    if (justSubmitted) {
      showAlert(submittedApprovalMessage());
      syncListingStatusUi(currentOpportunity);
      try {
        if (window.history && window.history.replaceState) {
          const clean = new URL(window.location.href);
          clean.searchParams.delete('submitted');
          window.history.replaceState({}, '', clean.pathname + clean.search + clean.hash);
        }
      } catch (e) {
        /* ignore */
      }
    }

    if (
      checkoutStart &&
      currentOpportunity &&
      opportunityAwaitingListingPayment(currentOpportunity)
    ) {
      clearCheckoutStartParam();
      await startListingCheckout(currentOpportunity.id || editId);
      return;
    }

    if (checkoutStart && editId && currentOpportunity) {
      const checkoutLoading = window.organiserPageLoading;
      if (checkoutLoading && checkoutLoading.hide) checkoutLoading.hide();
      document.body.classList.remove('oe-checkout-start');
      clearCheckoutStartParam();
      showAlert('This listing is not ready for payment yet — check its status in My business opportunities.');
    }

    notifyEmbedDrawerReady();
  }

  function notifyEmbedDrawerReady() {
    if (isEmbedDrawer && window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'hub-opportunity-drawer-ready' }, window.location.origin);
    }
  }

  document.getElementById('oe-form').addEventListener('submit', (e) => {
    e.preventDefault();
    saveOpportunity({ publish: true }).catch(function (err) {
      showAlert(String((err && err.message) || 'Could not save opportunity'));
    });
  });

  document.getElementById('oe-save-draft').addEventListener('click', () => {
    saveOpportunity({ publish: false }).catch(function (err) {
      showAlert(String((err && err.message) || 'Could not save draft'));
    });
  });

  function bootOpportunityEdit() {
    init().catch(function (err) {
      showAlert(
        'Could not open the opportunity editor — check your connection and refresh. ' +
          String((err && err.message) || '')
      );
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootOpportunityEdit);
  } else {
    bootOpportunityEdit();
  }
})();
