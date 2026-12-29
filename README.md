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
| [`tests/`](tests/) | The test suite |

## Run the tests

You need Node.js 20 or newer. There is nothing to install.

```shell
npm test
```

## Status

Version 0.1 is a draft and may change. This repository currently holds the format, the schema and the validator. All example organisations are fictional.

## Licence

[Apache-2.0](LICENSE)
