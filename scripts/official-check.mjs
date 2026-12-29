// Runs the challenge's own Stage One checker on all four sites, on this computer.
//
//   node scripts/official-check.mjs <folder of a cognizant-ai-labs/agentic-web clone>
//
// It sends no real model request, so a PASS here does not cover a real model. The sites are
// built for http://localhost addresses, which the checker accepts for local sites. Notices
// need HTTPS, so they read as unknown in this build. The browser tests cover them.
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { buildSites } from "./build-sites.mjs";

const clone = process.argv[2];
if (!clone) {
  console.error("Usage: node scripts/official-check.mjs <agentic-web clone>");
  process.exit(2);
}
const skill = path.join(clone, "skills/agentify-website/scripts");
// localhost and 127.0.0.1 are different origins, and keep the runtime's local key cookie apart.
const origins = {
  coordinator: "http://localhost:8101",
  clinic_a: "http://127.0.0.1:8102",
  clinic_b: "http://127.0.0.1:8103",
  clinic_c: "http://127.0.0.1:8104",
};
const out = await mkdtemp(path.join(tmpdir(), "service-notice-official-"));
const servers = [];
let failures = 0;
const node = (...args) => spawnSync(process.execPath, args, { encoding: "utf8" });
function report(what, result, pattern) {
  const text = result.stdout + result.stderr;
  if (result.status !== 0) failures += 1;
  console.log(`${result.status === 0 ? "ok    " : "FAILED"} ${what}`);
  for (const line of text.split(/\r?\n/)) if (pattern.test(line)) console.log(`         ${line}`);
  if (result.status !== 0) console.log(text);
}

try {
  await buildSites({ out, origins });
  for (const [site, origin] of Object.entries(origins)) {
    const { hostname, port } = new URL(origin);
    servers.push(spawn(process.execPath, [path.join(skill, "serve_site.mjs"), path.join(out, site), "--port", port, "--open-as", hostname], { stdio: "ignore" }));
  }
  await sleep(1500);
  for (const [site, origin] of Object.entries(origins)) {
    report(`check_site.mjs ${site}`, node(path.join(clone, "conformance/check_site.mjs"), `${origin}/`, "--local-site", "--scripted-only"), /^(FAIL|REVIEW|WARN|Result)/);
  }
  const links = [["clinic_a", "coordinator", "continuity_desk"], ...["clinic_a", "clinic_b", "clinic_c"].map((id) => ["coordinator", id, id])];
  for (const [from, to, network] of links) {
    report(`check_partner.mjs ${from} -> ${to}`, node(path.join(skill, "check_partner.mjs"), `${origins[to]}/${network}`, "--origin", origins[from]), /^(OK|ERROR|WARNING)/);
  }
} finally {
  for (const server of servers) server.kill();
  await rm(out, { recursive: true, force: true });
}
console.log(failures === 0 ? "All official checks passed." : `${failures} official checks failed.`);
process.exitCode = failures === 0 ? 0 : 1;
