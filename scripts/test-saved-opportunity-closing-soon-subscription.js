#!/usr/bin/env node
/**
 * Saved “closing soon” must not fire for monthly Stripe listings.
 * Run: node scripts/test-saved-opportunity-closing-soon-subscription.js
 */
const assert = require('assert');
const {
  hasActiveListingSubscription,
} = require('../api/_lib/favourite-opportunity-emails');
const fs = require('fs');
const path = require('path');

assert.strictEqual(
  hasActiveListingSubscription({ listing_stripe_subscription_id: 'sub_123' }),
  true,
  'active subscription should skip closing-soon'
);
assert.strictEqual(
  hasActiveListingSubscription({ listing_stripe_subscription_id: '  ' }),
  false,
  'blank subscription id is not active'
);
assert.strictEqual(
  hasActiveListingSubscription({ listing_stripe_subscription_id: null }),
  false,
  'prepaid / one-off listings can still get closing-soon'
);

const src = fs.readFileSync(
  path.join(__dirname, '../api/_lib/favourite-opportunity-emails.js'),
  'utf8'
);
assert.ok(
  /hasActiveListingSubscription\(opportunityRow\)/.test(src),
  'sendDueSavedOpportunityClosingEmails must skip subscribed listings'
);
assert.ok(
  /listing_stripe_subscription_id/.test(src),
  'favourite query must load listing_stripe_subscription_id'
);

const ownerSrc = fs.readFileSync(
  path.join(__dirname, '../api/_lib/opportunity-listing-reminders.js'),
  'utf8'
);
assert.ok(
  /hasListingSubscription\(row\)/.test(ownerSrc),
  'owner reminders already skip subscribed listings'
);

console.log('test-saved-opportunity-closing-soon-subscription: ok');
