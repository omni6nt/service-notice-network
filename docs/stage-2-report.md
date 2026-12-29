# Stage 2 report: cross-site interoperability

29 December 2026. Official repository read at commit `c108374`, runtime copied unmodified.

## Result

The two-hop journey works on the official framework. A visitor on Clinic A's site reaches Clinics B and C through the coordinator, and every status shown comes from checked notices.

This was tested with a scripted model. **No real AI model has run this journey yet.**

| Check | Result |
| --- | --- |
| Full test suite | 111 passed, 0 failed, 0 skipped |
| Of these, Stage 1 tests, unchanged | 75 passed |
| Of these, built sites and notice checks | 11 passed |
| Of these, journeys in Chrome on real HTTPS origins | 25 passed |
| Browser tests repeated | 15 of 15 runs passed, and 3 of 3 on an overloaded machine |
| Deliberate faults put into the new code | 12 of 12 caught by the tests |
| Official `check_site.mjs`, all four sites | PASS, without the real model request |
| Official `check_partner.mjs`, all four links | OK |

The official checks ran on `http://localhost` addresses, so they give the expected warning about HTTPS. They must be repeated on the deployed sites.

## Can a private field survive two hops?

**Yes, in both directions, when every hop names it.** The planned fallback is not needed.

| Question | Finding |
| --- | --- |
| Is it rewritten? | No. It arrived byte for byte, including odd spacing and non-ASCII text |
| Is it shown to a model? | No. A marker placed in it appeared in none of the model requests |
| Is it dropped? | Only where a hop has no rule naming it. That is the default, so private data does not leak by accident |
| Can a visitor's private field travel forward, from A to B? | Yes, but only if both hops allow it. By default it never leaves |
| Can its author be trusted? | **No.** A hostile listed partner can overwrite another partner's field |

The product does not depend on a two-hop field for raw notices. The raw notice travels one hop, to the coordinator. Only the checked result goes on to Clinic A.

Because the author cannot be trusted, the coordinator also fetches the published file and compares. In the test, a forged claim of 99 places became `unknown`.

## Known limits

Two are pinned by tests marked `KNOWN LIMIT`.

1. **A forged field can cause a contact the visitor declined.** If hostile Clinic C writes Clinic B's field, the coordinator fetches Clinic B's public notice even if the visitor declined Clinic B. The request carries no visitor data beyond what any page load reveals, such as an IP address. It needs a hostile clinic on our own list.
2. **An old result stays in the page.** If a later message gets no new result, the framework keeps the previous `checked_notices`. A display must show results only from the current message.
3. **Clinic A shows as `not_contacted`** in a journey that starts on its own site, because the framework offers no call back. Clinic A's page can read its own notice directly.
4. **Private fields appear as raw data** in the framework's "Private to you" note.
5. **The coordinator's result is trusted by Clinic A.** Clinic A does not repeat the checks.

## Before Stage 3

| Blocker | Why it matters | Next step |
| --- | --- | --- |
| No real model has been tried | A model may skip a step, or call the check before the clinics answer. The code then shows `unknown`, which is safe but useless | Run the journey with a real key |
| Model requests per journey | One journey made 12. OpenRouter's free tier allows 50 a day, so about 4 journeys | Keep daily tests scripted. Decide whether to merge the evidence agent into the coordinator, which would save 2 |
| The 90-second limit | All 12 requests share one 90-second budget. Time spent on consent cards does not count | Time it with the real model |
| No request guard | The framework sends whatever text an agent writes. Only instructions tell it to leave out personal details | Stage 3 work |

Also waiting: public addresses for the four sites, and the final product name.

## Originality

The sites, actions, build script and tests were written for this project. No CareGrid code, design or assets were used. `vendor/` holds official challenge files, unmodified and checked by checksum. The network files quote the official template's partner rules, as its build script requires.
