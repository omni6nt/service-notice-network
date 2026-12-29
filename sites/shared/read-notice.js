// Fetches a published notice and evaluates it with the Stage 1 validator.
import { evaluateNoticeText } from "./validate-notice.js";

/**
 * The demo's fixed time. Demo notices have fixed dates, so on the real clock they would all
 * have expired before anyone looked at them.
 */
export const DEMO_NOW = "2027-01-08T10:00:00+01:00";

/**
 * Evaluate a notice. The demo time applies only to notices marked synthetic: a real notice
 * is always judged by the real clock.
 */
export function evaluateForDemo(text, fetchedFrom, realNow = Date.now()) {
  const result = evaluateNoticeText(text, { fetchedFrom, now: DEMO_NOW });
  return result.valid && !result.synthetic
    ? evaluateNoticeText(text, { fetchedFrom, now: realNow })
    : result;
}

/**
 * Fetch the raw text of a notice, or null when there is none.
 *
 * A redirect counts as "none". The visitor approved one origin, and following a redirect
 * could contact another.
 */
export async function fetchNoticeText(url, fetcher = fetch) {
  try {
    const response = await fetcher(url, {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}
