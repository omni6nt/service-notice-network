import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, test } from "node:test";

import {
  SYNTHETIC_LABEL,
  evaluateNotice,
  evaluateNoticeText,
  parseTimestamp,
  validateNotice,
} from "../service-notice/src/validate-notice.js";
import { matchesSchema } from "./helpers/schema-check.js";

const ROOT = new URL("../", import.meta.url);
const FIXTURES = new URL("service-notice/fixtures/", ROOT);
const read = (path, base = FIXTURES) => readFileSync(new URL(path, base), "utf8");
const load = (path) => JSON.parse(read(path));
const SCHEMA = JSON.parse(read("service-notice/schema/service-notice.schema.json", ROOT));

// Every test names its own clock. Nothing here reads the system time.
const NOW = "2027-01-08T10:00:00+01:00";
const EXPIRY = "2027-01-08T13:00:00+01:00";
const BASE = load("valid-limited.json");
const FROM = "https://clinic-b.example/service-notice.json";

/** Copy the base notice with one field changed by its path. undefined removes the field. */
function withField(path, value) {
  const copy = structuredClone(BASE);
  const keys = path.split(".");
  const last = keys.pop();
  const target = keys.reduce((object, key) => object[key], copy);
  if (value === undefined) {
    delete target[last];
  } else {
    target[last] = value;
  }
  return copy;
}

const codes = (notice, fetchedFrom = FROM) =>
  validateNotice(notice, { fetchedFrom }).errors.map((error) => error.code);
const evaluate = (notice, now = NOW, fetchedFrom = FROM) => evaluateNotice(notice, { now, fetchedFrom });

function assertAccepted(notice) {
  assert.deepEqual(codes(notice), []);
  assert.ok(matchesSchema(notice, SCHEMA), "the schema should accept it too");
}

function assertRejected(notice, code) {
  assert.deepEqual(codes(notice), [code]);
  assertNeverAvailable(evaluate(notice), "invalid");
}

function assertNeverAvailable(result, reason) {
  assert.equal(result.effectiveStatus, "unknown");
  assert.equal(result.reason, reason);
  assert.equal(result.accepting, null);
}

describe("valid notices", () => {
  const cases = [
    ["valid-open.json", "open", null],
    ["valid-limited.json", "limited", { count: 3, unit: "sessions" }],
    ["valid-stopped.json", "stopped", null],
    ["valid-water-point.json", "limited", { count: 400, unit: "litres" }],
  ];
  for (const [file, status, accepting] of cases) {
    test(`${file} reads as ${status}`, () => {
      const notice = load(file);
      const result = evaluate(notice, NOW, `${notice.publisher.origin}/service-notice.json`);
      assert.equal(result.valid, true);
      assert.equal(result.effectiveStatus, status);
      assert.equal(result.reason, "current");
      assert.deepEqual(result.accepting, accepting);
      assert.deepEqual(result.errors, []);
    });
  }
});

describe("required fields", () => {
  const required = {
    format: "format",
    publisher: "publisher",
    "publisher.name": "publisher_name",
    "publisher.origin": "publisher_origin",
    service: "service",
    status: "status",
    area: "area",
    "area.name": "area_name",
    "area.lat": "area_lat",
    "area.lon": "area_lon",
    since: "since",
    stated_at: "stated_at",
    expires_at: "expires_at",
  };
  for (const [field, code] of Object.entries(required)) {
    test(`${field} missing or null is rejected`, () => {
      assertRejected(withField(field, undefined), code);
      assertRejected(withField(field, null), code);
      assert.equal(matchesSchema(withField(field, undefined), SCHEMA), false);
    });
  }

  test("every problem is reported, not only the first", () => {
    assert.deepEqual(codes({}), [
      "format", "publisher", "service", "status", "area", "since", "stated_at", "expires_at",
    ]);
  });

  test("inherited properties do not count as supplied", () => {
    assert.equal(validateNotice(Object.create(BASE), { fetchedFrom: FROM }).valid, false);
  });
});

describe("format, service and status", () => {
  test("only the exact format identifier is accepted", () => {
    for (const value of ["service-notice/0.2", "service-notice/0.1 ", "SERVICE-NOTICE/0.1", 0.1]) {
      assertRejected(withField("format", value), "format");
    }
  });

  test("service must hold visible text", () => {
    assertAccepted(withField("service", "borehole repair"));
    for (const value of ["", "  \n", 7, ["dialysis"]]) {
      assertRejected(withField("service", value), "service");
    }
  });

  test("status must match exactly", () => {
    for (const value of ["open", "limited", "stopped"]) {
      assertAccepted(withField("status", value));
    }
    for (const value of ["Open", "open ", "available", "closed", "unknown", "", true]) {
      assertRejected(withField("status", value), "status");
    }
  });
});

describe("publisher origin", () => {
  test("a canonical HTTPS origin is accepted, with a port if there is one", () => {
    assertAccepted(BASE);
    const notice = withField("publisher.origin", "https://clinic-b.example:8443");
    assert.deepEqual(codes(notice, "https://clinic-b.example:8443/a/b.json?x=1"), []);
  });

  test("anything that is not a canonical HTTPS origin is rejected", () => {
    for (const value of [
      "http://clinic-b.example",
      "https://clinic-b.example/",
      "https://clinic-b.example/notices",
      "https://clinic-b.example?x=1",
      "https://user:pass@clinic-b.example",
      "https://clinic-b.example:443",
      "https://CLINIC-B.example",
      "clinic-b.example",
      "https://",
      "javascript:alert(1)",
      "",
      42,
    ]) {
      assertRejected(withField("publisher.origin", value), "publisher_origin");
    }
  });

  test("a notice fetched from another origin is rejected", () => {
    for (const from of [
      "https://clinic-c.example/service-notice.json",
      "https://www.clinic-b.example/service-notice.json",
      "https://clinic-b.example.evil.example/service-notice.json",
      "https://clinic-b.example:8443/service-notice.json",
      "http://clinic-b.example/service-notice.json",
    ]) {
      assert.deepEqual(codes(BASE, from), ["origin_mismatch"], from);
      assertNeverAvailable(evaluate(BASE, NOW, from), "invalid");
    }
  });
});

describe("accepting", () => {
  test("it is optional, and its absence is never filled with a guess", () => {
    const notice = withField("accepting", undefined);
    assertAccepted(notice);
    const result = evaluate(notice);
    assert.equal(result.effectiveStatus, "limited");
    assert.equal(result.accepting, null);
  });

  test("zero is a stated count, not a missing one", () => {
    assertAccepted(withField("accepting.count", 0));
    assert.deepEqual(evaluate(withField("accepting.count", 0)).accepting, { count: 0, unit: "sessions" });
  });

  test("the count must be a whole number, 0 or more", () => {
    for (const value of [-1, 2.5, "3", null, NaN, Infinity, 2 ** 53, undefined]) {
      assertRejected(withField("accepting.count", value), "accepting_count");
    }
  });

  test("the unit must be a non-empty string", () => {
    for (const value of ["", " ", 3, undefined]) {
      assertRejected(withField("accepting.unit", value), "accepting_unit");
    }
  });

  test("it must be an object when supplied", () => {
    for (const value of [null, 3, "3 sessions", [3, "sessions"]]) {
      assertRejected(withField("accepting", value), "accepting");
    }
  });

  test("a stopped service never reports capacity, even if the notice contradicts itself", () => {
    const result = evaluate(withField("status", "stopped"));
    assert.equal(result.effectiveStatus, "stopped");
    assert.equal(result.accepting, null);
  });
});

describe("area", () => {
  test("coordinates are accepted up to their limits", () => {
    for (const [lat, lon] of [[90, 180], [-90, -180], [0, 0]]) {
      const notice = withField("area.lat", lat);
      notice.area.lon = lon;
      assertAccepted(notice);
    }
  });

  test("coordinates outside the limits, or not numbers, are rejected", () => {
    for (const value of [90.001, -90.001, "6.501", NaN]) {
      assertRejected(withField("area.lat", value), "area_lat");
    }
    for (const value of [180.001, -180.001, "3.358", Infinity]) {
      assertRejected(withField("area.lon", value), "area_lon");
    }
  });
});

describe("timestamps", () => {
  test("offsets are respected, so equal instants compare equal", () => {
    assert.equal(parseTimestamp("2027-01-08T09:00:00+01:00"), Date.UTC(2027, 0, 8, 8));
    assert.equal(parseTimestamp("2027-01-08T08:00:00Z"), Date.UTC(2027, 0, 8, 8));
    assert.equal(parseTimestamp("2027-01-08T08:00:00.250Z"), Date.UTC(2027, 0, 8, 8, 0, 0, 250));
    assert.notEqual(parseTimestamp("2028-02-29T00:00:00Z"), null);
    assertAccepted(withField("since", "2027-01-08T06:00:00Z"));
  });

  test("malformed or impossible timestamps are rejected in every time field", () => {
    for (const value of [
      "2027-01-08",
      "2027-01-08T09:00:00",
      "2027-01-08 09:00:00+01:00",
      "2027-01-08T09:00+01:00",
      "2027-02-29T09:00:00Z",
      "2100-02-29T09:00:00Z",
      "2027-04-31T09:00:00Z",
      "2027-13-01T09:00:00Z",
      "2027-00-10T09:00:00Z",
      "2027-01-00T09:00:00Z",
      "2027-01-08T24:00:00Z",
      "2027-01-08T09:60:00Z",
      "2027-01-08T09:00:60Z",
      "2027-01-08T09:00:00+24:00",
      "2027-01-08T09:00:00Z\n",
      "tomorrow",
      "",
      1799395200000,
    ]) {
      assert.equal(parseTimestamp(value), null, String(value));
      for (const field of ["since", "stated_at", "expires_at"]) {
        assertRejected(withField(field, value), field);
      }
    }
  });

  test("expires_at must be later than stated_at", () => {
    assertRejected(withField("expires_at", "2027-01-08T08:59:59+01:00"), "expiry_order");
    assertRejected(withField("expires_at", "2027-01-08T09:00:00+01:00"), "expiry_order");
    // Later on the clock face, but the same instant once offsets are applied.
    assertRejected(withField("expires_at", "2027-01-08T10:00:00+02:00"), "expiry_order");
    assertAccepted(withField("expires_at", "2027-01-08T09:00:01+01:00"));
  });
});

describe("expiry", () => {
  const at = (offsetMs) => evaluate(BASE, parseTimestamp(EXPIRY) + offsetMs);

  test("one second before expiry the status still stands", () => {
    assert.equal(at(-1000).effectiveStatus, "limited");
    assert.deepEqual(at(-1000).accepting, { count: 3, unit: "sessions" });
    assert.equal(at(-1).effectiveStatus, "limited");
  });

  test("at the exact expiry instant the status is unknown", () => {
    assertNeverAvailable(at(0), "expired");
    assert.equal(at(0).valid, true);
    assert.equal(at(0).statedStatus, "limited");
  });

  test("after expiry the status stays unknown", () => {
    assertNeverAvailable(at(1), "expired");
    assertNeverAvailable(at(1000), "expired");
  });

  test("expired.json is valid but unknown", () => {
    const result = evaluate(load("expired.json"), NOW, "https://clinic-c.example/service-notice.json");
    assertNeverAvailable(result, "expired");
    assert.equal(result.valid, true);
    assert.equal(result.statedStatus, "open");
  });

  test("a stopped notice expires to unknown too, never to open", () => {
    assertNeverAvailable(evaluate(withField("status", "stopped"), EXPIRY), "expired");
  });

  test("a status is unknown before it was stated or before it begins", () => {
    assertNeverAvailable(evaluate(BASE, "2027-01-08T08:59:59+01:00"), "not_yet_effective");
    assert.equal(evaluate(BASE, "2027-01-08T09:00:00+01:00").effectiveStatus, "limited");
    const planned = withField("since", "2027-01-08T11:00:00+01:00");
    assertNeverAvailable(evaluate(planned), "not_yet_effective");
    assert.equal(evaluate(planned, "2027-01-08T11:00:00+01:00").effectiveStatus, "limited");
  });
});

describe("the clock and the source are explicit inputs", () => {
  test("a Date, epoch milliseconds and a timestamp give the same result", () => {
    const ms = parseTimestamp(NOW);
    assert.deepEqual(evaluate(BASE, ms), evaluate(BASE, NOW));
    assert.deepEqual(evaluate(BASE, new Date(ms)), evaluate(BASE, NOW));
  });

  test("the system clock is never read", (t) => {
    const expected = evaluate(BASE);
    t.mock.timers.enable({ apis: ["Date"], now: parseTimestamp("2050-01-01T00:00:00Z") });
    assert.deepEqual(evaluate(BASE), expected);
  });

  test("a missing or unusable clock throws instead of guessing", () => {
    for (const now of [undefined, null, NaN, new Date(NaN), "2027-01-08", ""]) {
      for (const notice of [BASE, null]) {
        assert.throws(() => evaluateNotice(notice, { now, fetchedFrom: FROM }), TypeError);
      }
    }
  });

  test("a missing or unusable source throws instead of guessing", () => {
    for (const fetchedFrom of [undefined, null, "", "clinic-b.example"]) {
      assert.throws(() => validateNotice(BASE, { fetchedFrom }), TypeError);
      assert.throws(() => evaluateNotice(null, { now: NOW, fetchedFrom }), TypeError);
      assert.throws(() => evaluateNoticeText("{", { now: NOW, fetchedFrom }), TypeError);
    }
    assert.throws(() => validateNotice(BASE), TypeError);
  });

  test("the notice is not changed", () => {
    const notice = structuredClone(BASE);
    evaluate(notice);
    assert.deepEqual(notice, BASE);
  });
});

describe("missing and malformed notices are never available", () => {
  const evaluateText = (text) => evaluateNoticeText(text, { now: NOW, fetchedFrom: FROM });

  test("no notice at all", () => {
    for (const result of [evaluate(null), evaluate(undefined), evaluateText(null), evaluateText("null")]) {
      assertNeverAvailable(result, "missing");
      assert.equal(result.details, null);
    }
  });

  test("text that is not JSON, including an HTML error page", () => {
    for (const text of ["", "<!doctype html><title>404</title>", read("invalid/malformed-json.txt")]) {
      const result = evaluateText(text);
      assertNeverAvailable(result, "invalid");
      assert.deepEqual(result.errors.map((error) => error.code), ["malformed_json"]);
    }
  });

  test("JSON that is not an object", () => {
    for (const text of ["[]", '"open"', "true", "0", JSON.stringify([BASE])]) {
      assertNeverAvailable(evaluateText(text), "invalid");
    }
  });

  test("valid text is evaluated as usual", () => {
    assert.deepEqual(evaluateText(JSON.stringify(BASE)), evaluate(BASE));
  });
});

describe("unknown additional fields", () => {
  test("they are ignored at every level and never reach the result", () => {
    const notice = structuredClone(BASE);
    notice.next_review = "2027-01-09";
    notice.publisher.phone = "ignored";
    notice.area.radius_km = 4;
    notice.accepting.note = "ignored";
    assertAccepted(notice);
    assert.deepEqual(evaluate(notice), evaluate(BASE));
  });
});

describe("synthetic notices", () => {
  test("a synthetic notice always carries the demonstration label", () => {
    for (const result of [
      evaluate(BASE),
      evaluate(BASE, EXPIRY),
      evaluate(withField("status", "broken")),
      evaluate(withField("synthetic", "true")),
    ]) {
      assert.equal(result.synthetic, true);
      assert.equal(result.label, SYNTHETIC_LABEL);
    }
  });

  test("a notice that is not synthetic carries no label", () => {
    for (const value of [false, undefined]) {
      const notice = withField("synthetic", value);
      assertAccepted(notice);
      assert.equal(evaluate(notice).synthetic, false);
      assert.equal(evaluate(notice).label, null);
    }
  });

  test("synthetic must be a boolean", () => {
    for (const value of ["true", 1, null]) {
      assertRejected(withField("synthetic", value), "synthetic");
    }
  });
});

describe("invalid fixtures", () => {
  // schema: whether the schema alone can catch it. The rest need the validator.
  const expected = {
    "empty-service.json": { code: "service", schema: true },
    "expiry-before-statement.json": { code: "expiry_order", schema: false },
    "http-origin.json": { code: "publisher_origin", schema: true },
    "impossible-date.json": { code: "since", schema: false },
    "latitude-out-of-range.json": { code: "area_lat", schema: true },
    "longitude-as-text.json": { code: "area_lon", schema: true },
    "missing-accepting-unit.json": { code: "accepting_unit", schema: true },
    "missing-expiry.json": { code: "expires_at", schema: true },
    "missing-publisher-name.json": { code: "publisher_name", schema: true },
    "negative-count.json": { code: "accepting_count", schema: true },
    "origin-mismatch.json": { code: "origin_mismatch", schema: false },
    "origin-with-path.json": { code: "publisher_origin", schema: true },
    "synthetic-as-text.json": { code: "synthetic", schema: true },
    "timestamp-without-offset.json": { code: "stated_at", schema: true },
    "unsupported-status.json": { code: "status", schema: true },
    "wrong-format.json": { code: "format", schema: true },
  };

  test("every fixture file has an expectation", () => {
    const files = readdirSync(new URL("invalid/", FIXTURES)).filter((name) => name.endsWith(".json"));
    assert.deepEqual(files.sort(), Object.keys(expected).sort());
  });

  for (const [file, { code, schema }] of Object.entries(expected)) {
    test(`${file} fails for exactly one reason: ${code}`, () => {
      const notice = load(`invalid/${file}`);
      assertRejected(notice, code);
      assert.equal(matchesSchema(notice, SCHEMA), !schema);
    });
  }
});

describe("documentation", () => {
  for (const path of ["README.md", "service-notice/README.md", "docs/publishing-a-notice.md"]) {
    test(`every JSON example in ${path} is a valid notice`, () => {
      const blocks = [...read(path, ROOT).matchAll(/```json\r?\n([\s\S]*?)```/g)].map((match) => match[1]);
      assert.ok(blocks.length > 0, "expected at least one example");
      for (const block of blocks) {
        const notice = JSON.parse(block);
        assert.deepEqual(codes(notice, `${notice.publisher.origin}/service-notice.json`), []);
        assert.ok(matchesSchema(notice, SCHEMA));
      }
    });
  }
});
