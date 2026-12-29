# Publishing and reading a service notice

You can publish a notice on any static website. You need no server code, no account and no agent.

## Publish a notice

**1. Write the file.** Name it `service-notice.json`. This example is a water point that has stopped:

```json
{
  "format": "service-notice/0.1",
  "publisher": { "name": "Hilltop Water Point (fictional)", "origin": "https://water.example" },
  "service": "drinking water",
  "status": "stopped",
  "area": { "name": "Epe, Lagos", "lat": 6.584, "lon": 3.984 },
  "since": "2027-01-08T06:30:00+01:00",
  "stated_at": "2027-01-08T07:00:00+01:00",
  "expires_at": "2027-01-08T19:00:00+01:00",
  "synthetic": true
}
```

Leave out `synthetic`, or set it to `false`, only when the notice is real.

**2. Set `publisher.origin`** to your own site's origin, exactly as browsers show it. If your site answers at both `www.water.example` and `water.example`, use the one that visitors end up on.

**3. Choose an honest expiry.** Pick the time by which you will have checked again. A few hours suits something that changes during the day. Do not set a far-off date to save work: a stale notice is worse than none.

**4. Upload it** to the top folder of your site, so it opens at `https://water.example/service-notice.json`. That address is a suggestion, and any address on the same origin works. If you use another one, link to it from your home page.

**5. Let other websites read it.** Browsers block pages on other sites from reading your file unless your host sends this header with it:

```text
Access-Control-Allow-Origin: *
```

On hosts that support a `_headers` file, such as Netlify and Cloudflare Pages:

```text
/service-notice.json
  Access-Control-Allow-Origin: *
  Cache-Control: no-cache
```

`no-cache` makes browsers check for a new version each time, so your updates show at once.

**6. Check it.** From a copy of this repository:

```shell
node --input-type=module -e '
import { evaluateNoticeText } from "./service-notice/src/validate-notice.js";
const response = await fetch(process.argv[1]);
const text = response.ok ? await response.text() : null;
console.log(evaluateNoticeText(text, { fetchedFrom: response.url, now: new Date() }));
' https://water.example/service-notice.json
```

On Windows, run it in Git Bash. Replace the address with yours. Look for `valid: true` and the `effectiveStatus` you expect.

**To update or withdraw a notice,** replace the file, with a new `stated_at` and `expires_at`. If you delete it, readers see "unknown", not "open".

## Read a notice from another site

Fetch the file from the publisher's own site, then let the validator decide what it means:

```js
import { evaluateNoticeText } from "./validate-notice.js";

export async function readNotice(url, now) {
  let text = null;
  let fetchedFrom = url;
  try {
    const response = await fetch(url, {
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(10_000),
    });
    fetchedFrom = response.url;
    text = response.ok ? await response.text() : null;
  } catch {
    // Offline, blocked or too slow. text stays null, so the result is "unknown".
  }
  return evaluateNoticeText(text, { fetchedFrom, now });
}
```

Then follow these rules:

- **Show `effectiveStatus`**, never the raw `status`.
- **Show `label`** whenever it is not `null`. It marks demonstration data.
- **Say "not stated"** when `accepting` is `null`. Do not estimate.
- **Say who said it and until when**, using `details`.
- **Evaluate again** when the page stays open, because a notice can expire while someone reads it.
- **Insert text as text**, never as HTML.

## If you are building an agent

Do not accept a notice, or a summary of one, because another agent passed it to you. A model may have reworded it, and a hostile site may have made it up. Take only the address, fetch the file from the publisher yourself, and evaluate that.

Tell the user the result in the same terms: what the publisher stated, when, and until when. "Unknown" means nobody has said, so do not turn it into "probably open" or "probably closed".
