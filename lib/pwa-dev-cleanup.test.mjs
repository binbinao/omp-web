import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { DEV_SERVICE_WORKER_CLEANUP_SCRIPT } from "./pwa-dev-cleanup.ts";

/** A browser origin: its service worker registrations, Cache Storage keys, and reload counter. */
function origin({ registrations = [], cacheKeys = [], unregister = () => true, deleteCache = () => true } = {}) {
  const calls = { unregistered: [], deleted: [], reloads: 0 };
  const sandbox = {
    navigator: {
      serviceWorker: {
        getRegistrations: async () => registrations.map((scope) => ({
          scope,
          unregister: async () => {
            calls.unregistered.push(scope);
            return unregister(scope);
          },
        })),
      },
    },
    caches: {
      keys: async () => [...cacheKeys],
      delete: async (key) => {
        calls.deleted.push(key);
        return deleteCache(key);
      },
    },
    window: { location: { reload: () => { calls.reloads += 1; } } },
  };
  return { sandbox, calls };
}

async function runCleanup(sandbox) {
  runInNewContext(DEV_SERVICE_WORKER_CLEANUP_SCRIPT, sandbox);
  await new Promise((resolve) => setImmediate(resolve));
}

test("cleans every stale worker and cache entry, including old pi-web caches, then reloads once", async () => {
  const cacheKeys = ["pi-web-static-0.25.0", "omp-web-static-0.29.1", "omp-web-runtime"];
  const { sandbox, calls } = origin({ registrations: ["/", "/other/"], cacheKeys });

  await runCleanup(sandbox);

  assert.deepEqual(calls.unregistered.sort(), ["/", "/other/"]);
  assert.deepEqual(calls.deleted.sort(), [...cacheKeys].sort());
  assert.equal(calls.reloads, 1);
});

test("a clean origin does no cleanup and does not reload", async () => {
  const { sandbox, calls } = origin();

  await runCleanup(sandbox);

  assert.deepEqual(calls.unregistered, []);
  assert.deepEqual(calls.deleted, []);
  assert.equal(calls.reloads, 0);
});

test("failed or refused cleanup operations never reload", async () => {
  const refused = origin({
    registrations: ["/"],
    cacheKeys: ["pi-web-static-0.25.0"],
    unregister: () => false,
    deleteCache: () => false,
  });
  await runCleanup(refused.sandbox);
  assert.equal(refused.calls.reloads, 0);

  const rejecting = origin({ registrations: ["/"], cacheKeys: ["pi-web-static-0.25.0"] });
  rejecting.sandbox.navigator.serviceWorker.getRegistrations = async () => {
    throw new Error("storage blocked");
  };
  rejecting.sandbox.caches.keys = async () => {
    throw new Error("storage blocked");
  };
  await runCleanup(rejecting.sandbox);
  assert.equal(rejecting.calls.reloads, 0);

  const throwing = origin({ registrations: ["/"], cacheKeys: ["pi-web-static-0.25.0"] });
  throwing.sandbox.navigator.serviceWorker.getRegistrations = async () => [{
    unregister: () => {
      throw new Error("storage blocked");
    },
  }];
  throwing.sandbox.caches.delete = () => {
    throw new Error("storage blocked");
  };
  await runCleanup(throwing.sandbox);
  assert.equal(throwing.calls.reloads, 0);
});

test("reloads once when only one kind of cleanup operation succeeds", async () => {
  const workerOnly = origin({ registrations: ["/"], cacheKeys: ["pi-web-static-0.25.0"], deleteCache: () => false });
  await runCleanup(workerOnly.sandbox);
  assert.equal(workerOnly.calls.reloads, 1);

  const cacheOnly = origin({ registrations: ["/"], cacheKeys: ["pi-web-static-0.25.0"], unregister: () => false });
  await runCleanup(cacheOnly.sandbox);
  assert.equal(cacheOnly.calls.reloads, 1);
});

test("leaves other browser storage untouched", async () => {
  const touched = [];
  const storage = (name) => new Proxy({}, { get: () => { touched.push(name); return () => {}; } });
  const { sandbox, calls } = origin({ registrations: ["/"], cacheKeys: ["pi-web-static-0.25.0"] });
  sandbox.localStorage = storage("localStorage");
  sandbox.sessionStorage = storage("sessionStorage");
  sandbox.indexedDB = storage("indexedDB");
  sandbox.document = {
    get cookie() {
      touched.push("cookie");
      return "";
    },
  };

  await runCleanup(sandbox);

  assert.deepEqual(touched, []);
  assert.equal(calls.reloads, 1);
});

test("does nothing where the browser exposes no service worker or Cache Storage", async () => {
  let reloads = 0;
  await runCleanup({ window: { location: { reload: () => { reloads += 1; } } } });

  assert.equal(reloads, 0);
});
