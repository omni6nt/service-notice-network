// Actions this clinic shares with other agent sites. They run in a hidden frame on this
// clinic's own origin.
import { noticeAction } from "../clinic-actions.js";

export function registerActions(actions) {
  actions.register(noticeAction("bridge"));
}
