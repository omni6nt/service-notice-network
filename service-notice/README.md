# Service notice 0.1

A service notice is one JSON file in which one publisher states the status of one service, and when that statement expires.

## Why it exists

News that a service has stopped, or has room, tends to sit in posts, posters and phone calls. Software cannot read those reliably, and nobody can tell when they went out of date. A service notice fixes three things:

- **The source is clear.** The notice is published on the organisation's own website, and must name that website.
- **It runs out.** Every notice has an expiry time. After it, the status is unknown until the publisher says something new.
- **Silence is not good news.** A missing, broken or expired notice never means a service is open.

A valid notice shows what the publisher said. It does not prove the statement is true.

## Fields

```json
{
  "format": "service-notice/0.1",
  "publisher": { "name": "Hilltop Water Point (fictional)", "origin": "https://water.example" },
  "service": "drinking water",
  "status": "limited",
  "accepting": { "count": 400, "unit": "litres" },
  "area": { "name": "Epe, Lagos", "lat": 6.584, "lon": 3.984 },
  "since": "2027-01-08T07:00:00+01:00",
  "stated_at": "2027-01-08T09:00:00+01:00",
  "expires_at": "2027-01-08T13:00:00+01:00",
  "synthetic": true
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `format` | Yes | Always `service-notice/0.1` |
| `publisher.name` | Yes | Who is making the statement, for display |
| `publisher.origin` | Yes | The HTTPS origin the file is published on, such as `https://water.example`. No path, no trailing slash, lower case |
| `service` | Yes | The service, in plain words |
| `status` | Yes | `open`: running normally. `limited`: running with reduced capacity. `stopped`: not running |
| `accepting.count` | No | What the publisher says it can take now. A whole number, 0 or more. 0 means none |
| `accepting.unit` | With `accepting` | What is counted, such as `sessions` or `litres` |
| `area.name` | Yes | The area, for display |
| `area.lat`, `area.lon` | Yes | Decimal degrees, from -90 to 90 and from -180 to 180 |
| `since` | Yes | When the stated status began |
| `stated_at` | Yes | When the publisher made this statement |
| `expires_at` | Yes | When the statement stops being usable. Later than `stated_at` |
| `synthetic` | No | `true` marks demonstration data |

Times use RFC 3339 with an offset or `Z`, such as `2027-01-08T09:00:00+01:00`. A time without an offset is invalid, because readers in other time zones would disagree about it.

Never put personal information in a notice. It is a public file.

## Reading the status

Use the **effective status**, not the `status` field.

| Situation | Effective status | `reason` |
| --- | --- | --- |
| The notice is valid and current | As stated | `current` |
| The time is `expires_at` or later | `unknown` | `expired` |
| The time is before `stated_at` or before `since` | `unknown` | `not_yet_effective` |
| The notice breaks a rule, or is not JSON | `unknown` | `invalid` |
| There is no notice | `unknown` | `missing` |

Expiry is exact. At `expires_at` itself the status is already unknown, not one second later.

If `accepting` is absent, capacity is not stated. Do not guess it from the status.

Unknown extra fields are ignored, so later versions can add fields without breaking older readers.

## Demonstration data

When `synthetic` is `true`, every display of the notice must say that it is demonstration data. The validator returns `synthetic: true` and a ready-made `label` for this. It returns them for an expired or invalid synthetic notice too.

The validator cannot force a page to show the label. That is the job of whoever displays it.

## The validator

[`src/validate-notice.js`](src/validate-notice.js) is one ES module with no dependencies. It never fetches anything and never reads the system clock. You pass in the time and the address.

```js
import { evaluateNoticeText } from "./src/validate-notice.js";

const result = evaluateNoticeText(text, {
  fetchedFrom: response.url, // the final address, after any redirect
  now: new Date(),
});
```

| Export | Use |
| --- | --- |
| `evaluateNoticeText(text, { fetchedFrom, now })` | Start here. Takes the raw text of a fetched file, or `null` if there was none |
| `evaluateNotice(notice, { fetchedFrom, now })` | The same, for JSON that is already parsed |
| `validateNotice(notice, { fetchedFrom })` | Checks the rules only. Returns `{ valid, errors }`. An expired notice can still be valid |
| `parseTimestamp(value)` | Returns epoch milliseconds, or `null` |
| `FORMAT`, `STATUSES`, `UNKNOWN`, `SYNTHETIC_LABEL` | Constants |

`now` can be a `Date`, epoch milliseconds or a timestamp with an offset. A missing or unusable `now` or `fetchedFrom` throws a `TypeError`, because that is a mistake in the calling code, not in the notice.

The result of an evaluation:

| Field | Meaning |
| --- | --- |
| `effectiveStatus` | `open`, `limited`, `stopped` or `unknown` |
| `reason` | Why, from the table above |
| `valid`, `errors` | Whether every rule passed. Each error has a `code`, a `field` and a `message` |
| `statedStatus` | What the notice said, for text such as "last stated as limited". `null` if invalid |
| `accepting` | `{ count, unit }`, or `null` when capacity is not stated, the status is not current, or the service has stopped |
| `synthetic`, `label` | Whether to mark the notice as demonstration data, and the text to show |
| `details` | Publisher, service, area and times. `null` if the notice is invalid |

Text in a notice comes from another website. Insert it into a page as text, never as HTML.

## The schema and the validator

[`schema/service-notice.schema.json`](schema/service-notice.schema.json) helps editors and other languages check a notice's shape. It cannot check four things, so a schema pass alone is not enough:

- that `publisher.origin` matches the address the file came from
- that `publisher.origin` is in its standard form, such as no upper case and no `:443`
- that a date exists, such as 30 February
- that `expires_at` is later than `stated_at`

## Known limits of 0.1

- One file describes one service.
- There is no signature. Trust in the source rests on HTTPS and the origin check.
- There is no limit on text length. A display should cut long text.
- A reader whose own clock is wrong will get the wrong answer about expiry.
