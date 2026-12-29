# Official files, vendored

An unmodified copy of parts of [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web) at commit `c1083748806d7c1d84fea06e85142630c39f73cb` (28 December 2026), under Apache-2.0. See [LICENSE](LICENSE), and `runtime/LICENSE.txt` for the runtime.

Only what the build needs is here: the browser runtime, `build_network.mjs`, `check_partner.mjs` and the two templates that the build script reads.

Do not edit these files. `checksums.txt` lists each file's SHA-256, and a test compares them. To update, copy the same files from a newer commit, change the commit above, and run this in the current folder:

```shell
find skills -type f | LC_ALL=C sort | xargs sha256sum > checksums.txt
```
