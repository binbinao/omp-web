import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const {
  APP_UPDATE_RELEASES_URL,
  fetchLatestAppUpdate,
  getOmpWebReleaseUrl,
  isNewerStableVersion,
  parseReleaseTagVersion,
} = await jiti.import("./app-update.ts");

test("detects newer stable Omp Web versions", () => {
  assert.equal(isNewerStableVersion("0.8.8", "0.8.7"), true);
  assert.equal(isNewerStableVersion("0.9.0", "0.8.7"), true);
  assert.equal(isNewerStableVersion("1.0.0", "0.9.9"), true);
});

test("does not report equal, older, or unsupported versions as updates", () => {
  assert.equal(isNewerStableVersion("0.8.7", "0.8.7"), false);
  assert.equal(isNewerStableVersion("0.8.6", "0.8.7"), false);
  assert.equal(isNewerStableVersion("0.8.8-beta.1", "0.8.7"), false);
  assert.equal(isNewerStableVersion("invalid", "0.8.7"), false);
});

test("builds a release-notes URL only for stable versions", () => {
  assert.equal(
    getOmpWebReleaseUrl("0.8.8"),
    "https://github.com/binbinao/omp-web/releases/tag/v0.8.8",
  );
  assert.equal(getOmpWebReleaseUrl("0.8.8-beta.1"), null);
});

test("parses release tag_name with or without leading v", () => {
  assert.equal(parseReleaseTagVersion("v0.28.0"), "0.28.0");
  assert.equal(parseReleaseTagVersion("0.29.0"), "0.29.0");
});

test("rejects missing or invalid release tag_name values", () => {
  assert.equal(parseReleaseTagVersion(undefined), null);
  assert.equal(parseReleaseTagVersion(null), null);
  assert.equal(parseReleaseTagVersion(42), null);
  assert.equal(parseReleaseTagVersion(""), null);
  assert.equal(parseReleaseTagVersion("v"), null);
  assert.equal(parseReleaseTagVersion("vv0.28.0"), null);
  assert.equal(parseReleaseTagVersion("v0.28.0-beta.1"), null);
  assert.equal(parseReleaseTagVersion("0.28.0-rc.1"), null);
  assert.equal(parseReleaseTagVersion("invalid"), null);
});

test("fetches latest release from binbinao/omp-web GitHub Releases with expected headers", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ tag_name: "v0.29.0" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const result = await fetchLatestAppUpdate("0.28.0", { fetchImpl });

  assert.equal(APP_UPDATE_RELEASES_URL, "https://api.github.com/repos/binbinao/omp-web/releases/latest");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.github.com/repos/binbinao/omp-web/releases/latest");
  assert.doesNotMatch(calls[0].url, /@agegr|pi-web|registry\.npmjs\.org/i);
  assert.equal(calls[0].init?.cache, "no-store");
  assert.equal(calls[0].init?.headers?.Accept, "application/vnd.github+json");
  assert.equal(calls[0].init?.headers?.["User-Agent"], "omp-web");
  assert.ok(calls[0].init?.signal instanceof AbortSignal);

  assert.deepEqual(result, {
    currentVersion: "0.28.0",
    latestVersion: "0.29.0",
    updateAvailable: true,
    releaseUrl: "https://github.com/binbinao/omp-web/releases/tag/v0.29.0",
  });
});

test("accepts release tag_name without leading v when fetching", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ tag_name: "0.28.0" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

  const result = await fetchLatestAppUpdate("0.28.0", { fetchImpl });
  assert.deepEqual(result, {
    currentVersion: "0.28.0",
    latestVersion: "0.28.0",
    updateAvailable: false,
    releaseUrl: "https://github.com/binbinao/omp-web/releases/tag/v0.28.0",
  });
});

test("rejects missing or invalid tag_name from GitHub Releases", async () => {
  for (const body of [{}, { tag_name: null }, { tag_name: "v0.29.0-beta.1" }, { tag_name: "not-a-version" }]) {
    const fetchImpl = async () => new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    await assert.rejects(
      () => fetchLatestAppUpdate("0.28.0", { fetchImpl }),
      /invalid tag_name/i,
    );
  }
});

test("rejects non-2xx responses and propagates network failures", async () => {
  for (const status of [403, 404, 429, 500]) {
    const fetchImpl = async () => new Response("error", { status });
    await assert.rejects(
      () => fetchLatestAppUpdate("0.28.0", { fetchImpl }),
      new RegExp(`HTTP ${status}`),
    );
  }

  const offlineFetch = async () => {
    throw new TypeError("fetch failed");
  };
  await assert.rejects(
    () => fetchLatestAppUpdate("0.28.0", { fetchImpl: offlineFetch }),
    /fetch failed/,
  );
});
