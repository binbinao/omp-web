import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { moduleCache: false });
const { sanitizeProjectCommandEnvironment } = await jiti.import("./project-command-env.ts");

test("sanitizes host variables using platform casing rules", () => {
  assert.deepEqual(
    sanitizeProjectCommandEnvironment(
      {
        PATH: "/usr/bin",
        PORT: "3000",
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_VERSION: "1.0.0",
        OMP_WEB_PASSWORD: "secret",
        USER_TOKEN: "keep",
      },
      "linux",
    ),
    {
      PATH: "/usr/bin",
      USER_TOKEN: "keep",
    },
  );

  assert.deepEqual(
    sanitizeProjectCommandEnvironment(
      {
        Path: "C:\\Windows\\System32",
        port: "3000",
        node_env: "production",
        next_runtime: "nodejs",
        omp_web_password: "secret",
        USER_TOKEN: "keep",
      },
      "win32",
    ),
    {
      Path: "C:\\Windows\\System32",
      USER_TOKEN: "keep",
    },
  );
});
