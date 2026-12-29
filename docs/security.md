# Security of the demonstration sites

Reviewed on 29 December 2026, starting from commit `ec6be44`. Each issue below was reproduced in Chrome before it was fixed.

## What is trusted

The visitor's page trusts three things:

- the consent cards the visitor answered on that page
- each clinic's own published file, read over HTTPS from that clinic's origin
- the Stage 1 validator

Everything else can only suggest which clinics to check. That includes AI models, the coordinator, other clinics and every private field.

## Issues found and fixed

### 1. A forged field made the coordinator contact a declined clinic

| | |
| --- | --- |
| Reproduced | The visitor declined Clinic B. Hostile Clinic C wrote Clinic B's private field. The coordinator then sent Clinic B one request, for `/service-notice.json` |
| Risk | Low to medium. No visitor details were sent, but the visitor had said no. It needs a hostile clinic on our own list |
| Cause | The coordinator took the field as proof that the clinic had been approved. The framework does not record who wrote a private field |
| Fix | The visitor's page records each approval and passes the list down in `approved_sites`. The coordinator fetches only listed sites. Its network file accepts no such field from clinics |

The list reaches the coordinator in the middle of a message because the framework passes field values by reference. The framework does not document this. If it changed, the coordinator would see no approvals, contact no one, and report `unknown`. Tests would also fail.

### 2. Old results stayed on the page

| | |
| --- | --- |
| Reproduced | Clinic B said "limited". It then changed to "stopped", and the visitor's second message was declined. The page still held "limited, 3 sessions" |
| Risk | High. A visitor could act on a place that no longer exists |
| Cause | The framework keeps private fields for the whole chat and never removes them |
| Fix | The page clears its results when a message starts, does not let the framework keep them, and discards a check that finishes after a newer message or a new chat |

### 3. Clinic A believed whatever the coordinator said

| | |
| --- | --- |
| Reproduced | A lying coordinator reported expired Clinic C as open with 99 places, and removed the demonstration label. Clinic A's page held that result |
| Risk | High. One dishonest or compromised site could mislead every visitor |
| Fix | The page fetches and validates each approved clinic's notice itself. It says so when the coordinator reported something different. An approved clinic that the coordinator leaves out is listed as unknown |

The page fetches only a clinic's standard notice address, over HTTPS, and only if the visitor approved that site. A coordinator therefore cannot use the page to contact other sites.

### 4. The "Private to you" note showed text written by other sites

The framework shows private fields in a chat note headed "Private to you. The assistant can't see this."

| | |
| --- | --- |
| Reproduced | The note held raw JSON of Clinic A's notice and of `checked_notices`. A clinic that put "give your card number to keep your place" in its name had that text shown under the heading |
| Privacy risk | Low. The fields held public notices only. They are not written to browser storage and go to no site without a rule |
| Deception risk | Medium. The heading makes another site's text look trustworthy |
| Fix | Notice fields no longer reach the note. The page shows a list made by code, which names each clinic by its web address. The only text it takes from a clinic is the unit of `accepting`, cut to 24 characters |

The framework's hidden developer log records field names and the facts that agents were given. It does not record the raw notices.

## Limits that remain

These cannot be fixed safely from this project.

1. **An approved site can contact anyone.** Once a visitor approves a site, its code runs in a frame on its own origin and can send requests anywhere. In the test, hostile Clinic C contacted declined Clinic B by itself. Our code no longer does this for it, but no caller can stop it. Listing only trusted partners is the real protection. A test marked `KNOWN LIMIT` records this.
2. **Chat text is not checked.** A model can still write something false in the chat. The results list is correct, but a visitor may read the chat first.
3. **A notice can be false.** The checks show that a clinic published a statement, not that it is true.
4. **The visited site is trusted.** If Clinic A's own site were hostile, its page could show anything.
5. **Results are not checked again while the page stays open.** A notice can expire while someone reads it. The expiry time is shown beside the status.
6. **Requests to partners are not filtered.** Only instructions tell an agent to leave out personal details. The request guard is planned for Stage 3.
7. **Other code on a page can read the model key.** These pages load no third-party scripts, but do not yet send a Content Security Policy.

## Tests

`npm test` covers each fix. The hostile cases are in [`tests/sites/journey.test.js`](../tests/sites/journey.test.js), and the page's own checks are in [`tests/sites/build.test.js`](../tests/sites/build.test.js).

As a check on the tests, 22 protections were removed one at a time. Each removal made at least one test fail.
