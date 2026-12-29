// Actions the coordinator shares with sites that call it, such as Clinic A. They run in a
// hidden frame on the coordinator's own origin.
import { registerCoordinatorActions } from "../coordinator-actions.js";

export function registerActions(actions) {
  registerCoordinatorActions(actions, "bridge");
}
