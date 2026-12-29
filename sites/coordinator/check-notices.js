// Decides what each clinic's notice says. Code only: no model output is used here.
import { evaluateForDemo, fetchNoticeText } from "./lib/read-notice.js";

/**
 * Check every listed clinic.
 *
 * A clinic's file is fetched only if the visitor approved that clinic for this message and
 * its private field came back. The field alone proves nothing, because another partner could
 * have written it. The list of approvals comes from the page the visitor is on, and the
 * network file lets no clinic write it. Without a list, nothing is fetched.
 *
 * @param {object[]} clinics Entries of config.js CLINICS.
 * @param {object} received The private fields, by name.
 * @param {unknown} approved The hosts the visitor approved.
 * @param {typeof fetchNoticeText} read Fetches a notice's text. Replaced in tests.
 */
export async function checkNotices(clinics, received, approved, read = fetchNoticeText) {
  const hosts = Array.isArray(approved) ? approved : [];
  return Promise.all(clinics.map((clinic) => checkOne(clinic, received, hosts, read)));
}

async function checkOne(clinic, received, approved, read) {
  const base = { id: clinic.id, clinic: clinic.name, noticeUrl: clinic.noticeUrl };
  const wasApproved = approved.includes(new URL(clinic.noticeUrl).host);
  if (!wasApproved || !Object.hasOwn(received, clinic.noticeField)) {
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
