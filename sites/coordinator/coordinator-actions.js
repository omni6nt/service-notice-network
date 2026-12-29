// The coordinator's two reads, for its own page and for sites that call it.
import { checkNotices } from "./check-notices.js";
import { CLINICS, RESULT_FIELD } from "./config.js";
import { APPROVED_FIELD } from "./lib/page-checks.js";

const NO_INPUT = { type: "object", properties: {}, additionalProperties: false };

export function registerCoordinatorActions(actions, availability) {
  const shared = {
    effect: "read",
    availability,
    // Both reads return public facts only.
    callerOrigins: availability === "bridge" ? ["*"] : [],
    inputSchema: NO_INPUT,
  };
  actions.register({
    ...shared,
    name: "list_clinics",
    description:
      "List the clinics this desk can ask, with each one's area and link. It does not say whether a clinic is open. Changes nothing.",
    execute: () => ({
      clinics: CLINICS.map(({ name, area, link }) => ({ name, area, link })),
      label: "Demonstration data. Not a real service.",
    }),
  });
  actions.register({
    ...shared,
    name: "check_notices",
    description:
      "Check the notices of the clinics already asked in this message, against each clinic's own published file. Takes no input: the notices arrive privately. Report effectiveStatus exactly. Changes nothing.",
    slyData: { reads: [APPROVED_FIELD, ...CLINICS.map((clinic) => clinic.noticeField)], writes: [RESULT_FIELD] },
    execute: async (_args, context) => {
      const clinics = await checkNotices(CLINICS, context?.slyData ?? {}, context?.slyData?.[APPROVED_FIELD]);
      return { clinics, sly_data: { [RESULT_FIELD]: { clinics } } };
    },
  });
}
