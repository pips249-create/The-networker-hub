/**
 * Calendar year shown on city / region / industry directory titles.
 * From December, promote next year once inventory has rolled forward.
 */
function directoryCalendarYear(now) {
  const d = now instanceof Date ? now : new Date();
  const y = d.getFullYear();
  if (d.getMonth() >= 11) return y + 1;
  return y;
}

module.exports = { directoryCalendarYear };
