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
  async function checkB({ received, published, approved = ["clinic-b.example"] }) {
    const { checkNotices } = await module("coordinator", "check-notices.js");
    const { CLINICS } = await module("coordinator", "config.js");
    const fetched = [];
    const read = async (url) => {
      fetched.push(url);
      return published;
    };
    const fields = received === undefined ? {} : { service_notice_clinic_b: received };
    const results = await checkNotices(CLINICS.filter(({ id }) => id === "clinic_b"), fields, approved, read);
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

  test("a clinic the visitor did not approve is not fetched, whatever its field says", async () => {
    const text = await read("clinic_b", "service-notice.json");
    for (const approved of [[], ["clinic-c.example"], null, undefined, "clinic-b.example", [`${origins.clinic_b}`]]) {
      const result = await checkB({ received: { text }, published: text, approved: approved === undefined ? null : approved });
      assertUnknown(result, "not_contacted");
      assert.deepEqual(result.fetched, []);
    }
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

describe("the page's own check", () => {
  const B = "clinic-b.example";
  const claim = (overrides = {}) => ({
    clinics: [{ noticeUrl: `${origins.clinic_b}/service-notice.json`, effectiveStatus: "limited", ...overrides }],
  });
  async function check(reported, approved, options = {}) {
    const { checkReported } = await module("clinic_a", "lib/page-checks.js");
    const fetched = [];
    const results = await checkReported(reported, approved, {
      read: async (url) => {
        fetched.push(url);
        return read("clinic_b", "service-notice.json");
      },
      ...options,
    });
    return { results, fetched };
  }

  test("the clinic's own file decides, and a different report is noted", async () => {
    const agreed = await check(claim(), [B]);
    assert.equal(agreed.results[0].effectiveStatus, "limited");
    assert.equal(agreed.results[0].differs, false);
    const lied = await check(claim({ effectiveStatus: "open", accepting: { count: 99, unit: "sessions" }, label: null }), [B]);
    assert.equal(lied.results[0].effectiveStatus, "limited");
    assert.deepEqual(lied.results[0].accepting, { count: 3, unit: "sessions" });
    assert.match(lied.results[0].label, /Demonstration data/);
    assert.equal(lied.results[0].differs, true);
  });

  test("a clinic that was not approved here is never fetched", async () => {
    const { results, fetched } = await check(claim(), []);
    assert.equal(results[0].reason, "not_contacted");
    assert.deepEqual(fetched, []);
  });

  test("only the standard notice address is ever fetched", async () => {
    for (const noticeUrl of [
      `${origins.clinic_b}/other.json`,
      `${origins.clinic_b}/service-notice.json?book=1`,
      `${origins.clinic_b}/service-notice.json#x`,
      `https://user:pass@${B}/service-notice.json`,
      `http://${B}/service-notice.json`,
      "javascript:alert(1)",
      null,
    ]) {
      const { results, fetched } = await check(claim({ noticeUrl }), [B]);
      assert.deepEqual(fetched, [], String(noticeUrl));
      assert.deepEqual(results.map(({ host, reason }) => [host, reason]), [[B, "no_result"]]);
    }
  });

  test("malformed reports give no results, and an approved clinic is never left out", async () => {
    for (const reported of [null, undefined, "x", {}, { clinics: "x" }, { clinics: [null, 1, {}] }]) {
      const { results } = await check(reported, [B, "desk.example"], { through: ["desk.example"] });
      assert.deepEqual(results.map(({ host, reason }) => [host, reason]), [[B, "no_result"]]);
    }
  });

  test("the page leaves itself out, and lists each clinic once", async () => {
    const twice = { clinics: [...claim().clinics, ...claim({ effectiveStatus: "open" }).clinics] };
    assert.equal((await check(twice, [B])).results.length, 1);
    assert.equal((await check(claim(), [], { self: B })).results.length, 0);
  });

  test("a check that finishes after a newer message or a new chat is discarded", async () => {
    const { watchMessages } = await module("clinic_a", "lib/page-checks.js");
    const shown = [];
    const waiting = [];
    const engine = {
      consent: new Map(),
      onConsent: async () => "allow",
      keepSlyData: () => [],
      resetHistory: () => {},
      runTurn: async () => {
        await engine.onConsent({ peerOrigin: B });
        engine.keepSlyData({ checked_notices: claim() });
      },
    };
    watchMessages(engine, (state) => shown.push(state), { read: () => new Promise((resolve) => waiting.push(resolve)) });
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    const text = await read("clinic_b", "service-notice.json");
    await engine.runTurn("first");
    await engine.runTurn("second");
    waiting[0](text);
    await settle();
    assert.ok(shown.every(({ phase }) => phase === "checking"), "the first message's result must not appear");
    waiting[1](text);
    await settle();
    assert.equal(shown.at(-1).phase, "done");
    await engine.runTurn("third");
    engine.resetHistory();
    waiting[2](text);
    await settle();
    assert.equal(shown.at(-1).phase, "none");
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
