import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const CACHE_SLOT = Symbol.for("omp-web:app-update");
const GITHUB_LATEST_URL = "https://api.github.com/repos/binbinao/omp-web/releases/latest";

const originalFetch = globalThis.fetch;
const originalVersion = process.env.NEXT_PUBLIC_APP_VERSION;
const originalSkip = process.env.OMP_WEB_SKIP_VERSION_CHECK;
const originalOffline = process.env.PI_OFFLINE;

test.afterEach(() => {
  globalThis.fetch = originalFetch;
  delete globalThis[CACHE_SLOT];
  if (originalVersion === undefined) delete process.env.NEXT_PUBLIC_APP_VERSION;
  else process.env.NEXT_PUBLIC_APP_VERSION = originalVersion;
  if (originalSkip === undefined) delete process.env.OMP_WEB_SKIP_VERSION_CHECK;
  else process.env.OMP_WEB_SKIP_VERSION_CHECK = originalSkip;
  if (originalOffline === undefined) delete process.env.PI_OFFLINE;
  else process.env.PI_OFFLINE = originalOffline;
});

async function loadRoute() {
  const jiti = createJiti(import.meta.url, {
    alias: { "@": process.cwd() },
    interopDefault: true,
    moduleCache: false,
  });
  return jiti.import("./route.ts");
}

test("GET queries binbinao/omp-web GitHub Releases and preserves response shape", async () => {
  process.env.NEXT_PUBLIC_APP_VERSION = "0.28.0";
  delete process.env.OMP_WEB_SKIP_VERSION_CHECK;
  delete process.env.PI_OFFLINE;
  delete globalThis[CACHE_SLOT];

  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return new Response(JSON.stringify({ tag_name: "v0.29.0" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const { GET } = await loadRoute();
  const response = await GET();

  assert.equal(response.status, 200);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, GITHUB_LATEST_URL);
  assert.doesNotMatch(requests[0].url, /@agegr|pi-web|registry\.npmjs\.org/i);
  assert.equal(requests[0].init?.headers?.Accept, "application/vnd.github+json");
  assert.equal(requests[0].init?.headers?.["User-Agent"], "omp-web");
  assert.deepEqual(await response.json(), {
    currentVersion: "0.28.0",
    latestVersion: "0.29.0",
    updateAvailable: true,
    releaseUrl: "https://github.com/binbinao/omp-web/releases/tag/v0.29.0",
  });
});

test("GET returns 502 with error message when GitHub Releases fails", async () => {
  process.env.NEXT_PUBLIC_APP_VERSION = "0.28.0";
  delete process.env.OMP_WEB_SKIP_VERSION_CHECK;
  delete process.env.PI_OFFLINE;
  delete globalThis[CACHE_SLOT];

  globalThis.fetch = async () => new Response("rate limited", { status: 403 });

  const { GET } = await loadRoute();
  const response = await GET();

  assert.equal(response.status, 502);
  const body = await response.json();
  assert.equal(typeof body.error, "string");
  assert.match(body.error, /403/);
});

test("GET returns fallback payload without fetching when version check is skipped", async () => {
  process.env.NEXT_PUBLIC_APP_VERSION = "0.28.0";
  process.env.OMP_WEB_SKIP_VERSION_CHECK = "1";
  delete globalThis[CACHE_SLOT];

  let called = false;
  globalThis.fetch = async () => {
    called = true;
    throw new Error("should not be called");
  };

  const { GET } = await loadRoute();
  const response = await GET();

  assert.equal(called, false);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    currentVersion: "0.28.0",
    latestVersion: "0.28.0",
    updateAvailable: false,
    releaseUrl: "",
  });
});
