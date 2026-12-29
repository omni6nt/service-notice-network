// Decides what each clinic's notice says. Code only: no model output is used here.
import { evaluateForDemo, fetchNoticeText } from "./lib/read-notice.js";

/**
 * Check every listed clinic.
 *
 * `received` holds the private fields that came back from clinics during this message. A
 * clinic without a field was not contacted, so its file is not fetched either: the visitor
 * did not approve it. For the others, the file is fetched again from the clinic's own
 * origin, because another partner could have written the field.
 *
 * @param {object[]} clinics Entries of config.js CLINICS.
 * @param {object} received The private fields, by name.
 * @param {typeof fetchNoticeText} read Fetches a notice's text. Replaced in tests.
 */
export async function checkNotices(clinics, received, read = fetchNoticeText) {
  return Promise.all(clinics.map((clinic) => checkOne(clinic, received, read)));
}

async function checkOne(clinic, received, read) {
  const base = { id: clinic.id, clinic: clinic.name, noticeUrl: clinic.noticeUrl };
  if (!Object.hasOwn(received, clinic.noticeField)) {
    return { ...base, ...unknown("not_contacted") };
  }
  const published = await read(clinic.noticeUrl);
  const { effectiveStatus, reason, accepting, label, details } = evaluateForDemo(published, clinic.noticeUrl);
  if (published !== null && received[clinic.noticeField]?.text !== published) {
    return { ...base, ...unknown("altered"), label };
  }
  return { ...base, effectiveStatus, reason, accepting, label, details };
}

function unknown(reason) {
  return { effectiveStatus: "unknown", reason, accepting: null, label: null, details: null };
}
