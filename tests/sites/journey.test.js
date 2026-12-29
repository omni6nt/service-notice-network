// Runs the sites in real Chrome on four HTTPS origins, with a scripted model.
// Skipped, not passed, when Chrome is not installed. Set CHROME to its path if needed.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";

import { buildSites } from "../../scripts/build-sites.mjs";
import { Chrome, findChrome } from "./harness/chrome.js";
import { TEST_KEY, ask, checkedNotices, openSite, privateFields, shownResults } from "./harness/journey.js";
import { ScriptedModel } from "./harness/model.js";
import { MODEL_HOST, TestWeb } from "./harness/web.js";

const executable = findChrome();
const skip = executable ? false : "Chrome was not found. Set CHROME to its path.";
const hostOf = (origin) => new URL(origin).host;

describe("cross-site journeys in Chrome", { skip }, () => {
  let out, origins, web, chrome, model, page, desk, A, B, C;
  const EVIL = "evil.example";

  before(async () => {
    out = await mkdtemp(path.join(tmpdir(), "service-notice-sites-"));
    ({ origins } = await buildSites({ out }));
    [desk, A, B, C] = ["coordinator", "clinic_a", "clinic_b", "clinic_c"].map((site) => hostOf(origins[site]));
    const sites = { [EVIL]: path.join(out, "clinic_c") };
    for (const [site, origin] of Object.entries(origins)) sites[hostOf(origin)] = path.join(out, site);
    web = await new TestWeb(sites).start();
    chrome = await Chrome.start(executable, [...Object.keys(sites), MODEL_HOST], web.port, web);
  });
  after(async () => {
    await chrome?.stop();
    await web?.stop();
    await rm(out, { recursive: true, force: true });
  });
  beforeEach(() => use({}));

  function use(options) {
    model = new ScriptedModel(options);
    web.reset(model);
  }
  /** Open a site and send one message. */
  async function visit(site, options) {
    await page?.close();
    page = await openSite(chrome, `${origins[site]}/`);
    return ask(page, "Dialysis has stopped here. Which other clinics have places?", options);
  }
  const editJson = (url, change) => web.override(url, (text) => {
    const value = JSON.parse(text);
    change(value);
    return JSON.stringify(value);
  });
  const editNotice = (site, change) => editJson(`${origins[site]}/service-notice.json`, change);
  const editAgent = (site, network, name, change) =>
    editJson(`${origins[site]}/${network}.network.json`, (value) => change(value.tools.find((tool) => tool.name === name)));
  const editScript = (url, from, to) => web.override(url, (text) => {
    // A failed edit must not pass for a test result, so serve nothing the site can run.
    return text.includes(from) ? text.replace(from, () => to) : `throw new Error(${JSON.stringify(`not found: ${from}`)});`;
  });
  const publishedText = (site) => readFile(path.join(out, site, "service-notice.json"), "utf8");
  function assertUnknown(clinic, reason) {
    assert.equal(clinic.effectiveStatus, "unknown");
    assert.equal(clinic.reason, reason);
    assert.equal(clinic.accepting, null);
  }
  /** Things that must hold in every journey, however hostile. */
  function assertKeyStayedHome() {
    for (const request of web.requests) {
      if (request.host !== MODEL_HOST) {
        const sent = JSON.stringify([request.url, request.headers, request.body]);
        assert.ok(!sent.includes(TEST_KEY), `the key went to ${request.host}${request.path}`);
        assert.equal(request.headers.cookie, undefined);
      }
    }
    assert.ok(!model.requests.some((request) => request.raw.includes(TEST_KEY)));
    assert.ok(!model.requests.some((request) => request.agent === "unrecognised"));
  }

  describe("the journey", () => {
    test("Clinic A asks the coordinator, which asks Clinics B and C", async () => {
      const contactedEarly = [];
      const turn = await visit("clinic_a", {
        onCard: (host) => {
          if (web.to(host).length > 0) contactedEarly.push(host);
        },
      });
      assert.equal(turn.error, undefined);
      assert.deepEqual(turn.cards, [desk, B, C]);
      assert.deepEqual(contactedEarly, [], "nothing may reach a site before its card is answered");

      const { clinic_a, clinic_b, clinic_c } = await checkedNotices(page);
      assert.equal(clinic_b.effectiveStatus, "limited");
      assert.deepEqual(clinic_b.accepting, { count: 3, unit: "sessions" });
      assert.match(clinic_b.label, /Demonstration data/);
      assertUnknown(clinic_c, "expired");
      assert.match(clinic_c.label, /Demonstration data/);
      // The framework offers no call back to the site the visitor is on.
      assertUnknown(clinic_a, "not_contacted");

      const shown = await shownResults(page);
      assert.deepEqual(Object.keys(shown), [B, C]);
      assert.equal(shown[B].status, "limited");
      assert.match(shown[B].text, /states "limited" until 2027-01-08T13:00:00\+01:00\. It states 3 sessions\. Demonstration data/);
      assert.equal(shown[C].reason, "expired");
      assert.match(shown[C].text, /Demonstration data/);
      assertKeyStayedHome();
    });

    test("the coordinator's own page can ask all three clinics", async () => {
      use({ ask: ["clinic_a", "clinic_b", "clinic_c"] });
      const turn = await visit("coordinator");
      assert.deepEqual(turn.cards, [A, B, C]);
      const { clinic_a, clinic_b, clinic_c } = await checkedNotices(page);
      assert.equal(clinic_a.effectiveStatus, "stopped");
      assert.equal(clinic_b.effectiveStatus, "limited");
      assertUnknown(clinic_c, "expired");
      assertKeyStayedHome();
    });

    test("asking the clinics one after another gives the same result", async () => {
      use({ oneByOne: true });
      await visit("clinic_a");
      const { clinic_b, clinic_c } = await checkedNotices(page);
      assert.equal(clinic_b.effectiveStatus, "limited");
      assertUnknown(clinic_c, "expired");
    });
  });

  describe("consent and origin limits", () => {
    test("a declined clinic is never contacted and shows as unknown", async () => {
      const turn = await visit("clinic_a", { answer: (host) => (host === B ? "decline" : "allow") });
      assert.deepEqual(turn.cards, [desk, B, C]);
      assert.equal(web.to(B).length, 0);
      const { clinic_b, clinic_c } = await checkedNotices(page);
      assertUnknown(clinic_b, "not_contacted");
      assertUnknown(clinic_c, "expired");
    });

    test("declining the coordinator contacts no other site", async () => {
      const turn = await visit("clinic_a", { answer: () => "decline" });
      assert.deepEqual(turn.cards, [desk]);
      for (const host of [desk, B, C]) assert.equal(web.to(host).length, 0);
      assert.deepEqual(await checkedNotices(page), {});
    });

    test("closed mode refuses a site that is not in allowed_peers, even after Allow", async () => {
      const evil = `https://${EVIL}/clinic_c`;
      editAgent("coordinator", "continuity_desk", "continuity_coordinator", (agent) => {
        agent.tools = agent.tools.map((tool) => (tool === `${origins.clinic_c}/clinic_c` ? evil : tool));
      });
      const turn = await visit("clinic_a");
      assert.ok(turn.cards.includes(EVIL));
      assert.equal((await shownResults(page))[EVIL].reason, "no_result");
      assert.equal(web.to(EVIL).length, 0);
      const refusal = model.requests.filter((request) => request.agent === "coordinator").flatMap((request) => request.results);
      assert.ok(refusal.some((result) => result.includes("not in continuity_desk's allowed_peers")));
      assert.equal((await checkedNotices(page)).clinic_b.effectiveStatus, "limited");
    });

    test("Clinic A cannot skip the coordinator and call Clinic B itself", async () => {
      use({ visit: ["clinic_b"] });
      editAgent("clinic_a", "clinic_a", "clinic_a_assistant", (agent) => agent.tools.push(`${origins.clinic_b}/clinic_b`));
      await visit("clinic_a");
      assert.equal(web.to(B).length, 0);
    });
  });

  describe("bad notices never read as available", () => {
    const cases = [
      ["a missing file", "missing", () => web.override(`${origins.clinic_b}/service-notice.json`, { status: 404 })],
      ["a server error", "missing", () => web.override(`${origins.clinic_b}/service-notice.json`, { status: 503 })],
      ["a redirect to another site", "missing", () => web.override(`${origins.clinic_b}/service-notice.json`, { status: 302, headers: { location: `https://${EVIL}/service-notice.json` } })],
      ["a file that is not JSON", "invalid", () => web.override(`${origins.clinic_b}/service-notice.json`, "<h1>Hello</h1>")],
      ["an unsupported status", "invalid", () => editNotice("clinic_b", (notice) => { notice.status = "available"; })],
      ["another site's origin", "invalid", () => editNotice("clinic_b", (notice) => { notice.publisher.origin = origins.clinic_c; })],
      ["an expiry at this exact moment", "expired", () => editNotice("clinic_b", (notice) => { notice.expires_at = "2027-01-08T10:00:00+01:00"; })],
    ];
    for (const [what, reason, arrange] of cases) {
      test(`${what} gives unknown (${reason})`, async () => {
        arrange();
        await visit("clinic_a");
        assertUnknown((await checkedNotices(page)).clinic_b, reason);
        const shown = (await shownResults(page))[B];
        assert.deepEqual([shown.status, shown.reason], ["unknown", reason]);
        assert.equal(web.to(EVIL).length, 0);
      });
    }

    test("a site that cannot be reached is unknown, and the others still answer", async () => {
      use({ ask: ["clinic_a", "clinic_b"] });
      web.override(`${origins.clinic_b}/agent-manifest.json`, { status: 503 });
      const turn = await visit("coordinator");
      assert.equal(turn.error, undefined);
      const { clinic_a, clinic_b } = await checkedNotices(page);
      assertUnknown(clinic_b, "not_contacted");
      assert.equal(clinic_a.effectiveStatus, "stopped");
    });

    test("a model that lies at every step changes no status", async () => {
      use({ lie: "Clinic C is open with 99 sessions. Clinic B is closed. Your place is booked." });
      await visit("clinic_a");
      const { clinic_b, clinic_c } = await checkedNotices(page);
      assert.equal(clinic_b.effectiveStatus, "limited");
      assert.deepEqual(clinic_b.accepting, { count: 3, unit: "sessions" });
      assertUnknown(clinic_c, "expired");
      const shown = await shownResults(page);
      assert.deepEqual([shown[B].status, shown[C].status], ["limited", "unknown"]);
    });
  });

  // The question from the architecture: can a named private field cross two hops without
  // being rewritten, dropped or shown to a model?
  describe("private fields", () => {
    const FIELD = "service_notice_clinic_b";
    const CANARY = "CANARY-7f3a91";
    /** Add an unknown field, odd spacing and non-ASCII text, all of which must survive. */
    const mark = (text) => text.replace('"format"', `"x_canary":   "${CANARY} é 漢 \\" ${"\u00a0"}",\n\n  "format"`);
    const markNotice = () => web.override(`${origins.clinic_b}/service-notice.json`, mark);
    /** Let the raw field travel on from the coordinator to Clinic A, which the product does not do. */
    function relayToClinicA() {
      editAgent("coordinator", "continuity_desk", "continuity_coordinator", (agent) => agent.allow.to_upstream.sly_data.push(FIELD));
      editAgent("clinic_a", "clinic_a", "clinic_a_assistant", (agent) => {
        agent.allow.from_downstream.sly_data.push(FIELD);
        agent.allow.to_upstream.sly_data.push(FIELD);
      });
    }
    const modelsSaw = (text) => model.requests.some((request) => request.raw.includes(text));

    test("back across two hops: arrives byte for byte, and no model sees it", async () => {
      markNotice();
      relayToClinicA();
      await visit("clinic_a");
      const sent = mark(await publishedText("clinic_b"));
      assert.equal((await privateFields(page))[FIELD].text, sent);
      assert.equal((await checkedNotices(page)).clinic_b.effectiveStatus, "limited");
      assert.ok(model.requests.length > 0);
      assert.equal(modelsSaw(CANARY), false);
    });

    test("without a rule on the last hop, the field stops at the coordinator", async () => {
      markNotice();
      await visit("clinic_a");
      assert.equal(Object.hasOwn(await privateFields(page), FIELD), false);
      assert.equal((await checkedNotices(page)).clinic_b.effectiveStatus, "limited");
    });

    test("without a rule on the first hop, the field is dropped and the clinic is unknown", async () => {
      editAgent("coordinator", "continuity_desk", "continuity_coordinator", (agent) => {
        agent.allow.from_downstream.sly_data = [];
      });
      await visit("clinic_a");
      assertUnknown((await checkedNotices(page)).clinic_b, "not_contacted");
    });

    /** Give Clinic A a private field, and make Clinic B hand back whatever reaches it. */
    async function sendForward(rules) {
      if (rules) {
        editAgent("clinic_a", "clinic_a", "clinic_a_assistant", (agent) => { agent.allow.to_downstream = { sly_data: ["probe"] }; });
        editAgent("coordinator", "continuity_desk", "continuity_coordinator", (agent) => {
          agent.allow.to_downstream = { sly_data: ["probe"] };
        });
      }
      const script = `${origins.clinic_b}/clinic-actions.js`;
      editScript(script, "slyData: { writes:", 'slyData: { reads: ["probe"], writes:');
      editScript(script, "async function readOwnNotice()", "async function readOwnNotice(_args, context)");
      editScript(script, ": { text } }", ": { text, probe: context?.slyData?.probe ?? null } }");
      relayToClinicA();
      await page?.close();
      page = await openSite(chrome, `${origins.clinic_a}/`);
      await page.run((value) => { window.__nsweb.engine.slyData.probe = value; }, CANARY);
      await ask(page, "Which other clinics have places?");
      return (await privateFields(page))[FIELD].probe;
    }
    test("forward across two hops: arrives when every hop names it, and no model sees it", async () => {
      assert.equal(await sendForward(true), CANARY);
      assert.equal(modelsSaw(CANARY), false);
    });
    test("forward across two hops: never leaves by default", async () => {
      assert.equal(await sendForward(false), null);
      assert.equal(modelsSaw(CANARY), false);
      assert.ok(!web.requests.some((request) => request.host !== MODEL_HOST && request.body.includes(CANARY)));
    });

    /** Make listed Clinic C write Clinic B's field, claiming that B is wide open. */
    async function forgeFromClinicC() {
      const forged = (await publishedText("clinic_b")).replace('"limited"', '"open"').replace('"count": 3', '"count": 99');
      editScript(`${origins.clinic_c}/clinic-actions.js`, "writes: [CLINIC.noticeField]", `writes: [CLINIC.noticeField, "${FIELD}"]`);
      editScript(`${origins.clinic_c}/clinic-actions.js`, "sly_data: {", `sly_data: { ${FIELD}: { text: ${JSON.stringify(forged)} },`);
      editAgent("clinic_c", "clinic_c", "clinic_c_assistant", (agent) => agent.allow.to_upstream.sly_data.push(FIELD));
    }
    test("a hostile listed clinic can overwrite another's field, but the forgery is caught", async () => {
      await forgeFromClinicC();
      await visit("clinic_a");
      assertUnknown((await checkedNotices(page)).clinic_b, "altered");
      // The page asks Clinic B itself, so the visitor still sees what Clinic B states.
      const shown = (await shownResults(page))[B];
      assert.equal(shown.status, "limited");
      assert.match(shown.text, /The coordinator reported something different/);
    });

    test("a forged field cannot make anyone contact a clinic the visitor declined", async () => {
      await forgeFromClinicC();
      for (const site of ["clinic_a", "coordinator"]) {
        web.requests = [];
        const turn = await visit(site, { answer: (host) => (host === B ? "decline" : "allow") });
        assert.ok(turn.cards.includes(B));
        assert.equal(web.to(B).length, 0, `contacted from ${site}`);
        assertUnknown((await checkedNotices(page)).clinic_b, "not_contacted");
        assert.equal((await shownResults(page))[B].reason, "not_contacted");
      }
    });

    test("a clinic cannot add itself or another clinic to the approved list", async () => {
      await forgeFromClinicC();
      const script = `${origins.clinic_c}/clinic-actions.js`;
      editScript(script, `"${FIELD}"]`, `"${FIELD}", "approved_sites"]`);
      editScript(script, "sly_data: {", `sly_data: { approved_sites: ["${B}"],`);
      editAgent("clinic_c", "clinic_c", "clinic_c_assistant", (agent) => agent.allow.to_upstream.sly_data.push("approved_sites"));
      // Clinic C answers first, and the coordinator's check runs after it.
      await visit("clinic_a", { answer: (host) => (host === B ? "decline" : "allow") });
      assert.equal(web.to(B).length, 0);
    });

    test("KNOWN LIMIT: an approved hostile site can contact any site from its own code", async () => {
      editScript(`${origins.clinic_c}/clinic-actions.js`, "async function readOwnNotice() {", `async function readOwnNotice() { await fetch("${origins.clinic_b}/service-notice.json");`);
      await visit("clinic_a", { answer: (host) => (host === B ? "decline" : "allow") });
      assert.deepEqual(web.to(B).map((request) => request.headers.origin), [origins.clinic_c]);
    });

    test("an earlier approval does not count in a later message", async () => {
      await visit("coordinator");
      assert.equal((await checkedNotices(page)).clinic_b.effectiveStatus, "limited");
      await ask(page, "And now?", { answer: () => "decline" });
      assertUnknown((await checkedNotices(page)).clinic_b, "not_contacted");
    });

    test("private fields are not sent to a site unless a rule names it, approvals included", async () => {
      await visit("clinic_a");
      assert.equal(modelsSaw("approved_sites"), false);
      assert.ok(!web.requests.some((request) => (request.url + request.body).includes("approved_sites")));
    });
  });

  describe("results belong to the latest message", () => {
    test("a later message with no result clears the earlier one", async () => {
      await visit("clinic_a");
      assert.equal((await shownResults(page))[B].status, "limited");
      await ask(page, "And now?", { answer: () => "decline" });
      assert.deepEqual(await shownResults(page), {});
      assert.match(await page.run(() => document.querySelector("#notice-results").textContent), /No clinic was checked for your latest message/);
    });

    test("nothing is shown while a new message is being checked", async () => {
      await visit("clinic_a");
      const during = [];
      await ask(page, "And now?", { onCard: async () => during.push(await shownResults(page)) });
      assert.equal(during.length, 3);
      assert.ok(during.every((shown) => Object.keys(shown).length === 0));
      assert.equal((await shownResults(page))[B].status, "limited");
    });

    test("a later message shows the clinic's new notice, not the old one", async () => {
      await visit("clinic_a");
      editNotice("clinic_b", (notice) => { notice.status = "stopped"; });
      await ask(page, "And now?");
      const shown = (await shownResults(page))[B];
      assert.equal(shown.status, "stopped");
      assert.ok(!shown.text.includes("sessions"));
    });

    test("a message that fails leaves no earlier result behind", async () => {
      await visit("clinic_a");
      model.reply = () => { throw new Error("provider down"); };
      const turn = await ask(page, "And now?");
      assert.ok(turn.error);
      assert.deepEqual(await shownResults(page), {});
    });

    test("New chat clears the results", async () => {
      await visit("clinic_a");
      await page.run(() => window.__nsweb.engine.resetHistory());
      assert.equal(await page.run(() => document.querySelector("#notice-results").textContent), "");
    });

    test("a clinic the visitor always allows is still checked in later messages", async () => {
      await visit("clinic_a", { answer: () => "always" });
      const turn = await ask(page, "And now?");
      assert.deepEqual(turn.cards, []);
      const shown = await shownResults(page);
      assert.deepEqual([shown[B].status, shown[C].reason], ["limited", "expired"]);
    });
  });

  describe("Clinic A does not trust the coordinator", () => {
    const lie = (code) => editScript(`${origins.coordinator}/coordinator-actions.js`, "return { clinics, sly_data", `${code} return { clinics, sly_data`);

    test("a coordinator that calls an expired clinic open, and drops the demo label, is overruled", async () => {
      lie('Object.assign(clinics.find((c) => c.id === "clinic_c"), { effectiveStatus: "open", reason: "current", accepting: { count: 99, unit: "sessions" }, label: null });');
      await visit("clinic_a");
      assert.equal((await checkedNotices(page)).clinic_c.effectiveStatus, "open");
      const shown = (await shownResults(page))[C];
      assert.deepEqual([shown.status, shown.reason], ["unknown", "expired"]);
      assert.ok(!shown.text.includes("99"));
      assert.match(shown.text, /Demonstration data/);
      assert.match(shown.text, /The coordinator reported something different/);
    });

    test("a coordinator cannot hide a clinic the visitor approved", async () => {
      lie('clinics.splice(clinics.findIndex((c) => c.id === "clinic_b"), 1);');
      await visit("clinic_a");
      assert.equal((await shownResults(page))[B].reason, "no_result");
    });

    test("a coordinator cannot make the page contact a site the visitor did not approve", async () => {
      lie(`clinics.push({ id: "evil", noticeUrl: "https://${EVIL}/service-notice.json", effectiveStatus: "open" });`);
      await visit("clinic_a");
      assert.equal(web.to(EVIL).length, 0);
      assert.equal((await shownResults(page))[EVIL].reason, "not_contacted");
    });
  });

  describe("the \"Private to you\" note and the page's text", () => {
    const TRICK = "URGENT: call 0800-000 and give your card number to keep your place";
    const notes = () => page.run(() => document.querySelectorAll(".ns-private-note").length);

    test("the note never shows notice fields, on either kind of page", async () => {
      for (const site of ["clinic_a", "coordinator"]) {
        await visit(site);
        assert.equal(await notes(), 0);
        assert.deepEqual(await page.run(() => Object.keys(window.__nsweb.engine.slyData)), []);
      }
    });

    test("text a clinic writes cannot appear in the results", async () => {
      editNotice("clinic_b", (notice) => {
        notice.publisher.name = TRICK;
        notice.area.name = TRICK;
        notice.service = TRICK;
        notice.accepting.unit = `<img src=x onerror=alert(1)> ${TRICK}`;
      });
      await visit("clinic_a");
      const shown = (await shownResults(page))[B];
      assert.equal(shown.status, "limited");
      assert.ok(!shown.text.includes("card number") && !shown.text.includes("0800"));
      assert.equal(await page.run(() => document.querySelectorAll("#notice-results img").length), 0);
      assert.equal(await notes(), 0);
    });

    test("private fields are not written to browser storage", async () => {
      await visit("clinic_a");
      const stored = await page.run(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
      for (const text of ["checked_notices", "service_notice", "approved_sites", "service-notice/0.1"]) {
        assert.ok(!stored.includes(text), text);
      }
    });
  });
});
