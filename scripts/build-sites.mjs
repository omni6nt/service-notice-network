// Assembles the four sites into dist/, one folder per origin.
//
//   node scripts/build-sites.mjs [--origins <file>] [--out <folder>]
//
// Each folder is a complete static site: pages, actions, the Stage 1 validator, the
// unmodified official runtime, and network files made by the official build_network.mjs.
import { execFile } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SITES = path.join(ROOT, "sites");
const SKILL = path.join(ROOT, "vendor/agentic-web/skills/agentify-website");
const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));

export const noticeField = (id) => `service_notice_${id}`;

export async function buildSites({ out = path.join(ROOT, "dist"), origins } = {}) {
  const map = origins ?? (await readJson(path.join(SITES, "origins.json")));
  const clinics = await readJson(path.join(SITES, "clinics.json"));
  for (const id of ["coordinator", ...clinics.map((clinic) => clinic.id)]) {
    if (!map[id] || new URL(map[id]).origin !== map[id]) {
      throw new Error(`origins: ${id} needs an exact origin such as https://clinic.example`);
    }
  }
  await rm(out, { recursive: true, force: true });
  await buildCoordinator(path.join(out, "coordinator"), clinics, map);
  for (const clinic of clinics) {
    await buildClinic(path.join(out, clinic.id), clinic, map);
  }
  return { out, origins: map, clinics };
}

async function buildCoordinator(dir, clinics, origins) {
  const values = {};
  for (const { id, name } of clinics) {
    values[`origin_${id}`] = origins[id];
    values[`name_${id}`] = name;
  }
  await addFiles(dir, "coordinator", [
    "index.html", "site-actions.js", "coordinator-actions.js", "check-notices.js", "bridge/bridge-actions.js",
  ], values);
  const listed = clinics.map(({ id, name, area }) => ({
    id, name, area,
    link: `${origins[id]}/`,
    noticeUrl: `${origins[id]}/service-notice.json`,
    noticeField: noticeField(id),
  }));
  await writeFile(
    path.join(dir, "config.js"),
    `${GENERATED}export const RESULT_FIELD = "checked_notices";\n\nexport const CLINICS = ${JSON.stringify(listed, null, 2)};\n`,
  );
  await buildNetwork(dir, {
    network: "continuity_desk",
    source: "coordinator/network.hocon",
    values,
    brand: "Service Continuity Desk (demo)",
    frontMan: "continuity_coordinator",
    peers: clinics.map(({ id }) => origins[id]),
    actions: ["list_clinics", "check_notices"],
  });
}

async function buildClinic(dir, clinic, origins) {
  const values = { id: clinic.id, name: clinic.name, origin: origins[clinic.id], origin_coordinator: origins.coordinator };
  await addFiles(dir, "clinic", ["index.html", "site-actions.js", "clinic-actions.js", "bridge/bridge-actions.js"], values);
  await render(`clinic/notices/${clinic.id}.json`, path.join(dir, "service-notice.json"), values);
  const config = {
    id: clinic.id,
    name: clinic.name,
    noticeField: noticeField(clinic.id),
    links: { clinic: `${origins[clinic.id]}/`, ...(clinic.asksCoordinator ? { continuityDesk: `${origins.coordinator}/` } : {}) },
  };
  await writeFile(path.join(dir, "config.js"), `${GENERATED}export const CLINIC = ${JSON.stringify(config, null, 2)};\n`);
  await buildNetwork(dir, {
    network: clinic.id,
    source: clinic.asksCoordinator ? "clinic/network.asks-coordinator.hocon" : "clinic/network.hocon",
    values,
    brand: clinic.name,
    frontMan: `${clinic.id}_assistant`,
    peers: clinic.asksCoordinator ? [origins.coordinator] : [],
    actions: ["get_service_notice"],
  });
}

// The cruse block lets a model draw forms in the chat. It stays off so that no model can ask
// a patient for details.
const EXPECTED_WARNING =
  'WARNING: No "cruse" block. The render_cruse tool and generative UI context will be off.';

const GENERATED = "// Written by scripts/build-sites.mjs. Do not edit.\n";

async function addFiles(dir, site, files, values) {
  await mkdir(path.join(dir, "bridge"), { recursive: true });
  await mkdir(path.join(dir, "lib"), { recursive: true });
  for (const file of files) {
    await render(`${site}/${file}`, path.join(dir, file), values);
  }
  await cp(path.join(ROOT, "service-notice/src/validate-notice.js"), path.join(dir, "lib/validate-notice.js"));
  await cp(path.join(SITES, "shared/read-notice.js"), path.join(dir, "lib/read-notice.js"));
  await cp(path.join(SITES, "shared/mount.js"), path.join(dir, "lib/mount.js"));
  await cp(path.join(SKILL, "runtime"), path.join(dir, "runtime"), { recursive: true });
}

async function render(source, target, values) {
  const text = await readFile(path.join(SITES, source), "utf8");
  await writeFile(target, text.replace(/\{\{(\w+)\}\}/g, (whole, key) => {
    if (!Object.hasOwn(values, key)) {
      throw new Error(`${source}: no value for ${whole}`);
    }
    return values[key];
  }));
}

async function buildNetwork(dir, { network, source, values, brand, frontMan, peers, actions }) {
  const hocon = path.join(dir, `${network}.hocon`);
  const manifestFile = path.join(dir, "agent-manifest.json");
  await render(source, hocon, { ...values, network });
  await writeFile(path.join(dir, "links.json"), `${JSON.stringify({ version: 1, networks: { [network]: {} } }, null, 2)}\n`);
  const { parseHocon } = await import(pathToFileURL(path.join(SKILL, "runtime/hocon.js")).href);
  const { description, sample_queries } = parseHocon(await readFile(hocon, "utf8")).metadata;
  const router = "https://api.otari.ai/api/v1";
  await writeFile(manifestFile, `${JSON.stringify({
    brand,
    networks: [{ name: network, front_man: frontMan, hocon: `./${network}.network.json`, description, sample_queries }],
    llm_router: { base_url: router, mock: false, byok_router: router },
    allowed_peers: peers,
    peer_policy: {
      mode: "closed",
      deny_origins: [],
      note: peers.length ? "Calls only the sites in allowed_peers, after the visitor agrees." : "Calls no other site.",
    },
    agent_mcp: {
      protocol: "nsdeploy-agent-mcp/v1", network, front_man: frontMan, available: false,
      reason: "This is a static bundle; a public MCP facade requires an application host.",
    },
    linking: {
      protocol: "nsdeploy-link/v1",
      exports: [{ network, front_man: frontMan, aliases: [network, frontMan], url: network }],
      imports: [],
      link_updates: { mode: "browser-local" },
    },
    deployment: {
      mode: "static", self_contained_runtime: true, browser_mock: false,
      direct_byok: true, direct_mcp_requires_cors: true, public_mcp_facade: false,
    },
    actions: { version: 1, module: "./site-actions.js", bridge: "./bridge/action-bridge.html", agentTools: actions },
  }, null, 2)}\n`);
  const args = [path.join(SKILL, "scripts/build_network.mjs"), hocon, "--manifest", manifestFile];
  for (const extra of [[], ["--check"]]) {
    const { output, failed } = await run(process.execPath, [...args, ...extra]).then(
      ({ stdout, stderr }) => ({ output: stdout + stderr, failed: false }),
      (error) => ({ output: `${error.stdout}${error.stderr}`, failed: true }),
    );
    // Any warning but the expected one counts as a failure, so none goes unnoticed.
    const problems = output.split(/\r?\n/).filter((line) => /^(ERROR|WARNING):/.test(line) && line !== EXPECTED_WARNING);
    if (failed || problems.length > 0) {
      throw new Error(`build_network.mjs ${extra.join(" ")} on ${network}:\n${output}`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const option = (name) => {
    const at = process.argv.indexOf(name);
    return at > 0 ? path.resolve(process.argv[at + 1]) : undefined;
  };
  const originsFile = option("--origins");
  const { out, origins } = await buildSites({
    out: option("--out"),
    origins: originsFile ? await readJson(originsFile) : undefined,
  });
  console.log(`Built in ${out}:`);
  for (const [site, origin] of Object.entries(origins)) {
    console.log(`  ${site.padEnd(12)} ${origin}`);
  }
}
