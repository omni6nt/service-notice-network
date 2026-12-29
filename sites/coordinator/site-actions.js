// Actions for the coordinator's own page.
import { registerCoordinatorActions } from "./coordinator-actions.js";

export function registerActions(actions) {
  registerCoordinatorActions(actions, "local-only");
}
