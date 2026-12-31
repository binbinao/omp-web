import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  extractOmpVersion,
  formatOmpVersionLabel,
  normalizeOmpVersion,
} = await jiti.import("./omp-version.ts");
const { loadOmpVersion, resetOmpVersionCache } = await jiti.import("@/hooks/useOmpVersion.ts");

test("normalizeOmpVersion strips whitespace, extra lines, leading omp, and leading v", () => {
  assert.equal(normalizeOmpVersion("19.2.0"), "19.2.0");
  assert.equal(normalizeOmpVersion("v19.2.0"), "19.2.0");
  assert.equal(normalizeOmpVersion("V19.2.0"), "19.2.0");
  assert.equal(normalizeOmpVersion("vv1.2.3"), "1.2.3");
  assert.equal(normalizeOmpVersion("omp 19.2.0"), "19.2.0");
  assert.equal(normalizeOmpVersion("omp v19.2.0"), "19.2.0");
  assert.equal(normalizeOmpVersion("omp/19.2.0"), "19.2.0");
  assert.equal(normalizeOmpVersion("OMP  v1.2.3-rc.1"), "1.2.3-rc.1");
  assert.equal(normalizeOmpVersion("  v19.2.0\nextra line\n"), "19.2.0");
  assert.equal(normalizeOmpVersion("nightly-abc123"), "nightly-abc123");
  assert.equal(normalizeOmpVersion("omp nightly-abc123"), "nightly-abc123");
});

test("normalizeOmpVersion returns undefined for empty, whitespace, or non-string values", () => {
  assert.equal(normalizeOmpVersion(""), undefined);
  assert.equal(normalizeOmpVersion("   \n  "), undefined);
  assert.equal(normalizeOmpVersion("omp   "), undefined);
  assert.equal(normalizeOmpVersion(undefined), undefined);
  assert.equal(normalizeOmpVersion(null), undefined);
  assert.equal(normalizeOmpVersion(123), undefined);
});

test("extractOmpVersion reads version only when status ok is true", () => {
  assert.equal(extractOmpVersion({ runtime: "omp", ok: true, version: "19.2.0" }), "19.2.0");
  assert.equal(extractOmpVersion({ runtime: "omp", ok: true, version: "omp v1.2.3" }), "1.2.3");
  assert.equal(extractOmpVersion({ runtime: "omp", ok: true, version: "  " }), undefined);
  assert.equal(extractOmpVersion({ runtime: "omp", ok: true }), undefined);
  assert.equal(extractOmpVersion({ runtime: "omp", ok: false, version: "19.2.0" }), undefined);
  assert.equal(extractOmpVersion({ runtime: "pi", version: "19.2.0" }), undefined);
  assert.equal(extractOmpVersion(null), undefined);
  assert.equal(extractOmpVersion("19.2.0"), undefined);
});

test("formatOmpVersionLabel formats semver with a single v and omits missing versions", () => {
  assert.equal(formatOmpVersionLabel("19.2.0"), "omp v19.2.0");
  assert.equal(formatOmpVersionLabel("v19.2.0"), "omp v19.2.0");
  assert.equal(formatOmpVersionLabel("vv1.2.3"), "omp v1.2.3");
  assert.equal(formatOmpVersionLabel("omp 19.2.0"), "omp v19.2.0");
  assert.equal(formatOmpVersionLabel("omp v19.2.0"), "omp v19.2.0");
  assert.equal(formatOmpVersionLabel("nightly-abc123"), "omp nightly-abc123");
  assert.equal(formatOmpVersionLabel(""), undefined);
  assert.equal(formatOmpVersionLabel(undefined), undefined);
});

test("loadOmpVersion shares one in-flight request and caches the resolved result", async () => {
  resetOmpVersionCache();
  let calls = 0;
  let resolveFetch;
  const mockFetch = () => {
    calls += 1;
    return new Promise((resolve) => {
      resolveFetch = resolve;
    });
  };

  const first = loadOmpVersion(mockFetch);
  const second = loadOmpVersion(mockFetch);
  assert.equal(calls, 1);

  resolveFetch({
    ok: true,
    json: async () => ({ runtime: "omp", ok: true, version: "omp v19.2.0" }),
  });

  assert.equal(await first, "19.2.0");
  assert.equal(await second, "19.2.0");
  assert.equal(await loadOmpVersion(mockFetch), "19.2.0");
  assert.equal(calls, 1);
});

test("loadOmpVersion caches undefined when ok is false and retries after transport errors", async () => {
  resetOmpVersionCache();
  let calls = 0;
  const failingFetch = async () => {
    calls += 1;
    throw new Error("network down");
  };
  assert.equal(await loadOmpVersion(failingFetch), undefined);
  assert.equal(calls, 1);

  const missingFetch = async () => {
    calls += 1;
    return {
      ok: true,
      json: async () => ({ runtime: "omp", ok: false, reason: "missing" }),
    };
  };
  assert.equal(await loadOmpVersion(missingFetch), undefined);
  assert.equal(await loadOmpVersion(missingFetch), undefined);
  assert.equal(calls, 2);
});
