/**
 * Opportunities listing catalog — shared by browse and detail pages.
 */
(function () {
  var TYPE_LABELS = {
    franchise: 'Franchise',
    'side-hustle': 'Side hustle',
    partnership: 'Partnership',
    affiliate: 'Affiliate',
    networking: 'Networking group / Ambassador',
    'network-marketing': 'Network marketing',
    'business-opportunity': 'Business opportunity',
    distributorship: 'Distributorship / Reseller',
  };

  /** Canonical category list — keep in sync with filter + add-listing selects. */
  var CATEGORY_OPTIONS = [
    { id: 'cleaning', label: 'Cleaning' },
    { id: 'home-services', label: 'Home services & trades' },
    { id: 'food', label: 'Food & Drink' },
    { id: 'retail', label: 'Retail & E-commerce' },
    { id: 'tech', label: 'Tech & Digital' },
    { id: 'health', label: 'Health & Fitness' },
    { id: 'medical', label: 'Medical & clinical' },
    { id: 'beauty', label: 'Beauty & Wellness' },
    { id: 'property', label: 'Property' },
    { id: 'automotive', label: 'Automotive' },
    { id: 'education', label: 'Education & Coaching' },
    { id: 'childcare', label: 'Childcare & Family' },
    { id: 'care', label: 'Care & support' },
    { id: 'finance', label: 'Finance, legal & admin' },
    { id: 'recruitment', label: 'Recruitment & staffing' },
    { id: 'pets', label: 'Pets & Animals' },
    { id: 'leisure', label: 'Leisure, travel & hospitality' },
    { id: 'networking', label: 'Networking' },
    { id: 'network-marketing', label: 'Network marketing' },
    { id: 'general', label: 'Other' },
  ];

  var CATEGORY_LABELS = CATEGORY_OPTIONS.reduce(function (acc, opt) {
    acc[opt.id] = opt.label;
    return acc;
  }, {});
  // Legacy category slug (avoided in forms — "mlm" tripped content moderation).
  CATEGORY_LABELS.mlm = 'Network marketing';

  var MLM_ASSET_SLUGS = {
    'VitaBlend UK': 'vitablend-uk',
    'GlowHaus Collective': 'glowhaus-collective',
    'PureEssence Oils': 'pureessence-oils',
    'SlimPath Nutrition': 'slimpath-nutrition',
    'Scent & Flame Co': 'scent-flame-co',
    'GreenLeaf CBD': 'greenleaf-cbd',
    'EcoShine Home': 'ecoshine-home',
    'LuxeLinks Jewellery': 'luxelinks-jewellery',
    'GlobeTrek Travel Club': 'globetrek-travel',
    'Bean & Boost Coffee': 'bean-boost-coffee',
    'MindFuel Academy': 'mindfuel-academy',
    'ActiveLife Sports Nutrition': 'activelife-sports',
  };

  function seedAssetSlug(seed) {
    if (seed.assetSlug) return String(seed.assetSlug).trim();
    return MLM_ASSET_SLUGS[seed.host] || '';
  }

  function seedLogoUrl(slug) {
    return slug ? '/assets/opportunities/logos/' + slug + '.svg' : '';
  }

  function seedCoverUrl(slug) {
    return slug ? '/assets/opportunities/covers/' + slug + '.svg' : '';
  }

  var SEED_LISTINGS = [];
  var loadedCatalog = [];

  var REGIONS = [
    'Yorkshire',
    'Manchester',
    'Birmingham',
    'London',
    'Bristol',
    'Scotland',
    'Wales',
    'Remote',
    'UK-wide',
    'Leeds',
    'Liverpool',
    'Newcastle',
  ];

  var THUMB_BY_TYPE = {
    franchise: { emoji: '🏢', gradient: 'linear-gradient(135deg,#fdf6e3,#f5e0a0)' },
    'side-hustle': { emoji: '💡', gradient: 'linear-gradient(135deg,#e6f7f5,#b2e8e2)' },
    partnership: { emoji: '🤝', gradient: 'linear-gradient(135deg,#eff6ff,#bfdbfe)' },
    affiliate: { emoji: '🔗', gradient: 'linear-gradient(135deg,#ecfeff,#a5f3fc)' },
    networking: { emoji: '🔗', gradient: 'linear-gradient(135deg,#fdf4ff,#e9d5ff)' },
    'network-marketing': { emoji: '🌐', gradient: 'linear-gradient(135deg,#eff6ff,#c7d2fe)' },
    distributorship: { emoji: '📦', gradient: 'linear-gradient(135deg,#fff7ed,#fed7aa)' },
    'business-opportunity': { emoji: '✦', gradient: 'linear-gradient(135deg,#ecfdf5,#a7f3d0)' },
  };

  var THUMB_BY_KEYWORD = [
    { match: /clean/i, emoji: '🧹', gradient: 'linear-gradient(135deg,#fdf6e3,#f5e0a0)' },
    { match: /food|kiosk|coffee|brew/i, emoji: '🥗', gradient: 'linear-gradient(135deg,#f0fdf4,#bbf7d0)' },
    { match: /photo|web|digital/i, emoji: '📸', gradient: 'linear-gradient(135deg,#e6f7f5,#b2e8e2)' },
    { match: /dog|groom|pet|paw/i, emoji: '🐾', gradient: 'linear-gradient(135deg,#fdf4ff,#e9d5ff)' },
    { match: /book|ledger|finance/i, emoji: '📊', gradient: 'linear-gradient(135deg,#f8fafc,#e2e8f0)' },
    { match: /gym|fit|fitness/i, emoji: '🏋️', gradient: 'linear-gradient(135deg,#ecfdf5,#a7f3d0)' },
    { match: /network/i, emoji: '🔗', gradient: 'linear-gradient(135deg,#fdf4ff,#e9d5ff)' },
    { match: /skin|beauty|tropic|cosmetic|wellness/i, emoji: '✨', gradient: 'linear-gradient(135deg,#fdf4ff,#fbcfe8)' },
    { match: /mlm|network marketing|consultant|ambassador|direct sales/i, emoji: '🌐', gradient: 'linear-gradient(135deg,#eff6ff,#c7d2fe)' },
  ];

  var CATEGORY_KEYWORDS = {
    cleaning: /clean/i,
    'home-services': /plumb|electric|garden|landscap|handyman|trade|builder|roof|paint|decor/i,
    food: /food|kiosk|coffee|brew|drink|restaurant|cafe|takeaway|franchise food/i,
    retail: /retail|shop|store|convenience|e[\s-]?commerce|vending/i,
    tech: /web|digital|photo|software|tech|it support/i,
    health: /gym|fit|fitness|health|physio|wellbeing clinic/i,
    beauty: /skin|beauty|tropic|cosmetic|wellness|salon|hair|nail/i,
    property: /property|estate agent|lettings|mortgage broker/i,
    automotive: /car|auto|mot|garage|vehicle|tyre|valet|car wash/i,
    education: /course|coach|training|academy|education|tutor/i,
    childcare: /child|nursery|babysit|family|parent|after school/i,
    pets: /dog|groom|pet|paw|animal|kennel|cattery/i,
    finance: /book|ledger|finance|account|payroll|tax/i,
    leisure: /travel|hotel|hospitality|leisure|holiday|tourism|entertainment/i,
    networking:
      /networking group|business networking|chamber of commerce|\bbni\b|networking club|referral group|networking (?:chapter|franchise)|ambassador programme|ambassador program/i,
    'network-marketing':
      /mlm|multi[\s-]?level|network marketing|direct sales|independent consultant|team build|downline|upline|ambassador/i,
    guaranteed_income: /guaranteed\s+(income|earnings|profit|return)|passive income|financial freedom|unlimited income|quit your job/i,
    unregulated_investment: /crypto(?:currency)?|forex|binary option|unregulated investment|high[\s-]?yield|hyip|ponzi/i,
  };

  var CITY_SLUG_BY_NAME = {
    'central london': 'central-london',
    'north london': 'north-london',
    'south london': 'south-london',
    'east london': 'east-london',
    'west london': 'west-london',
    manchester: 'manchester',
    birmingham: 'birmingham',
    glasgow: 'glasgow',
    edinburgh: 'edinburgh',
    leeds: 'leeds',
    liverpool: 'liverpool',
    newcastle: 'newcastle',
    bristol: 'bristol',
    sheffield: 'sheffield',
    nottingham: 'nottingham',
    cardiff: 'cardiff',
    brighton: 'brighton',
    cambridge: 'cambridge',
    oxford: 'oxford',
    chester: 'chester',
    reading: 'reading',
    bournemouth: 'bournemouth',
    belfast: 'belfast',
    leicester: 'leicester',
    york: 'york',
    // County directory slugs — keep in sync with api/_lib/networking-county-sectors.js
    berkshire: 'berkshire',
    buckinghamshire: 'buckinghamshire',
    cambridgeshire: 'cambridgeshire',
    cheshire: 'cheshire',
    devon: 'devon',
    dorset: 'dorset',
    essex: 'essex',
    hampshire: 'hampshire',
    hertfordshire: 'hertfordshire',
    kent: 'kent',
    lancashire: 'lancashire',
    norfolk: 'norfolk',
    oxfordshire: 'oxfordshire',
    shropshire: 'shropshire',
    staffordshire: 'staffordshire',
    suffolk: 'suffolk',
    surrey: 'surrey',
    sussex: 'sussex',
    warwickshire: 'warwickshire',
    yorkshire: 'yorkshire',
  };

  /**
   * City hubs nested under each Opportunities / Events county page.
   * Keep aligned with NETWORKING_COUNTY_META.cities (+ Reading for Berkshire).
   */
  var COUNTY_NESTED_SLUGS = {
    berkshire: ['reading'],
    cambridgeshire: ['cambridge'],
    cheshire: ['chester'],
    dorset: ['bournemouth'],
    oxfordshire: ['oxford'],
    sussex: ['brighton'],
    yorkshire: ['leeds', 'sheffield', 'york'],
  };

  /**
   * Extra place names so a county landing matches town-labelled listings
   * (e.g. Maidenhead → Berkshire) even when citySlugs only has a town hub.
   */
  var COUNTY_PLACE_TERMS = {
    berkshire: ['reading', 'maidenhead', 'newbury', 'slough', 'windsor', 'bracknell', 'wokingham', 'ascot'],
    buckinghamshire: [
      'high wycombe',
      'aylesbury',
      'milton keynes',
      'amersham',
      'beaconsfield',
      'marlow',
      'buckingham',
    ],
    cambridgeshire: ['cambridge', 'ely', 'peterborough', 'huntingdon', 'wisbech', 'st neots'],
    cheshire: ['chester', 'crewe', 'warrington', 'macclesfield', 'wilmslow', 'nantwich', 'congleton'],
    devon: ['exeter', 'plymouth', 'torquay', 'paignton', 'barnstaple', 'exmouth', 'newton abbot'],
    dorset: ['bournemouth', 'poole', 'dorchester', 'weymouth', 'christchurch', 'bridport'],
    essex: ['chelmsford', 'colchester', 'southend', 'basildon', 'harlow', 'brentwood', 'clacton'],
    hampshire: ['southampton', 'portsmouth', 'winchester', 'basingstoke', 'fareham', 'eastleigh'],
    hertfordshire: ['st albans', 'watford', 'hertford', 'hemel hempstead', 'stevenage', 'hatfield'],
    kent: ['canterbury', 'maidstone', 'tunbridge wells', 'ashford', 'dartford', 'rochester', 'folkestone'],
    lancashire: ['preston', 'blackpool', 'burnley', 'lancaster', 'blackburn', 'chorley', 'lytham'],
    norfolk: ['norwich', "king's lynn", 'kings lynn', 'great yarmouth', 'thetford', 'dereham'],
    oxfordshire: ['oxford', 'banbury', 'abingdon', 'witney', 'bicester', 'didcot'],
    shropshire: ['shrewsbury', 'telford', 'ludlow', 'oswestry', 'bridgnorth'],
    staffordshire: ['stoke', 'stafford', 'lichfield', 'burton', 'tamworth', 'newcastle-under-lyme'],
    suffolk: ['ipswich', 'bury st edmunds', 'lowestoft', 'felixstowe', 'newmarket', 'sudbury'],
    surrey: ['guildford', 'woking', 'reigate', 'epsom', 'kingston', 'redhill', 'farnham'],
    sussex: ['brighton', 'worthing', 'eastbourne', 'chichester', 'hastings', 'crawley', 'horsham'],
    warwickshire: ['warwick', 'leamington', 'stratford', 'nuneaton', 'rugby', 'kenilworth'],
    yorkshire: [
      'leeds',
      'sheffield',
      'york',
      'bradford',
      'huddersfield',
      'hull',
      'doncaster',
      'halifax',
      'harrogate',
      'ripon',
      'scarborough',
      'wakefield',
      'barnsley',
      'rotherham',
    ],
  };

  var COUNTY_SLUG_SET = Object.keys(COUNTY_PLACE_TERMS).reduce(function (acc, slug) {
    acc[slug] = true;
    return acc;
  }, {});

  var UMBRELLA_TO_SLUGS = {
    england: [
      'berkshire',
      'buckinghamshire',
      'cambridgeshire',
      'cheshire',
      'devon',
      'dorset',
      'essex',
      'hampshire',
      'hertfordshire',
      'kent',
      'lancashire',
      'norfolk',
      'oxfordshire',
      'shropshire',
      'staffordshire',
      'suffolk',
      'surrey',
      'sussex',
      'warwickshire',
      'yorkshire',
      'north-west',
      'north-east',
      'east-midlands',
      'west-midlands',
      'east-of-england',
      'south-east',
      'south-west',
      'london',
      'central-london',
      'north-london',
      'south-london',
      'east-london',
      'west-london',
      'birmingham',
      'bournemouth',
      'brighton',
      'bristol',
      'cambridge',
      'chester',
      'leeds',
      'leicester',
      'liverpool',
      'manchester',
      'newcastle',
      'nottingham',
      'oxford',
      'reading',
      'sheffield',
    ],
    yorkshire: ['leeds', 'sheffield', 'york'],
    'north yorkshire': ['yorkshire', 'leeds'],
    'south yorkshire': ['yorkshire', 'sheffield'],
    'west yorkshire': ['yorkshire', 'leeds'],
    'east yorkshire': ['yorkshire'],
    'east riding': ['yorkshire'],
    'north england': ['manchester', 'liverpool', 'newcastle', 'leeds', 'sheffield'],
    'north west': ['manchester', 'liverpool'],
    north: ['manchester', 'liverpool', 'newcastle', 'leeds', 'sheffield'],
    midlands: ['birmingham', 'nottingham'],
    'west midlands': ['birmingham'],
    'south england': [
      'bristol',
      'brighton',
      'oxford',
      'cambridge',
      'central-london',
      'north-london',
      'south-london',
      'east-london',
      'west-london',
    ],
    scotland: ['glasgow', 'edinburgh'],
    wales: ['cardiff'],
    'northern-ireland': ['belfast'],
    london: ['central-london', 'north-london', 'south-london', 'east-london', 'west-london'],
  };

  function metaVal(meta, keyRe) {
    for (var i = 0; i < (meta || []).length; i++) {
      if (keyRe.test(meta[i].key)) return String(meta[i].val || '');
    }
    return '';
  }

  function parseMoneyNumbers(raw) {
    var text = String(raw || '');
    if (!text.trim()) return [];
    var matches = text.match(/\d[\d,]*(?:\.\d+)?\s*[kKmMbB]?/g) || [];
    var nums = [];
    for (var i = 0; i < matches.length; i++) {
      var token = String(matches[i] || '').replace(/,/g, '').trim();
      var suffix = '';
      var m = token.match(/^(\d+(?:\.\d+)?)\s*([kKmMbB])?$/);
      if (!m) continue;
      var n = parseFloat(m[1], 10);
      if (!Number.isFinite(n)) continue;
      suffix = String(m[2] || '').toLowerCase();
      if (suffix === 'k') n *= 1000;
      else if (suffix === 'm') n *= 1000000;
      else if (suffix === 'b') n *= 1000000000;
      nums.push(Math.round(n));
    }
    return nums;
  }

  /** Starting / minimum investment from Investment meta (first figure in a range). */
  function parseInvestmentAmount(meta) {
    var raw = metaVal(meta, /^investment$/i);
    if (!raw) return null;
    var nums = parseMoneyNumbers(raw);
    return nums.length ? nums[0] : null;
  }

  /** Upper bound when Investment is a range; otherwise same as minimum. */
  function parseInvestmentAmountMax(meta) {
    var raw = metaVal(meta, /^investment$/i);
    if (!raw) return null;
    var nums = parseMoneyNumbers(raw);
    if (!nums.length) return null;
    return nums.length > 1 ? nums[nums.length - 1] : nums[0];
  }

  function parseInvestmentIncludes(raw) {
    return String(raw || '')
      .split(/\r?\n|;|•|·/)
      .map(function (s) {
        return s.replace(/^[\s\-*]+/, '').trim();
      })
      .filter(Boolean)
      .slice(0, 8);
  }

  function isScarcityMeta(key, val) {
    var k = String(key || '').toLowerCase();
    var v = String(val || '').toLowerCase();
    return (
      /left|spaces?|vans?|territor|slots?|available|remaining/.test(k) ||
      (/\d/.test(v) && /\bleft\b/.test(v))
    );
  }

  function inferCategory(item) {
    var text = (item.title + ' ' + item.desc + ' ' + item.host).toLowerCase();
    var keys = Object.keys(CATEGORY_KEYWORDS);
    for (var i = 0; i < keys.length; i++) {
      if (CATEGORY_KEYWORDS[keys[i]].test(text)) return keys[i];
    }
    return 'general';
  }

  function thumbFor(item) {
    var text = item.title + ' ' + item.desc;
    for (var i = 0; i < THUMB_BY_KEYWORD.length; i++) {
      if (THUMB_BY_KEYWORD[i].match.test(text)) return THUMB_BY_KEYWORD[i];
    }
    return THUMB_BY_TYPE[item.type] || THUMB_BY_TYPE.franchise;
  }

  function enrichFilterTags(item) {
    var tags = (item.tags || []).slice();
    var inv = item.investAmount;
    if (inv === null || inv === undefined || inv <= 0) {
      tags.push('on-request');
    } else if (inv <= 2500) tags.push('low-invest');
    else if (inv <= 10000) tags.push('mid-invest');
    else tags.push('high-invest');
    var loc = metaVal(item.meta, /^location$/i).toLowerCase();
    var searchBlob = (loc + ' ' + item.title + ' ' + item.desc).toLowerCase();
    if (/remote|online/.test(searchBlob)) tags.push('remote');
    if (/yorkshire|leeds/.test(searchBlob)) tags.push('yorkshire');
    if (/north|manchester|liverpool|newcastle/.test(searchBlob)) tags.push('north');
    if (/midlands|birmingham|west midlands/.test(searchBlob)) tags.push('midlands');
    if (/bristol|south west|southwest|south england/.test(searchBlob)) tags.push('south');
    if (/london/.test(searchBlob)) tags.push('london');
    if (/uk-wide|uk wide|your area|various/.test(searchBlob)) tags.push('uk-wide');
    var comm = metaVal(item.meta, /^commitment$/i).toLowerCase();
    if (/full/.test(comm)) tags.push('full-time');
    if (/part|flex|side|hustle|few hour|no fixed|no minimum/.test(comm)) tags.push('part-time');
    if (/event/.test(comm)) tags.push('event-based');
    listingCategories(item).forEach(function (cat) {
      if (cat && cat !== 'general') {
        var tag = 'cat-' + cat;
        if (tags.indexOf(tag) === -1) tags.push(tag);
      }
    });
    item.filterTags = tags;
    return deriveCitySlugs(item);
  }

  function normalizeCategoryId(raw) {
    var id = String(raw || '')
      .trim()
      .toLowerCase();
    if (!id) return '';
    if (id === 'mlm') return 'network-marketing';
    return id;
  }

  function listingCategories(item) {
    var ordered = [];
    var seen = {};
    function add(raw) {
      var id = normalizeCategoryId(raw);
      if (!id || seen[id]) return;
      seen[id] = true;
      ordered.push(id);
    }
    if (Array.isArray(item && item.categories)) {
      item.categories.forEach(add);
    }
    add(item && item.category);
    (item && item.tags ? item.tags : []).forEach(function (tag) {
      var t = String(tag || '').trim();
      if (/^cat-/.test(t)) add(t.slice(4));
    });
    return ordered.slice(0, 2);
  }

  function listingHasCategory(item, categoryId) {
    var id = normalizeCategoryId(categoryId);
    if (!id) return false;
    return listingCategories(item).indexOf(id) !== -1;
  }

  function deriveCitySlugs(item) {
    var loc = metaVal(item.meta, /^location$/i) || metaVal(item.meta, /territor/i);
    var blob = [loc, item.title, item.desc, (item.tags || []).join(' ')]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    var slugs = [];
    var seen = {};

    function add(slug) {
      if (!slug || seen[slug]) return;
      seen[slug] = true;
      slugs.push(slug);
    }

    if (/remote|online|uk-wide|uk wide|nationwide|anywhere|work from home|wfh|your area|various territor/.test(blob)) {
      item.matchesAllCities = true;
      item.citySlugs = [];
      return item;
    }

    Object.keys(CITY_SLUG_BY_NAME)
      .sort(function (a, b) {
        return b.length - a.length;
      })
      .forEach(function (name) {
        if (blob.indexOf(name) !== -1) add(CITY_SLUG_BY_NAME[name]);
      });

    Object.keys(UMBRELLA_TO_SLUGS)
      .sort(function (a, b) {
        return b.length - a.length;
      })
      .forEach(function (phrase) {
        if (phrase === 'london') return;
        if (blob.indexOf(phrase) !== -1) {
          UMBRELLA_TO_SLUGS[phrase].forEach(add);
          // Keep the umbrella key itself when it is a county slug so
          // /opportunities/networking/yorkshire matches Leeds-tagged rows.
          var phraseSlug = phrase.replace(/\s+/g, '-');
          if (COUNTY_SLUG_SET[phraseSlug]) add(phraseSlug);
        }
      });

    if (/tyne/.test(blob)) add('newcastle');
    if (/greater manchester/.test(blob)) add('manchester');

    // Town hubs also belong on their county page (Reading → Berkshire, etc.).
    Object.keys(COUNTY_NESTED_SLUGS).forEach(function (countySlug) {
      var hubs = COUNTY_NESTED_SLUGS[countySlug] || [];
      for (var h = 0; h < hubs.length; h++) {
        if (seen[hubs[h]]) {
          add(countySlug);
          break;
        }
      }
    });

    item.citySlugs = slugs;
    item.matchesAllCities = false;
    return item;
  }

  function isNetworkingCountySlug(slug) {
    return Boolean(COUNTY_SLUG_SET[String(slug || '').trim().toLowerCase()]);
  }

  function nestedSlugsForCounty(slug) {
    var key = String(slug || '')
      .trim()
      .toLowerCase();
    return (COUNTY_NESTED_SLUGS[key] || []).slice();
  }

  function placeTermsForCounty(slug) {
    var key = String(slug || '')
      .trim()
      .toLowerCase();
    return (COUNTY_PLACE_TERMS[key] || []).slice();
  }

  /** True when a listing belongs on /opportunities/networking/:county. */
  function listingMatchesCountySlug(item, countySlug, countyName) {
    var slug = String(countySlug || '')
      .trim()
      .toLowerCase();
    if (!item || !slug) return false;
    if (item.matchesAllCities) return true;
    if (item.citySlugs && item.citySlugs.indexOf(slug) !== -1) return true;

    var nested = COUNTY_NESTED_SLUGS[slug] || [];
    if (item.citySlugs && nested.length) {
      for (var i = 0; i < nested.length; i++) {
        if (item.citySlugs.indexOf(nested[i]) !== -1) return true;
      }
    }

    var hay = [
      item.locationLabel,
      item.searchText,
      item.title,
      item.desc,
      (item.tags || []).join(' '),
      (item.filterTags || []).join(' '),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    var name = String(countyName || slug)
      .trim()
      .toLowerCase();
    if (name && hay.indexOf(name) !== -1) return true;

    var terms = COUNTY_PLACE_TERMS[slug] || [];
    for (var t = 0; t < terms.length; t++) {
      if (terms[t] && hay.indexOf(terms[t]) !== -1) return true;
    }
    return false;
  }

  function locationLabel(item) {
    var loc = metaVal(item.meta, /^location$/i);
    if (!loc) loc = metaVal(item.meta, /territor/i);
    if (!loc) return 'UK';
    if (/remote/i.test(loc)) return 'Remote — UK';
    return loc;
  }

  function formatMetaDisplayValue(key, val) {
    var v = String(val || '').trim();
    if (!v || v === '—') return v;
    if (/^£/.test(v)) return v;
    var k = String(key || '').toLowerCase();
    if (/^investment/.test(k)) {
      if (/%/.test(v)) return v;
      if (/\d/.test(v)) return '£' + v;
    }
    return v;
  }

  function isLegacyAffiliatePartnership(item) {
    var types = [];
    if (item && item.type) types.push(String(item.type).toLowerCase());
    (item && item.tags ? item.tags : []).forEach(function (tag) {
      var t = String(tag || '').toLowerCase();
      if (t && types.indexOf(t) === -1) types.push(t);
    });
    if (types.indexOf('affiliate') !== -1) return false;
    if (types.indexOf('partnership') === -1) return false;
    var capitalOthers = [
      'franchise',
      'distributorship',
      'business-opportunity',
      'network-marketing',
    ];
    if (
      types.some(function (value) {
        return capitalOthers.indexOf(value) !== -1;
      })
    ) {
      return false;
    }
    if (!metaVal(item.meta, /^commission$/i)) return false;
    var amount = parseInvestmentAmount(item.meta);
    return !(amount != null && amount > 0);
  }

  function coerceLegacyAffiliateListing(item) {
    if (!isLegacyAffiliatePartnership(item)) return item;
    item.type = 'affiliate';
    item.tags = (item.tags || [])
      .map(function (t) {
        return String(t).toLowerCase() === 'partnership' ? 'affiliate' : t;
      })
      .filter(Boolean);
    if (item.tags.indexOf('affiliate') === -1) item.tags.push('affiliate');
    return item;
  }

  function isAffiliateStyleListing(item) {
    var types = [];
    if (item && item.type) types.push(String(item.type).toLowerCase());
    (item && item.tags ? item.tags : []).forEach(function (tag) {
      var t = String(tag || '').toLowerCase();
      if (t && types.indexOf(t) === -1) types.push(t);
    });
    if (isLegacyAffiliatePartnership(item)) return true;
    if (types.indexOf('affiliate') === -1) return false;
    var capital = [
      'franchise',
      'distributorship',
      'business-opportunity',
      'network-marketing',
      'partnership',
    ];
    return !types.some(function (value) {
      return capital.indexOf(value) !== -1;
    });
  }

  function cardDisplayMeta(item) {
    var meta = item.meta || [];
    var investment = null;
    var commission = null;
    var promote = null;
    var suits = null;
    var scarcity = null;
    var location = null;
    var extra = [];
    var affiliate = isAffiliateStyleListing(item);

    meta.forEach(function (m) {
      if (/^investment includes$/i.test(m.key)) return;
      if (/^companies house$/i.test(m.key)) return;
      if (/^cookie window$/i.test(m.key)) return;
      if (/^(return(\s+est\.?)?|earnings|revenue|income|profit)$/i.test(m.key)) return;
      if (/^investment$/i.test(m.key)) investment = m;
      else if (/^commission$/i.test(m.key)) commission = m;
      else if (/^what you promote$/i.test(m.key)) promote = m;
      else if (/^who it suits$/i.test(m.key)) suits = m;
      else if (isScarcityMeta(m.key, m.val)) scarcity = scarcity || m;
      else if (/^location$/i.test(m.key)) location = location || m;
      else extra.push(m);
    });

    if (affiliate) {
      var commitment = metaVal(meta, /^commitment$/i);
      var cookieWindow = metaVal(meta, /^cookie window$/i);
      var cookieRow = cookieWindow ? { key: 'Cookie window', val: cookieWindow } : null;
      var rows = [
        commission,
        promote || suits,
        cookieRow,
        scarcity || location || (commitment ? { key: 'Commitment', val: commitment } : null),
      ];
      return rows.filter(Boolean).slice(0, 4);
    }

    var row3 = scarcity || location || extra[0] || null;
    var row4 = null;
    if (scarcity && location) row4 = location;
    else if (extra.length) row4 = extra[0];

    var commitmentCap = metaVal(meta, /^commitment$/i);
    if (!row4 && commitmentCap) row4 = { key: 'Commitment', val: commitmentCap };

    return [investment, row3, row4].filter(Boolean).slice(0, 4);
  }

  function buildSearchText(item) {
    /* Omit synthetic filterTags (yorkshire, low-invest, …) — they are for chips
       only. Including them made "york" match any Leeds-tagged listing via "yorkshire". */
    return [item.title, item.host, item.desc, item.type, item.category, item.locationLabel]
      .concat(item.categories || [])
      .concat(item.tags || [])
      .concat((item.meta || []).map(function (m) {
        return m.key + ' ' + m.val;
      }))
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
  }

  function apiRowToSeed(row) {
    var slug = row.slug ? String(row.slug).trim() : '';
    if (!slug && row.title && window.HubPublicUrls && window.HubPublicUrls.slugifyTitle) {
      slug = window.HubPublicUrls.slugifyTitle(row.title);
    }
    return {
      id: row.id,
      slug: slug,
      type: row.type,
      tags: row.tags || [row.type],
      featured: Boolean(row.featured),
      featuredUntil: row.featuredUntil || row.featured_until || null,
      host: row.host || '',
      hostInitials: row.hostInitials || '',
      hostColor: row.hostColor || '',
      title: row.title || '',
      desc: row.desc || '',
      about: row.about || [],
      meta: row.meta || [],
      category: row.category || 'general',
      categories: Array.isArray(row.categories) ? row.categories.slice() : undefined,
      contactEmail: row.contactEmail || '',
      imageUrl: row.imageUrl || '',
      logoUrl: row.logoUrl || '',
      displayCoverUrl: row.displayCoverUrl || '',
      coverIsLogoFallback: Boolean(row.coverIsLogoFallback),
      claimable: Boolean(row.claimable),
      publishedAt: row.publishedAt || row.createdAt || null,
      createdAt: row.createdAt || null,
      hasOpenDay: Boolean(row.hasOpenDay || row.has_open_day),
      openDays: Array.isArray(row.openDays) ? row.openDays : Array.isArray(row.open_days) ? row.open_days : [],
    };
  }

  /** Hotlink hosts that Cloudflare / bot checks often break in the browser. */
  var PROXY_IMAGE_HOSTS = {
    'www.franchiselocal.co.uk': true,
    'franchiselocal.co.uk': true,
    'www.franchiseinfo.co.uk': true,
    'franchiseinfo.co.uk': true,
    'www.franchise-uk.co.uk': true,
    'franchise-uk.co.uk': true,
  };

  function displayImageUrl(url) {
    var raw = String(url || '').trim();
    if (!raw) return '';
    if (/^\/api\/public-image\?/i.test(raw)) return raw;
    try {
      var parsed = new URL(raw, window.location.origin);
      var host = String(parsed.hostname || '').toLowerCase();
      if (PROXY_IMAGE_HOSTS[host]) {
        return '/api/public-image?url=' + encodeURIComponent(parsed.toString());
      }
    } catch (e) {
      /* keep original */
    }
    return raw;
  }

  function normalizeListing(seed, index) {
    var item = Object.assign({}, seed);
    if (!item.id) item.id = 'opp-' + (index + 1);
    item.tags = (seed.tags || []).slice();
    item.meta = (seed.meta || []).map(function (m) {
      return { key: m.key, val: m.val };
    });
    item.about = (seed.about || []).slice();
    item = coerceLegacyAffiliateListing(item);
    var assetSlug = seedAssetSlug(seed);
    item.logoUrl = displayImageUrl(String(seed.logoUrl || seedLogoUrl(assetSlug) || '').trim());
    item.imageUrl = displayImageUrl(String(seed.imageUrl || seedCoverUrl(assetSlug) || '').trim());
    item.displayCoverUrl = displayImageUrl(
      String(seed.displayCoverUrl || item.imageUrl || item.logoUrl || '').trim()
    );
    item.coverIsLogoFallback =
      seed.coverIsLogoFallback === true ||
      (!String(seed.imageUrl || '').trim() && Boolean(item.displayCoverUrl));
    if (!item.imageUrl && item.displayCoverUrl) {
      item.imageUrl = item.displayCoverUrl;
    }
    item.investAmount = parseInvestmentAmount(item.meta);
    item.investAmountMax = parseInvestmentAmountMax(item.meta);
    item.investmentIncludes = parseInvestmentIncludes(metaVal(item.meta, /^investment includes$/i));
    item.categories = listingCategories({
      category: seed.category,
      categories: seed.categories,
      tags: item.tags,
    });
    if (!item.categories.length) {
      item.category = inferCategory(item);
      if (item.category) item.categories = [item.category];
    } else {
      item.category = item.categories[0];
    }
    item.thumb = thumbFor(item);
    item.locationLabel = locationLabel(item);
    item = enrichFilterTags(item);
    item.searchText = buildSearchText(item);
    item.openDays = Array.isArray(seed.openDays) ? seed.openDays.slice() : [];
    item.hasOpenDay = !!(seed.hasOpenDay || item.openDays.length);
    return item;
  }

  function expandCatalog(seeds, count) {
    var out = [];
    for (var i = 0; i < count; i++) {
      var seed = seeds[i % seeds.length];
      var item = normalizeListing(seed, i);
      if (i >= seeds.length) {
        var region = REGIONS[i % REGIONS.length];
        item.title = seed.title.replace(/—.*/, '— ' + region);
        if (item.meta.length > 2) {
          item.meta[2] = { key: 'Location', val: region };
        }
        item.featured = i < 3;
        item.investAmount = parseInvestmentAmount(item.meta);
        item.investAmountMax = parseInvestmentAmountMax(item.meta);
        item.locationLabel = locationLabel(item);
        item = enrichFilterTags(item);
        item.searchText = buildSearchText(item);
      }
      out.push(item);
    }
    return out;
  }

  function loadCatalog() {
    return loadedCatalog.slice();
  }

  function loadCatalogAsync(options) {
    options = options || {};
    var attempt = Number(options.attempt) || 0;
    var maxAttempts = options.maxAttempts != null ? Number(options.maxAttempts) : 3;

    function retry() {
      return new Promise(function (resolve) {
        var delay = Math.min(2500, 450 * Math.pow(2, attempt));
        setTimeout(function () {
          resolve(
            loadCatalogAsync({
              attempt: attempt + 1,
              maxAttempts: maxAttempts,
            })
          );
        }, delay);
      });
    }

    // Honour API Cache-Control (s-maxage / browser max-age) so browse revisits
    // do not re-download the full catalogue on every tab open.
    return fetch('/api/opportunities', { credentials: 'same-origin' })
      .then(function (res) {
        return res
          .json()
          .then(function (data) {
            return { ok: res.ok, status: res.status, data: data };
          })
          .catch(function () {
            return { ok: false, status: res.status, data: null };
          });
      })
      .then(function (result) {
        var data = result.data;
        if (!result.ok || !data || !data.ok || !Array.isArray(data.opportunities)) {
          if (attempt + 1 < maxAttempts) return retry();
          var err = new Error('opportunities_catalog_unavailable');
          err.code = 'opportunities_catalog_unavailable';
          err.status = result.status || 0;
          throw err;
        }
        loadedCatalog = data.opportunities.map(function (row, i) {
          return normalizeListing(apiRowToSeed(row), i);
        });
        var seenIds = {};
        loadedCatalog = loadedCatalog.filter(function (item) {
          var id = String(item.id || '');
          if (!id || seenIds[id]) return false;
          seenIds[id] = true;
          return true;
        });
        return loadedCatalog.slice();
      })
      .catch(function (err) {
        if (err && err.code === 'opportunities_catalog_unavailable') throw err;
        if (attempt + 1 < maxAttempts) return retry();
        var fail = new Error('opportunities_catalog_unavailable');
        fail.code = 'opportunities_catalog_unavailable';
        fail.cause = err;
        throw fail;
      });
  }

  function getBySlug(slug) {
    var key = String(slug || '').trim().toLowerCase();
    if (!key) return null;
    var catalog = loadCatalog();
    for (var i = 0; i < catalog.length; i++) {
      var item = catalog[i];
      if (String(item.slug || '').trim().toLowerCase() === key) return item;
      if (window.HubPublicUrls && window.HubPublicUrls.slugifyTitle) {
        var derived = window.HubPublicUrls.slugifyTitle(item.title);
        if (derived && derived === key) return item;
      }
    }
    return null;
  }

  function getById(id) {
    var key = String(id || '');
    if (!key) return null;
    var bySlug = getBySlug(key);
    if (bySlug) return bySlug;
    var catalog = loadCatalog();
    for (var i = 0; i < catalog.length; i++) {
      if (String(catalog[i].id || '') === key) return catalog[i];
    }
    return null;
  }

  function matchesLookup(item, lookup) {
    var key = String(lookup || '').trim().toLowerCase();
    if (!key || !item) return false;
    if (String(item.id || '').toLowerCase() === key) return true;
    if (String(item.slug || '').trim().toLowerCase() === key) return true;
    if (window.HubPublicUrls && window.HubPublicUrls.slugifyTitle) {
      var derived = window.HubPublicUrls.slugifyTitle(item.title);
      if (derived && derived.toLowerCase() === key) return true;
    }
    return false;
  }

  function fetchOpportunityRecord(lookup) {
    var key = String(lookup || '').trim();
    if (!key) return Promise.resolve(null);
    var query = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)
      ? 'id=' + encodeURIComponent(key)
      : 'slug=' + encodeURIComponent(key);
    return fetch('/api/opportunities?' + query, {
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then(function (res) {
        return res.json().then(function (data) {
          return { ok: res.ok, data: data };
        });
      })
      .then(function (result) {
        var data = result.data;
        if (result.ok && data && data.ok && data.opportunity) {
          var item = normalizeListing(apiRowToSeed(data.opportunity), 0);
          if (item && data.softLaunch) item._softLaunch = data.softLaunch;
          return item;
        }
        return null;
      });
  }

  function fetchOpportunityFromCatalog(lookup) {
    return fetch('/api/opportunities', { credentials: 'same-origin' })
      .then(function (res) {
        return res.json().then(function (data) {
          return { ok: res.ok, data: data };
        });
      })
      .then(function (result) {
        var data = result.data;
        if (!result.ok || !data || !data.ok || !Array.isArray(data.opportunities)) {
          return null;
        }
        for (var i = 0; i < data.opportunities.length; i++) {
          var row = data.opportunities[i];
          var item = normalizeListing(apiRowToSeed(row), i);
          if (matchesLookup(item, lookup)) return item;
        }
        return null;
      });
  }

  function fetchBySlugOrId(key, options) {
    options = options || {};
    var lookup = String(key || '').trim();
    if (!lookup) return Promise.resolve(null);
    if (!options.forceFresh) {
      var cached = getBySlug(lookup) || getById(lookup);
      if (cached) return Promise.resolve(cached);
    }
    return fetchOpportunityRecord(lookup)
      .then(function (item) {
        if (item) return item;
        if (options.forceFresh) return null;
        return fetchOpportunityFromCatalog(lookup);
      })
      .catch(function () {
        return null;
      });
  }

  function fetchById(id) {
    return fetchBySlugOrId(id);
  }

  function detailHref(item) {
    if (window.HubPublicUrls && window.HubPublicUrls.opportunityDetailHref) {
      return window.HubPublicUrls.opportunityDetailHref(item);
    }
    var id = typeof item === 'string' ? item : item && item.id;
    if (!id) return '/opportunities/';
    return '/opportunities/' + encodeURIComponent(id);
  }

  function typeClass(type) {
    var map = {
      'side-hustle': 'opp-type-sidehustle',
      partnership: 'opp-type-partnership',
      affiliate: 'opp-type-affiliate',
      networking: 'opp-type-networking',
      'network-marketing': 'opp-type-network-marketing',
      distributorship: 'opp-type-distributorship',
      'business-opportunity': 'opp-type-business',
    };
    return map[type] || 'opp-type-franchise';
  }

  function cookieWindowFromMeta(meta) {
    var C = window.HubOpportunityListingConstants;
    if (C && C.cookieWindowFromMeta) return C.cookieWindowFromMeta(meta);
    return metaVal(meta, /^cookie window$/i);
  }

  function affiliateCookieShortLabel(val) {
    var C = window.HubOpportunityListingConstants;
    if (C && C.affiliateCookieShortLabel) return C.affiliateCookieShortLabel(val);
    return String(val || '').trim();
  }

  function formatAffiliateCookieDisplay(val) {
    var C = window.HubOpportunityListingConstants;
    if (C && C.formatAffiliateCookieDisplay) return C.formatAffiliateCookieDisplay(val);
    var v = String(val || '').trim();
    return v ? 'Affiliate cookie window: ' + v + '.' : '';
  }

  window.HubOpportunitiesCatalog = {
    TYPE_LABELS: TYPE_LABELS,
    CATEGORY_OPTIONS: CATEGORY_OPTIONS,
    CATEGORY_LABELS: CATEGORY_LABELS,
    SEED_LISTINGS: SEED_LISTINGS,
    COUNTY_NESTED_SLUGS: COUNTY_NESTED_SLUGS,
    COUNTY_PLACE_TERMS: COUNTY_PLACE_TERMS,
    buildSearchText: buildSearchText,
    normalizeListing: normalizeListing,
    displayImageUrl: displayImageUrl,
    expandCatalog: expandCatalog,
    loadCatalog: loadCatalog,
    loadCatalogAsync: loadCatalogAsync,
    getById: getById,
    getBySlug: getBySlug,
    fetchById: fetchById,
    fetchBySlugOrId: fetchBySlugOrId,
    fetchOpportunityRecord: fetchOpportunityRecord,
    apiRowToSeed: apiRowToSeed,
    detailHref: detailHref,
    typeClass: typeClass,
    cardDisplayMeta: cardDisplayMeta,
    isAffiliateStyleListing: isAffiliateStyleListing,
    formatMetaDisplayValue: formatMetaDisplayValue,
    cookieWindowFromMeta: cookieWindowFromMeta,
    affiliateCookieShortLabel: affiliateCookieShortLabel,
    formatAffiliateCookieDisplay: formatAffiliateCookieDisplay,
    isScarcityMeta: isScarcityMeta,
    parseInvestmentAmount: parseInvestmentAmount,
    parseInvestmentAmountMax: parseInvestmentAmountMax,
    parseInvestmentIncludes: parseInvestmentIncludes,
    listingCategories: listingCategories,
    listingHasCategory: listingHasCategory,
    isNetworkingCountySlug: isNetworkingCountySlug,
    nestedSlugsForCounty: nestedSlugsForCounty,
    placeTermsForCounty: placeTermsForCounty,
    listingMatchesCountySlug: listingMatchesCountySlug,
    CATEGORY_KEYWORDS: CATEGORY_KEYWORDS,
  };

  window.hubOpportunityDetailHref = detailHref;
})();
