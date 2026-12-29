// Boots the official browser runtime in the page's #agent-app element.
import { boot } from "../runtime/index.js";
import { watchMessages } from "./page-checks.js";
import { showResults } from "./show-results.js";

const status = document.querySelector("#assistant-status");
try {
  const results = document.querySelector("#notice-results");
  const { engine } = await boot("#agent-app", {
    originUrl: new URL("..", import.meta.url).href,
    sandboxWorkerUrl: new URL("../runtime/sandbox-worker.js", import.meta.url).href,
  });
  watchMessages(engine, (state) => showResults(results, state), {
    self: location.host,
    through: (results.dataset.through ?? "").split(" ").filter(Boolean).map((origin) => new URL(origin).host),
  });
  status.textContent = "The assistant is ready.";
} catch (error) {
  status.textContent = `The assistant could not start: ${error.message}`;
}
