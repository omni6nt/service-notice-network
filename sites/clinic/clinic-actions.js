// The clinic's one capability: read this clinic's own published notice.
import { CLINIC } from "./config.js";
import { evaluateForDemo, fetchNoticeText } from "./lib/read-notice.js";

const NOTICE_URL = new URL("./service-notice.json", import.meta.url).href;

/**
 * Describe get_service_notice for the page ("local-only") or for other sites ("bridge").
 *
 * The model gets the evaluated facts. The raw file goes beside them in a private field,
 * which no model reads, so the caller can check it against the published file.
 */
export function noticeAction(availability) {
  return {
    name: "get_service_notice",
    description:
      "Read this clinic's own published service notice: its status, any places it states, and until when. Changes nothing. Call it before saying anything about the service.",
    effect: "read",
    availability,
    // The notice is a public file, so any site may ask for it.
    callerOrigins: availability === "bridge" ? ["*"] : [],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    slyData: { writes: [CLINIC.noticeField] },
    execute: readOwnNotice,
  };
}

async function readOwnNotice() {
  const text = await fetchNoticeText(NOTICE_URL);
  const { effectiveStatus, reason, accepting, label, details } = evaluateForDemo(text, NOTICE_URL);
  return {
    clinic: CLINIC.name,
    effectiveStatus,
    reason,
    accepting,
    label,
    details,
    links: CLINIC.links,
    // An object, because a null field would look as if this clinic was never asked.
    sly_data: { [CLINIC.noticeField]: { text } },
  };
}
