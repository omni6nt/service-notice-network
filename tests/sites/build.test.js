// Checks the built sites as files, without a browser.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { buildSites } from "../../scripts/build-sites.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const VENDOR = path.join(ROOT, "vendor/agentic-web");
let out;
let origins;

before(async () => {
  out = await mkdtemp(path.join(tmpdir(), "service-notice-build-"));
  ({ origins } = await buildSites({ out }));
});
after(() => rm(out, { recursive: true, force: true }));

const read = (...parts) => readFile(path.join(out, ...parts), "utf8");
const load = async (...parts) => JSON.parse(await read(...parts));
const module = (...parts) => import(pathToFileURL(path.join(out, ...parts)).href);

async function filesUnder(folder) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)).sort();
}

describe("the built sites", () => {
  test("the vendored official files are unmodified", async () => {
    const lines = (await readFile(path.join(VENDOR, "checksums.txt"), "utf8")).trim().split("\n");
    const listed = lines.map((line) => line.split("  "));
    const present = (await filesUnder(path.join(VENDOR, "skills")))
      .map((file) => path.relative(VENDOR, file).replaceAll(path.sep, "/"));
    assert.deepEqual(listed.map(([, file]) => file).sort(), present.sort());
    for (const [hash, file] of listed) {
      const bytes = await readFile(path.join(VENDOR, file));
      assert.equal(createHash("sha256").update(bytes).digest("hex"), hash, file);
    }
  });

  test("every site carries the same runtime and the Stage 1 validator, byte for byte", async () => {
    const runtime = path.join(VENDOR, "skills/agentify-website/runtime");
    const validator = await readFile(path.join(ROOT, "service-notice/src/validate-notice.js"), "utf8");
    for (const site of Object.keys(origins)) {
      assert.equal(await read(site, "lib/validate-notice.js"), validator);
      for (const file of await filesUnder(runtime)) {
        const relative = path.relative(runtime, file);
        assert.deepEqual(await readFile(path.join(out, site, "runtime", relative)), await readFile(file), relative);
      }
    }
  });

  test("every site uses closed mode and lists only the partners it needs", async () => {
    const expected = {
      coordinator: [origins.clinic_a, origins.clinic_b, origins.clinic_c],
      clinic_a: [origins.coordinator],
      clinic_b: [],
      clinic_c: [],
    };
    for (const [site, peers] of Object.entries(expected)) {
      const manifest = await load(site, "agent-manifest.json");
      assert.equal(manifest.peer_policy.mode, "closed");
      assert.deepEqual(manifest.allowed_peers, peers);
    }
  });

  test("every clinic notice is valid, synthetic and published on its own origin", async () => {
    const { validateNotice } = await module("clinic_a", "lib/validate-notice.js");
    for (const id of ["clinic_a", "clinic_b", "clinic_c"]) {
      const notice = await load(id, "service-notice.json");
      assert.deepEqual(validateNotice(notice, { fetchedFrom: `${origins[id]}/service-notice.json` }).errors, []);
      assert.equal(notice.synthetic, true);
      assert.match(notice.publisher.name, /\(fictional\)/);
    }
  });

  test("private fields are named one by one, never with a rule that passes everything", async () => {
    for (const [site, network] of [["coordinator", "continuity_desk"], ["clinic_a", "clinic_a"], ["clinic_b", "clinic_b"], ["clinic_c", "clinic_c"]]) {
      for (const agent of (await load(site, `${network}.network.json`)).tools) {
        for (const rule of Object.values(agent.allow ?? {})) {
          assert.ok(Array.isArray(rule.sly_data) && !rule.sly_data.includes("*"));
        }
      }
    }
  });
});

describe("checkNotices", () => {
  const B = () => load("clinic_b", "service-notice.json");
  /** Check clinic B when it handed over `received` and its site publishes `published`. */
  async function checkB({ received, published, clinics }) {
    const { checkNotices } = await module("coordinator", "check-notices.js");
    const { CLINICS } = await module("coordinator", "config.js");
    const fetched = [];
    const read = async (url) => {
      fetched.push(url);
      return published;
    };
    const fields = received === undefined ? {} : { service_notice_clinic_b: received };
    const results = await checkNotices(clinics ?? CLINICS.filter(({ id }) => id === "clinic_b"), fields, read);
    return { ...results[0], fetched };
  }
  const assertUnknown = (result, reason) => {
    assert.equal(result.effectiveStatus, "unknown");
    assert.equal(result.reason, reason);
    assert.equal(result.accepting, null);
  };

  test("a matching, current notice is reported as stated", async () => {
    const text = await read("clinic_b", "service-notice.json");
    const result = await checkB({ received: { text }, published: text });
    assert.equal(result.effectiveStatus, "limited");
    assert.deepEqual(result.accepting, { count: 3, unit: "sessions" });
    assert.match(result.label, /Demonstration data/);
    assert.deepEqual(result.fetched, [`${origins.clinic_b}/service-notice.json`]);
  });

  test("a clinic that was not contacted is unknown, and its file is not fetched", async () => {
    const result = await checkB({ published: await read("clinic_b", "service-notice.json") });
    assertUnknown(result, "not_contacted");
    assert.deepEqual(result.fetched, []);
  });

  test("a private copy that differs in one character is unknown", async () => {
    const text = await read("clinic_b", "service-notice.json");
    assertUnknown(await checkB({ received: { text: text.replace('"count": 3', '"count": 4') }, published: text }), "altered");
    for (const received of [{}, { text: null }, null, "x", { text: `${text} ` }]) {
      assertUnknown(await checkB({ received, published: text }), "altered");
    }
  });

  test("a missing, broken or expired published file is unknown", async () => {
    const notice = await B();
    const cases = [
      ["missing", null],
      ["invalid", "<h1>Not found</h1>"],
      ["invalid", JSON.stringify({ ...notice, status: "available" })],
      ["invalid", JSON.stringify({ ...notice, publisher: { ...notice.publisher, origin: origins.clinic_c } })],
      ["expired", JSON.stringify({ ...notice, expires_at: "2027-01-08T10:00:00+01:00" })],
      ["not_yet_effective", JSON.stringify({ ...notice, since: "2027-01-08T11:00:00+01:00" })],
    ];
    for (const [reason, text] of cases) {
      assertUnknown(await checkB({ received: { text }, published: text }), reason);
    }
  });
});

describe("reading a notice", () => {
  test("the demo time applies only to synthetic notices", async () => {
    const { evaluateForDemo } = await module("coordinator", "lib/read-notice.js");
    const from = `${origins.clinic_b}/service-notice.json`;
    const text = await read("clinic_b", "service-notice.json");
    const real = JSON.stringify({ ...JSON.parse(text), synthetic: false });
    const later = Date.parse("2027-06-01T00:00:00Z");
    assert.equal(evaluateForDemo(text, from, later).effectiveStatus, "limited");
    assert.equal(evaluateForDemo(real, from, later).reason, "expired");
    assert.equal(evaluateForDemo(real, from, Date.parse("2027-01-08T09:00:00Z")).effectiveStatus, "limited");
  });

  test("errors and failed requests give no text, and redirects are refused", async () => {
    const { fetchNoticeText } = await module("coordinator", "lib/read-notice.js");
    let options;
    const answer = (response) => async (_url, given) => {
      options = given;
      return response;
    };
    assert.equal(await fetchNoticeText("https://x.example/", answer(new Response("ok"))), "ok");
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    assert.equal(await fetchNoticeText("https://x.example/", answer(new Response("no", { status: 503 }))), null);
    assert.equal(await fetchNoticeText("https://x.example/", async () => { throw new TypeError("offline"); }), null);
  });
});
