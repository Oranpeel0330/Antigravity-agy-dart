import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  buildVersionCheckCandidates,
  createVersionChecker,
  LATEST_MANIFEST_JSDELIVR_URL,
  LATEST_MANIFEST_RAW_URL,
  LATEST_RELEASE_API,
  REPO
} from "../sidecars/dashboard/version-check.mjs";
import {
  buildDownloadCandidates,
  downloadArchiveWithFallback
} from "../sidecars/dashboard/update-archive.mjs";

test("agy-dart multi-source static manifest: language prioritization, zero GitHub API calls on hit, and SHA-256 fallback", async () => {
  const cnCandidates = buildVersionCheckCandidates({ source: "auto", lang: "zh-CN", useStaticManifest: true });
  assert.equal(cnCandidates[0].url, LATEST_MANIFEST_JSDELIVR_URL);
  assert.equal(cnCandidates[cnCandidates.length - 1].url, LATEST_RELEASE_API);

  const enCandidates = buildVersionCheckCandidates({ source: "auto", lang: "en-US", useStaticManifest: true });
  assert.equal(enCandidates[0].url, LATEST_MANIFEST_RAW_URL);
  assert.equal(enCandidates[1].url, LATEST_MANIFEST_JSDELIVR_URL);

  const sha = createHash("sha256").update(Buffer.from("valid-tgz-bytes")).digest("hex");
  const seenUrls = [];
  const checker = createVersionChecker({
    getCurrentVersion: () => "1.13.1",
    useStaticManifest: true,
    fetchImpl: async (url) => {
      seenUrls.push(url);
      if (url === LATEST_MANIFEST_JSDELIVR_URL) {
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({
            version: "1.13.2",
            tag: "v1.13.2",
            assetName: "agy-dart-1.13.2.tgz",
            assetUrl: `https://github.com/${REPO}/releases/download/v1.13.2/agy-dart-1.13.2.tgz`,
            assetSha256: sha,
            assetFormat: "tgz"
          })
        };
      }
      throw new Error(`unexpected url: ${url}`);
    }
  });
  const res = await checker("manual", { fresh: true, source: "auto", lang: "zh" });
  assert.equal(res.status, "update");
  assert.equal(res.latestVersion, "1.13.2");
  assert.deepEqual(seenUrls, [LATEST_MANIFEST_JSDELIVR_URL]);

  const officialUrl = `https://github.com/${REPO}/releases/download/v1.13.2/agy-dart-1.13.2.tgz`;
  const dlCandidates = buildDownloadCandidates(officialUrl, { source: "cn", lang: "zh" });
  assert.ok(dlCandidates[0].startsWith("https://ghfast.top/"));
  assert.equal(dlCandidates[dlCandidates.length - 1], officialUrl);

  const dlSeen = [];
  const buf = await downloadArchiveWithFallback(officialUrl, {
    source: "cn",
    lang: "zh",
    expectedSha256: sha,
    fetchImpl: async (url) => {
      dlSeen.push(url);
      if (dlSeen.length === 1) {
        return { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => Buffer.from("tampered") };
      }
      return { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => Buffer.from("valid-tgz-bytes") };
    }
  });
  assert.equal(buf.toString(), "valid-tgz-bytes");
  assert.equal(dlSeen.length, 2);
});
