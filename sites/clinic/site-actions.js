// Actions for this clinic's own page.
import { noticeAction } from "./clinic-actions.js";

export function registerActions(actions) {
  actions.register(noticeAction("local-only"));
}
