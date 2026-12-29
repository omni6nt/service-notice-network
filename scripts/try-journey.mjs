// Runs the demonstration on this computer with a real AI model, so its behaviour and speed
// can be measured.
//
//   npm run try
//
// A Chrome window opens on Clinic A's page. You enter your own key there. It goes from the
// browser to your provider only. This script never reads it. Results are printed here.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { Chrome, findChrome } from "../tests/sites/harness/chrome.js";
import { TestWeb } from "../tests/sites/harness/web.js";
import { buildSites } from "./build-sites.mjs";

/** Runs in the page before its own scripts: count model requests, by address only. */
function countModelRequests() {
  window.__modelRequests = 0;
  const realFetch = window.fetch;
  window.fetch = (...args) => {
    if (String(args[0]?.url ?? args[0]).includes("/chat/completions")) window.__modelRequests += 1;
    return realFetch(...args);
  };
}

/** Runs in the page: note each message's time, tools and results. Holds no message text. */
function watchPage() {
  const engine = window.__nsweb?.engine;
  const results = document.querySelector("#notice-results");
  if (engine && results && !engine.__measured) {
    engine.__measured = true;
    window.__measured = [];
    let waiting = 0;
    const consent = engine.onConsent;
    engine.onConsent = async (info) => {
      const from = performance.now();
      try {
        return await consent(info);
      } finally {
        waiting += performance.now() - from;
      }
    };
    const runTurn = engine.runTurn;
    engine.runTurn = async (...args) => {
      const [from, before, tools] = [performance.now(), window.__modelRequests, []];
      waiting = 0;
      const start = engine.trace.start.bind(engine.trace);
      engine.trace.start = (type, detail) => {
        if (type === "tool") tools.push(detail.tool);
        return start(type, detail);
      };
      let error = null;
      try {
        return await runTurn(...args);
      } catch (problem) {
        error = String(problem.message).slice(0, 200);
        throw problem;
      } finally {
        engine.trace.start = start;
        const entry = {
          model: engine.modelOverride || "the site's default",
          seconds: Math.round((performance.now() - from - waiting) / 100) / 10,
          modelRequests: window.__modelRequests - before,
          tools,
          error,
        };
        const wait = setInterval(() => {
          if (results.textContent.startsWith("Checking")) return;
          clearInterval(wait);
          entry.shown = [...results.querySelectorAll("li")].map(({ dataset }) => `${dataset.host}: ${dataset.status} (${dataset.reason})`);
          window.__measured.push(entry);
        }, 100);
      }
    };
  }
  return (window.__measured ?? []).splice(0);
}

export async function tryJourney({ chromeOptions = { visible: true }, hosts = [], model = null, onPage = async () => {}, print = console.log } = {}) {
  const executable = findChrome();
  if (!executable) throw new Error("Chrome was not found. Set CHROME to its path.");
  const out = await mkdtemp(path.join(tmpdir(), "service-notice-try-"));
  let web, chrome;
  try {
    const { origins } = await buildSites({ out });
    const sites = Object.fromEntries(Object.entries(origins).map(([site, origin]) => [new URL(origin).host, path.join(out, site)]));
    web = await new TestWeb(sites).start();
    web.reset(model);
    chrome = await Chrome.start(executable, [...Object.keys(sites), ...hosts], web.port, { fingerprint: web.fingerprint, ...chromeOptions });
    const page = await chrome.open("about:blank");
    await page.beforeScripts(countModelRequests);
    await page.goTo(`${origins.clinic_a}/`);
    print(`A Chrome window is open on Clinic A's page.
1. Open "AI model settings", enter your key and save. Use a key with a low spending limit.
2. Ask: Dialysis has stopped here. Which other clinics have places?
3. Read each card, then choose Allow.
Results appear here after each message. Close the window to finish.
`);
    const ended = onPage(page).then(() => true, (error) => { print(error); return true; });
    for (let done = false; !done && chrome.process.exitCode === null; ) {
      done = await Promise.race([ended.then((value) => value && !chromeOptions.visible), sleep(500, false)]);
      const entries = await page.run(watchPage).catch((error) => {
        // Any other error means the page is loading, so try again.
        done ||= /Session with given id not found|Chrome has closed/.test(error.message);
        return null;
      });
      for (const entry of entries ?? []) print(JSON.stringify(entry, null, 2));
    }
  } finally {
    await chrome?.stop();
    await web?.stop();
    await rm(out, { recursive: true, force: true }).catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await tryJourney();
}
