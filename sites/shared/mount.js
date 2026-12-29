// Boots the official browser runtime in the page's #agent-app element.
import { boot } from "../runtime/index.js";

const status = document.querySelector("#assistant-status");
try {
  await boot("#agent-app", {
    originUrl: new URL("..", import.meta.url).href,
    sandboxWorkerUrl: new URL("../runtime/sandbox-worker.js", import.meta.url).href,
  });
  status.textContent = "The assistant is ready.";
} catch (error) {
  status.textContent = `The assistant could not start: ${error.message}`;
}
