import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});
const { POST } = await jiti.import("./route.ts");
const { localDateStamp } = await jiti.import("../../../lib/default-cwd-name.ts");

test("creates and returns ~/omp-cwd/<YYYYMMDD>", async (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), "omp-web-default-cwd-"));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  process.env.HOME = home;
  if (process.platform === "win32") process.env.USERPROFILE = home;
  t.after(() => {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (process.platform === "win32") {
      if (prevUserProfile === undefined) delete process.env.USERPROFILE;
      else process.env.USERPROFILE = prevUserProfile;
    }
    rmSync(home, { recursive: true, force: true });
  });

  const response = await POST();
  assert.equal(response.status, 200);
  const body = await response.json();
  const expected = path.join(home, "omp-cwd", localDateStamp());
  assert.equal(body.cwd, expected);
  assert.equal(statSync(expected).isDirectory(), true);
});
