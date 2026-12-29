/**
 * Validator for the service-notice/0.1 format.
 *
 * No dependencies, no network access and no system clock: the caller supplies the notice,
 * the URL it was fetched from and the current time. The same inputs always give the same
 * result. Runs unchanged in Node.js and in browsers.
 *
 * The one rule behind the design: anything missing, malformed, mismatched or out of date
 * is "unknown". It is never "open".
 */

export const FORMAT = "service-notice/0.1";

export const STATUSES = Object.freeze(["open", "limited", "stopped"]);

export const UNKNOWN = "unknown";

/** Every display of a synthetic notice must show this text, or an equivalent. */
export const SYNTHETIC_LABEL = "Demonstration data. Not a real service.";

// RFC 3339 with an explicit offset. A time with no offset is ambiguous, so it is refused.
const TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

/**
 * Check a parsed notice against every format rule. Time does not matter here: an expired
 * notice can still be valid.
 *
 * @param {unknown} notice The parsed JSON value.
 * @param {{ fetchedFrom: string }} options The final URL the notice was read from, after
 *   any redirect.
 * @returns {{ valid: boolean, errors: { code: string, field: string, message: string }[] }}
 * @throws {TypeError} When fetchedFrom is not a URL. That is a mistake in the calling code,
 *   not in the notice.
 */
export function validateNotice(notice, options) {
  const fetchedOrigin = originOf(options?.fetchedFrom);
  const errors = [];
  const fail = (code, field, message) => errors.push({ code, field, message });

  if (!isObject(notice)) {
    fail("not_an_object", "", "The notice must be a JSON object.");
    return { valid: false, errors };
  }

  const format = own(notice, "format");
  if (format !== FORMAT) {
    fail("format", "format", `format must be exactly "${FORMAT}".`);
  }

  checkPublisher(own(notice, "publisher"), fetchedOrigin, fail);

  if (!isText(own(notice, "service"))) {
    fail("service", "service", "service must be a non-empty string.");
  }

  if (!STATUSES.includes(own(notice, "status"))) {
    fail("status", "status", `status must be one of: ${STATUSES.join(", ")}.`);
  }

  if (Object.hasOwn(notice, "accepting")) {
    checkAccepting(notice.accepting, fail);
  }

  checkArea(own(notice, "area"), fail);
  checkTimes(notice, fail);

  if (Object.hasOwn(notice, "synthetic") && typeof notice.synthetic !== "boolean") {
    fail("synthetic", "synthetic", "synthetic must be true or false when supplied.");
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Decide what a notice says at a given moment. Display code should use this result, not
 * the raw notice.
 *
 * The stated status applies from the later of `since` and `stated_at`, up to but not
 * including `expires_at`. Outside that window, and for any missing or invalid notice,
 * effectiveStatus is "unknown".
 *
 * @param {unknown} notice The parsed JSON value. null or undefined means none was found.
 * @param {{ fetchedFrom: string, now: Date | number | string }} options The final URL the
 *   notice was read from, and the current time as a Date, epoch milliseconds or a timestamp
 *   with an offset.
 * @returns {object} See service-notice/README.md for each field.
 * @throws {TypeError} When now or fetchedFrom is missing or unusable.
 */
export function evaluateNotice(notice, options) {
  const now = instantOf(options?.now);
  originOf(options?.fetchedFrom); // Reject a bad call even when there is no notice.

  if (notice === null || notice === undefined) {
    return unknown("missing", [
      { code: "missing", field: "", message: "No notice was found." },
    ]);
  }

  const { valid, errors } = validateNotice(notice, options);
  if (!valid) {
    // Label it if it might be demo data, even though the notice cannot be used.
    const flag = isObject(notice) ? own(notice, "synthetic") : undefined;
    return unknown("invalid", errors, flag !== undefined && flag !== false);
  }

  const reason = windowReason(notice, now);
  const effectiveStatus = reason === "current" ? notice.status : UNKNOWN;
  const synthetic = notice.synthetic === true;
  const canAccept = effectiveStatus === "open" || effectiveStatus === "limited";

  return {
    effectiveStatus,
    reason,
    valid: true,
    errors: [],
    statedStatus: notice.status,
    // null means "not stated" or "not current". Never replace it with a guess.
    accepting:
      canAccept && Object.hasOwn(notice, "accepting")
        ? { count: notice.accepting.count, unit: notice.accepting.unit }
        : null,
    synthetic,
    label: synthetic ? SYNTHETIC_LABEL : null,
    // Known fields only. status and accepting are left out on purpose, so display code
    // cannot show an expired status by reading the wrong field.
    details: {
      publisher: { name: notice.publisher.name, origin: notice.publisher.origin },
      service: notice.service,
      area: { name: notice.area.name, lat: notice.area.lat, lon: notice.area.lon },
      since: notice.since,
      stated_at: notice.stated_at,
      expires_at: notice.expires_at,
    },
  };
}

/**
 * Evaluate the raw text of a fetched file. Text that is not JSON gives "unknown".
 *
 * @param {string | null | undefined} text The response body, or null when there was none.
 * @param {{ fetchedFrom: string, now: Date | number | string }} options As evaluateNotice.
 * @returns {object} The same result as evaluateNotice.
 */
export function evaluateNoticeText(text, options) {
  if (text === null || text === undefined) {
    return evaluateNotice(null, options);
  }
  let notice;
  try {
    notice = JSON.parse(text);
  } catch {
    evaluateNotice(null, options); // Still reject a bad call.
    return unknown("invalid", [
      { code: "malformed_json", field: "", message: "The notice is not valid JSON." },
    ]);
  }
  return evaluateNotice(notice, options);
}

/**
 * Read a timestamp strictly.
 *
 * @param {unknown} value An RFC 3339 timestamp with an offset or "Z".
 * @returns {number | null} Epoch milliseconds, or null when it is not a real instant.
 */
export function parseTimestamp(value) {
  const match = typeof value === "string" ? TIMESTAMP.exec(value) : null;
  if (!match) {
    return null;
  }
  const [year, month, day] = match.slice(1, 4).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return null; // Date.parse would silently roll 30 February into March.
  }
  const instant = Date.parse(value);
  return Number.isNaN(instant) ? null : instant;
}

function checkPublisher(publisher, fetchedOrigin, fail) {
  if (!isObject(publisher)) {
    fail("publisher", "publisher", "publisher must be an object with a name and an origin.");
    return;
  }
  if (!isText(own(publisher, "name"))) {
    fail("publisher_name", "publisher.name", "publisher.name must be a non-empty string.");
  }
  const origin = own(publisher, "origin");
  if (!isHttpsOrigin(origin)) {
    fail(
      "publisher_origin",
      "publisher.origin",
      "publisher.origin must be an HTTPS origin such as https://example.org, with no path or trailing slash.",
    );
  } else if (origin !== fetchedOrigin) {
    fail(
      "origin_mismatch",
      "publisher.origin",
      `publisher.origin is ${origin}, but the notice was fetched from ${fetchedOrigin}.`,
    );
  }
}

function checkAccepting(accepting, fail) {
  if (!isObject(accepting)) {
    fail("accepting", "accepting", "accepting must be an object with a count and a unit.");
    return;
  }
  const count = own(accepting, "count");
  if (!Number.isSafeInteger(count) || count < 0) {
    fail("accepting_count", "accepting.count", "accepting.count must be a whole number, 0 or more.");
  }
  if (!isText(own(accepting, "unit"))) {
    fail("accepting_unit", "accepting.unit", "accepting.unit must be a non-empty string.");
  }
}

function checkArea(area, fail) {
  if (!isObject(area)) {
    fail("area", "area", "area must be an object with a name, lat and lon.");
    return;
  }
  if (!isText(own(area, "name"))) {
    fail("area_name", "area.name", "area.name must be a non-empty string.");
  }
  if (!isNumberWithin(own(area, "lat"), 90)) {
    fail("area_lat", "area.lat", "area.lat must be a number from -90 to 90.");
  }
  if (!isNumberWithin(own(area, "lon"), 180)) {
    fail("area_lon", "area.lon", "area.lon must be a number from -180 to 180.");
  }
}

function checkTimes(notice, fail) {
  const times = {};
  for (const field of ["since", "stated_at", "expires_at"]) {
    times[field] = parseTimestamp(own(notice, field));
    if (times[field] === null) {
      fail(field, field, `${field} must be a real date and time with an offset, such as 2027-01-08T09:00:00+01:00.`);
    }
  }
  const { stated_at: stated, expires_at: expires } = times;
  if (stated !== null && expires !== null && expires <= stated) {
    fail("expiry_order", "expires_at", "expires_at must be later than stated_at.");
  }
}

function windowReason(notice, now) {
  if (now >= parseTimestamp(notice.expires_at)) {
    return "expired";
  }
  if (now < parseTimestamp(notice.stated_at) || now < parseTimestamp(notice.since)) {
    return "not_yet_effective";
  }
  return "current";
}

function unknown(reason, errors, synthetic = false) {
  return {
    effectiveStatus: UNKNOWN,
    reason,
    valid: false,
    errors,
    statedStatus: null,
    accepting: null,
    synthetic,
    label: synthetic ? SYNTHETIC_LABEL : null,
    details: null,
  };
}

function originOf(fetchedFrom) {
  try {
    return new URL(fetchedFrom).origin;
  } catch {
    throw new TypeError("fetchedFrom must be the full URL the notice was fetched from.");
  }
}

function instantOf(now) {
  const instant =
    now instanceof Date ? now.getTime() : typeof now === "number" ? now : parseTimestamp(now);
  if (!Number.isFinite(instant)) {
    throw new TypeError("now must be a valid Date, epoch milliseconds or a timestamp with an offset.");
  }
  return instant;
}

function isHttpsOrigin(value) {
  if (typeof value !== "string") {
    return false;
  }
  try {
    const url = new URL(value);
    // url.origin is the normal form, so this also refuses paths, credentials and slashes.
    return url.protocol === "https:" && url.origin === value;
  } catch {
    return false;
  }
}

function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function own(object, key) {
  return Object.hasOwn(object, key) ? object[key] : undefined;
}

function isText(value) {
  return typeof value === "string" && value.trim() !== "";
}

function isNumberWithin(value, limit) {
  return typeof value === "number" && value >= -limit && value <= limit;
}

function daysInMonth(year, month) {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}
