import { test } from "node:test";
import assert from "node:assert/strict";
import { assertNoticeOverrideVersions, assertPublishedSourceBlobs } from "../third-party-npm.mjs";

test("a later publisher notice requires every reviewed file of the exact published implementation", () => {
  const base = "packages/widget/dist";
  // Git's blob identity for the empty file (not SHA-1 of the raw contents).
  const oid = "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391";
  const expected = { "packages/widget/src/a.ts": oid, "packages/widget/src/b.ts": oid };
  const sources = ["../src/a.ts", "../src/b.ts"];
  const verify = (map) => assertPublishedSourceBlobs("widget@1.0.0", base, map, expected);
  assert.doesNotThrow(() => verify({ sources, sourcesContent: ["", ""] }));
  for (const map of [
    { sources, sourcesContent: ["", "changed"] },
    { sources, sourcesContent: [null, ""] },
    { sources: [sources[0], sources[0]], sourcesContent: ["", ""] },
    { sources: [sources[0]], sourcesContent: [""] },
    { sources: [...sources, "../src/extra.ts"], sourcesContent: ["", "", ""] },
  ])
    assert.throws(() => verify(map), /differs from reviewed Git blobs/);
});

test("uninstalled platform notices remain valid only for exact versions in the lockfile", () => {
  const overrides = [{ package: "native-linux-musl@1.0.0" }];
  assert.doesNotThrow(() =>
    assertNoticeOverrideVersions(overrides, new Set(), new Set(["native-linux-musl@1.0.0"])),
  );
  assert.throws(
    () => assertNoticeOverrideVersions(overrides, new Set(), new Set(["native-linux-musl@2.0.0"])),
    /Stale npm notice override/,
  );
  assert.throws(
    () => assertNoticeOverrideVersions(overrides, new Set(), new Set()),
    /Stale npm notice override/,
  );
});
