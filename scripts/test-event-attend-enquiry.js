/**
 * Unit checks for Link Out attend enquiry helpers.
 * Run: node scripts/test-event-attend-enquiry.js
 */
const assert = require('assert');
const {
  emailFromMailtoUrl,
  isLinkOutEmailEvent,
  attendEnquiryRowToDto,
} = require('../api/_lib/event-attend-enquiry');

assert.strictEqual(emailFromMailtoUrl('sara@4nonline.biz'), 'sara@4nonline.biz');
assert.strictEqual(emailFromMailtoUrl('mailto:Sara@Example.COM'), 'sara@example.com');
assert.strictEqual(emailFromMailtoUrl('https://www.eventbrite.co.uk/e/test'), '');
assert.ok(
  isLinkOutEmailEvent({
    checkout_mode: 'external_link',
    external_booking_url: 'book@group.com',
  })
);
assert.ok(
  !isLinkOutEmailEvent({
    checkout_mode: 'external_link',
    external_booking_url: 'https://tickets.example.com',
  })
);

const dto = attendEnquiryRowToDto(
  {
    id: '11111111-1111-4111-8111-111111111111',
    event_id: '22222222-2222-4222-8222-222222222222',
    organiser_id: '33333333-3333-4333-8333-333333333333',
    organiser_email: 'org@example.com',
    attendee_name: 'Alex Example',
    attendee_email: 'alex@example.com',
    message: 'Hello',
    source: 'link_out_email',
    status: 'new',
    created_at: '2026-12-04T10:00:00.000Z',
    read_at: null,
    responded_at: null,
  },
  { title: 'Morning networking', starts_at: '2026-12-10T09:00:00.000Z', slug: 'morning-networking' }
);
assert.strictEqual(dto.eventTitle, 'Morning networking');
assert.strictEqual(dto.attendeeEmail, 'alex@example.com');
assert.strictEqual(dto.status, 'new');

console.log('All event attend enquiry checks passed.');
