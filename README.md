# service-notice-network

An open, agent-readable service notice format for publishing service disruptions, time-limited availability statements, and continuity information across independent websites.

When a service stops or runs short, the organisation behind it usually knows first. This project gives it a small file to publish on its own website, saying what is happening and how long that statement holds. Any person, website or software agent can read the file and check it.

```json
{
  "format": "service-notice/0.1",
  "publisher": { "name": "Clinic B (fictional)", "origin": "https://clinic-b.example" },
  "service": "dialysis",
  "status": "limited",
  "accepting": { "count": 3, "unit": "sessions" },
  "area": { "name": "Surulere, Lagos", "lat": 6.501, "lon": 3.358 },
  "since": "2027-01-08T07:00:00+01:00",
  "stated_at": "2027-01-08T09:00:00+01:00",
  "expires_at": "2027-01-08T13:00:00+01:00",
  "synthetic": true
}
```

The format is not specific to healthcare. A library, a pharmacy or a water point can use it unchanged.

## What is here

| Path | Contents |
| --- | --- |
| [`service-notice/README.md`](service-notice/README.md) | The format: every field, the validation rules and the validator's API |
| [`service-notice/schema/`](service-notice/schema/) | JSON Schema (draft 2020-12) |
| [`service-notice/src/`](service-notice/src/) | The validator, with no dependencies, for Node.js and browsers |
| [`service-notice/fixtures/`](service-notice/fixtures/) | Valid, expired and invalid example notices |
| [`docs/publishing-a-notice.md`](docs/publishing-a-notice.md) | How to publish a notice, and how to read one from another site |
| [`sites/`](sites/) | A demonstration: a coordinator and three fictional clinics, each an independent agentic website |
| [`docs/interoperability.md`](docs/interoperability.md) | How those sites exchange notices, and how to reproduce the tests |
| [`docs/security.md`](docs/security.md) | What the sites protect against, how, and what they cannot prevent |
| [`docs/stage-2-report.md`](docs/stage-2-report.md) | What was tested, what was found, and what is still open |
| [`vendor/agentic-web/`](vendor/agentic-web/) | Unmodified official files from the Open Agentic Web Challenge |
| [`tests/`](tests/) | The test suite |

## Run the tests

You need Node.js 22 or newer. There are no packages to install. The cross-site tests also need Chrome or Edge, and are skipped without it.

```shell
npm test
```

## Status

Version 0.1 is a draft and may change. The demonstration sites are a technical test of cross-site exchange, not a finished product, and are not deployed. All organisations and notices in them are fictional.

## Licence

[Apache-2.0](LICENSE). The files in `vendor/` are also Apache-2.0, from their own authors.
