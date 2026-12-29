// Decides what this page shows about other clinics. It trusts only three things: the cards
// the visitor approved here, each clinic's own published file, and the Stage 1 validator.
// Agents and other sites, the coordinator included, can only suggest which clinics to check.
import { evaluateForDemo, fetchNoticeText } from "./read-notice.js";

/** The private field that tells the coordinator which sites the visitor approved. */
export const APPROVED_FIELD = "approved_sites";
const RESULT_FIELD = "checked_notices";
const NOTICE_PATH = "/service-notice.json";
const MOST_CLINICS = 20;

/**
 * Follow each message on the official engine, and report what may be shown for it.
 *
 * @param {object} engine The engine that boot() returns.
 * @param {(state: { phase: "none" | "checking" | "done", results: object[] }) => void} show
 * @param {{ self?: string, through?: string[], read?: typeof fetchNoticeText }} [options]
 *   self: this page's own host, which the list leaves out. through: hosts that only pass
 *   messages on, so they need no result of their own.
 */
export function watchMessages(engine, show, { self = "", through = [], read = fetchNoticeText } = {}) {
  let message = 0;
  let reported = null;
  // Always the same array: the engine passes it on by reference, so the coordinator sees an
  // approval given in the middle of a message. If that ever changes, the coordinator sees
  // no approvals and fetches nothing.
  const approved = [];

  const runTurn = engine.runTurn.bind(engine);
  engine.runTurn = async (text, options = {}) => {
    const current = (message += 1);
    reported = null;
    // Approvals last for one message, except where the visitor chose "Always allow".
    approved.length = 0;
    for (const [host, decision] of engine.consent) {
      if (decision === "always") approved.push(host);
    }
    show({ phase: "checking", results: [] });
    try {
      return await runTurn(text, { ...options, slyData: { ...options.slyData, [APPROVED_FIELD]: approved } });
    } finally {
      // Not awaited: a slow clinic must not hold up the chat's answer.
      checkReported(reported, [...approved], { self, through, read }).then((results) => {
        // Otherwise a newer message, or a new chat, has replaced this one.
        if (current === message) show({ phase: "done", results });
      });
    }
  };

  const onConsent = engine.onConsent;
  engine.onConsent = async (info) => {
    const current = message;
    const decision = await onConsent(info);
    if (current === message && (decision === "allow" || decision === "always")) {
      approved.push(info.peerOrigin);
    }
    return decision;
  };

  // Keep notice fields out of the chat's "Private to you" note, which would show raw text
  // that another site wrote. Not keeping them also means no old result can come back.
  const keepSlyData = engine.keepSlyData.bind(engine);
  engine.keepSlyData = (fields) => {
    reported = fields[RESULT_FIELD] ?? null;
    return keepSlyData(Object.fromEntries(
      Object.entries(fields).filter(([name]) => name !== RESULT_FIELD && !name.startsWith("service_notice_")),
    ));
  };

  const resetHistory = engine.resetHistory.bind(engine);
  engine.resetHistory = () => {
    message += 1;
    reported = null;
    resetHistory();
    show({ phase: "none", results: [] });
  };
}

/**
 * Check each reported clinic against its own published file.
 *
 * @param {unknown} reported What the coordinator's code reported. Not trusted.
 * @param {string[]} approved Hosts the visitor approved for this message.
 */
export async function checkReported(reported, approved, { self = "", through = [], read = fetchNoticeText } = {}) {
  const claims = new Map();
  for (const clinic of Array.isArray(reported?.clinics) ? reported.clinics.slice(0, MOST_CLINICS) : []) {
    const url = noticeUrl(clinic?.noticeUrl);
    if (url && url.host !== self && !claims.has(url.host)) claims.set(url.host, { url, status: clinic.effectiveStatus });
  }
  const results = await Promise.all([...claims].map(async ([host, { url, status }]) => {
    if (!approved.includes(host)) return unknown(host, "not_contacted");
    const { effectiveStatus, reason, accepting, label, details } = evaluateForDemo(await read(url.href), url.href);
    return {
      host, effectiveStatus, reason, accepting, label,
      expiresAt: details?.expires_at ?? null,
      differs: status !== effectiveStatus,
    };
  }));
  // An approved clinic that nobody reported on must not vanish from the list. Its address
  // came from a card, not from the coordinator's list, so it is not fetched.
  for (const host of new Set(approved)) {
    if (!claims.has(host) && !through.includes(host)) results.push(unknown(host, "no_result"));
  }
  return results;
}

/** Only a clinic's standard notice address is ever fetched, whatever was reported. */
function noticeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.href === `${url.origin}${NOTICE_PATH}` ? url : null;
  } catch {
    return null;
  }
}

function unknown(host, reason) {
  return { host, effectiveStatus: "unknown", reason, accepting: null, label: null, expiresAt: null, differs: false };
}
