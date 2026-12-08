/**
 * Venue TBC means we know the city and not the building.
 * The public page shows the city (or “Venue TBC”) and does not embed a map.
 * In-person listings with no street address / named venue also display as Venue TBC.
 * Do not promise that registrants will be told the building — many organisers never send it.
 */

function normalizeLocationText(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function isVenueTbcText(raw) {
  const s = normalizeLocationText(raw);
  if (!s) return false;
  if (
    s === 'tbc' ||
    s === 'tba' ||
    s === 'tbd' ||
    s === 'venue tbc' ||
    s === 'location tbc' ||
    s === 'venue tba' ||
    s === 'location tba' ||
    s === 'to be confirmed' ||
    s === 'to be announced'
  ) {
    return true;
  }
  return /\bvenue\s+tbc\b/.test(s) || /\blocation\s+tbc\b/.test(s) || /announced to registrants/.test(s);
}

function isPlaceholderLocationText(raw) {
  const s = normalizeLocationText(raw);
  if (!s) return true;
  return (
    isVenueTbcText(raw) ||
    s === 'coming soon' ||
    s === 'online' ||
    s === 'tbc' ||
    s === 'tba' ||
    s === 'tbd'
  );
}

function cityFromVenueTbcLabel(raw) {
  const original = String(raw || '').trim();
  if (!original || !isVenueTbcText(original)) return '';
  const paren = original.match(/^(.+?)\s*\(\s*venue\s+tbc\b/i);
  if (paren && paren[1].trim() && !isVenueTbcText(paren[1])) return paren[1].trim();
  const parts = original
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && !isVenueTbcText(part));
  return parts[0] || '';
}

function venueTbcRequested(body) {
  if (!body || typeof body !== 'object') return false;
  const flag = body.venue_tbc != null ? body.venue_tbc : body.venueTbc;
  if (flag === false || flag === 'false' || flag === 0 || flag === '0') return false;
  if (flag === true || flag === 'true' || flag === 1 || flag === '1') return true;
  return isVenueTbcText(body.venue);
}

function looksOnlineEvent(row) {
  if (!row || typeof row !== 'object') return false;
  if (row.venueTbc === true) return false;
  const format = normalizeLocationText(row.format || row.eventFormat || '');
  if (format === 'online' || format === 'virtual') return true;
  const meetingType = normalizeLocationText(row.meeting_type || row.meetingType || '');
  if (meetingType.includes('online') && !meetingType.includes('person')) return true;
  const mode = normalizeLocationText(row.attendance_mode || row.attendanceMode || '');
  if (mode === 'online' || mode === 'virtual') return true;
  if (String(row.meeting_link || row.meetingLink || '').trim()) {
    const venue = normalizeLocationText(row.venue || row.venueName || '');
    const address = normalizeLocationText(row.address || row.addressLine1 || '');
    if (!venue && !address) return true;
  }
  return false;
}

/**
 * True when the listing has a real building name or street address.
 * City / postcode alone is not enough — show Venue TBC instead.
 */
function hasConcreteVenue(row) {
  if (!row || typeof row !== 'object') return false;
  const city = normalizeLocationText(row.city);
  const address = String(row.address || row.addressLine1 || '').trim();
  if (address && !isPlaceholderLocationText(address)) {
    // Address that is only the city name does not count as a street.
    if (!city || normalizeLocationText(address) !== city) return true;
  }
  const venue = String(row.venue || row.venueName || '').trim();
  if (!venue || isPlaceholderLocationText(venue) || isVenueTbcText(venue)) return false;
  if (city && normalizeLocationText(venue) === city) return false;
  return true;
}

/**
 * In-person events without a building/address must read as Venue TBC publicly,
 * including when tickets are already sold and the organiser form is locked.
 * Copy is city / Venue TBC only — never claim the organiser will send the address.
 */
function eventIsVenueTbc(row) {
  if (!row || typeof row !== 'object') return false;
  if (row.venueTbc === true || row.venue_tbc === true) return true;
  if (looksOnlineEvent(row)) return false;
  const fields = [row.venue, row.venueName, row.location, row.locationShort, row.location_label];
  if (fields.some(isVenueTbcText)) return true;
  return !hasConcreteVenue(row);
}

/** Short location line for emails / tickets when the building is still TBC. */
function formatVenueTbcLocationLabel(row) {
  const city =
    String((row && row.city) || '').trim() ||
    cityFromVenueTbcLabel(row && row.venue) ||
    cityFromVenueTbcLabel(row && row.location_label) ||
    '';
  if (city) return city + ' (Venue TBC)';
  return 'Venue TBC';
}

/**
 * Collapse a listing to city-only. Clears street, postcode, and any pin.
 */
function applyVenueTbcFields(target, cityHint) {
  const row = target && typeof target === 'object' ? target : {};
  const city =
    String(cityHint || row.city || '').trim() ||
    cityFromVenueTbcLabel(row.venue) ||
    cityFromVenueTbcLabel(row.location_label) ||
    '';
  row.venue = 'Venue TBC';
  row.address = null;
  row.postcode = null;
  row.outcode = null;
  row.latitude = null;
  row.longitude = null;
  row.city = city || null;
  row.location_label = city || 'Venue TBC';
  return row;
}

module.exports = {
  isVenueTbcText,
  isPlaceholderLocationText,
  cityFromVenueTbcLabel,
  venueTbcRequested,
  applyVenueTbcFields,
  looksOnlineEvent,
  hasConcreteVenue,
  eventIsVenueTbc,
  formatVenueTbcLocationLabel,
};
