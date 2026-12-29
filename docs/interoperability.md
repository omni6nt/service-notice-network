# Cross-site exchange of service notices

Four independent websites exchange service notices through the Open Agentic Web framework: a coordinator and three clinics, each on its own origin. All of them are fictional, and all their data is synthetic.

## The sites

| Site | Network URL | May call | Its notice at the demo time |
| --- | --- | --- | --- |
| Coordinator | `https://continuity-desk.example/continuity_desk` | Clinics A, B and C | None |
| Clinic A | `https://clinic-a.example/clinic_a` | The coordinator | Stopped |
| Clinic B | `https://clinic-b.example/clinic_b` | No one | Limited, 3 sessions |
| Clinic C | `https://clinic-c.example/clinic_c` | No one | Expired, so unknown |

Each site publishes its own manifest, network file and action bridge. A clinic also publishes `/service-notice.json`. The `.example` addresses are placeholders in [`sites/origins.json`](../sites/origins.json).

## The journey

1. A visitor on Clinic A's site asks about other clinics.
2. Clinic A's agent asks to contact the coordinator. The visitor approves.
3. The coordinator's agent asks to contact Clinics B and C. The visitor approves each one.
4. Each clinic's action reads that clinic's own notice, on that clinic's origin. The model gets the evaluated facts. The raw file goes back in a private field, which no model sees.
5. The coordinator's `check_notices` code fetches each approved clinic's file again and compares it with the private copy. It then runs the Stage 1 validator.
6. The result goes back to Clinic A's page in a second private field, `checked_notices`.

A partner's agents run in the visitor's browser, on the visitor's own model key. Only a partner's shared actions run on the partner's origin.

## Why the file is fetched twice

The private field shows that a clinic was contacted in this message, and no model can alter it. It does not show who wrote it: any listed partner can write any field that the coordinator accepts. Fetching the file from the clinic's own origin settles that.

| What the code finds | Result |
| --- | --- |
| No private field from this clinic | `unknown`, `not_contacted`. Its file is not fetched |
| The published file differs from the private copy | `unknown`, `altered` |
| No file, an error or a redirect | `unknown`, `missing` |
| The file breaks a format rule, or names another origin | `unknown`, `invalid` |
| The notice has expired, or has not started | `unknown`, `expired` or `not_yet_effective` |
| None of these | The status the clinic stated |

Read statuses from `checked_notices`, never from an agent's wording.

## Who may call whom

Every manifest has `peer_policy.mode: "closed"` and names its partners in `allowed_peers`. The framework refuses any other origin, even if a visitor presses Allow. The coordinator therefore asks clinics from a fixed list. It does not discover unknown ones.

The reads are shared with every site, because they return only public facts. No site shares an action that changes anything.

## The demo time

Demo notices have fixed dates, so the sites judge them at a fixed time: 8 January 2027, 10:00 in Lagos. This applies only to notices marked `synthetic`. A real notice is always judged by the real clock. See [`sites/shared/read-notice.js`](../sites/shared/read-notice.js).

## Reproduce the tests

You need Node.js 22 or newer, and Chrome or Edge. There are no packages to install.

```shell
npm test
```

The browser tests build the sites into a temporary folder and serve them over HTTPS on your computer. Chrome is told that these are the only hosts that exist, so nothing leaves your machine. A script stands in for the AI model, so no key is used and nothing is charged.

If Chrome is not found, those tests are reported as skipped, which is not a pass. Set `CHROME` to the browser's path and run again.

To see the built sites, run `npm run build` and look in `dist/`.

To run the challenge's own checkers on all four sites, clone the official repository and give its path:

```shell
git clone https://github.com/cognizant-ai-labs/agentic-web ../agentic-web
npm run check:official -- ../agentic-web
```

## Add a clinic

1. Add it to [`sites/clinics.json`](../sites/clinics.json) and [`sites/origins.json`](../sites/origins.json).
2. Add its notice in `sites/clinic/notices/`, with `{{origin}}` as the publisher's origin.
3. Add its URL, label and private field to [`sites/coordinator/network.hocon`](../sites/coordinator/network.hocon).

The framework allows 4 partner calls in one message. A journey that starts at Clinic A uses one for the coordinator, so it can reach three more clinics.
