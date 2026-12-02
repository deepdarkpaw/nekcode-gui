# Third-party materials

The application license does not replace third-party licenses. Original license,
copyright and NOTICE texts are preserved with exact versions, source references
and hashes. Records distinguish upstream originals, explicitly selected standard
license terms, locally written source instructions and material still requiring
review. They are not a legal compliance certification.

## Commands

- `node scripts/licenses.mjs notices`: regenerate `THIRD-PARTY-NOTICES.md` and
  `third-party/inventory.json` from current facts, without deleting unresolved
  obligations.
- `node scripts/licenses.mjs check`: validate installed-package license categories,
  narrow evidence-backed exact-version reviews, and notice/input freshness.
- `node scripts/licenses.mjs check --strict`: additionally reject **all** unresolved
  material/provenance obligations, including Rust entries absent from an old
  aggregate inventory. An ordinary pass is not a strict/release pass.

## Materials and refresh

- `npm-overrides.json`, `upstream/`: version-specific npm publisher originals or
  explicitly marked incomplete evidence. No invented copyright or adjacent
  version substitute.
- `copied-components.json`, `embedded-components.json`, `native-search/`,
  `runtime/`: copied-source, embedded native/WASM and runtime provenance. Some
  linked-library build provenance and original publisher material remains
  incomplete; consult the generated `reviewRequired` list rather than inferring
  completeness from a LICENSE file's presence.

Snapshot refresh commands intentionally use public upstream network resources;
ordinary verification is offline and does not depend on machine-specific caches.
Do not reformat original text snapshots. Generated notices and inventories are
updated through their generators, not by manually deleting review markers.

## Remaining strict obligations

Nine records still block the 0.2.0 candidate (2026-12-02). This is a conservative
workspace inventory, not a claim that every component ships in the Windows installer.

**Resolved: `@hono/node-ws@1.3.0`.** The [publisher's response to the exact-version request](https://github.com/honojs/middleware/issues/2157#issuecomment-5883302683) points to the [original repository notice](https://github.com/honojs/middleware/blob/a8e2af4d857aa7fabf290cdf6f67307678e50409/LICENSE).
The published tarball itself lacks that file. Both implementation modules embedded
in its source map have the same Git blob IDs at the published gitHead and the
notice commit. `npm-overrides.json` retains both revisions and IDs; `licenses.mjs
notices` verifies the installed source map against them. No dependency was upgraded.

**Still open:** All seven previously flagged npm tarballs were downloaded by exact
version, verified against their registry integrity and recorded archive SHA-256,
and checked for notice files and embedded grants. For the remaining six, publisher
metadata, a short README label, or terms from another version are insufficient:

- [`react-remove-scroll-bar@2.3.8`](https://github.com/theKashey/react-remove-scroll-bar/issues/96): the registry gitHead did not resolve in the publisher repo or Software Heritage. The [approved LICENSE](https://github.com/theKashey/react-remove-scroll-bar/pull/76) was added to a tree whose manifest says 2.3.7; no response binding that notice to 2.3.8 was found.
- [`strict-event-emitter@0.5.1`](https://github.com/open-draft/strict-event-emitter/tree/56e004cf2793053ea9ece4330fd52cace96acbff) and [`is-node-process@1.2.0`](https://github.com/mswjs/is-node-process/tree/8a6152c795d8705be97166bd5167e70ac6efc67c): no full original notice found in the tagged trees or npm archives. The latter's [request](https://github.com/mswjs/is-node-process/issues/11) is still open.
- The production dependency paths to `strict-event-emitter`, `is-node-process` and `@open-draft/deferred-promise` all pass through the UI's `shadcn` package and `msw`; the application imports `shadcn/tailwind.css`. Replacing that package with the identical, correctly attributed stylesheet is a possible dependency change, not evidence that the current installed graph is complete.
- [`lazy-val@1.0.5`](https://github.com/develar/lazy-val/issues/8): the release gitHead is available; the exact-version notice request has no publisher confirmation. An open PR is not a publisher-approved grant.
- [`@open-draft/deferred-promise@2.2.0`](https://github.com/open-draft/deferred-promise/tree/b30f1b683311030e92fcdd08d2bd6574d652b77f): the [change adding LICENSE.md](https://github.com/open-draft/deferred-promise/commit/21dfbc504dbfbd205f87605b21a089697f328ac0) also changes the implementation for the v3 line; do not use it as the missing v2 notice.
- [`ansi-to-react@6.2.6`](https://github.com/nteract/ansi-to-react/tree/145140971e9d83ccac32265f24b1c55dea437896): the versioned README links generic BSD terms; the [2020 maintainer discussion](https://github.com/nteract/ansi-to-react/issues/39) distinguishes historical licenses but is not the original notice for this 2026 release.
- [React Best Practices skill](https://github.com/vercel-labs/agent-skills/issues/334): neither the pinned tree nor its `skills/react-best-practices.zip` supplied a complete notice. The ZIP SHA-256 was `625cd4d178c36cc31822de421bbf1c288d5ba2cbb96dad78b58a4b1cc1cb4ff4`. Keep the attribution and review marker; do not take text from unmerged PRs.
- Skia: `embedded-components.json` records the exact matches for eight installed native modules to the [0.1.100 publisher assets](https://github.com/Brooooooklyn/canvas/releases/tag/v0.1.100). The [per-platform SBOM support](https://github.com/Brooooooklyn/canvas/pull/1351) came later. Neither matching a binary digest nor identifying the Skia submodule proves the full per-binary link inventory. Desktop packaging explicitly prunes these optional Node canvas modules; that is not grounds to drop this workspace-wide record.
- Rust std `6a6eaca656978778f7c1c750ee0c3db87f8bffb2`: the embedded `rustc` paths in **both Windows rg.exe files** identify this revision. The input ZIP hashes match [Microsoft's ripgrep-prebuilt release](https://github.com/microsoft/ripgrep-prebuilt/releases/tag/v14.1.1-1); its [Windows build](https://github.com/microsoft/ripgrep-prebuilt/blob/7ea8b7eb6c0de96fe4275bba5e88cb49297af42e/build/windows.yml) selects `ms-1.88`. The revision was not available from `rust-lang/rust` or Software Heritage and the toolchain feed returned HTTP 401 on public access. A producer notice for that exact toolchain (or a separately validated replacement binary) is needed.
