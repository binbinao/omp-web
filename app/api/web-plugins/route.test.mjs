import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});
const { GET } = await jiti.import("./route.ts");

test("web plugins route returns empty list and 404 for cards under omp-only runtime", async () => {
  const listRes = await GET(new Request("http://localhost:30141/api/web-plugins?cwd=/tmp&session=s1"));
  assert.equal(listRes.status, 200);
  assert.deepEqual(await listRes.json(), { cards: [] });

  const toolRes = await GET(new Request("http://localhost:30141/api/web-plugins?cwd=/tmp&tool=ask_user"));
  assert.equal(toolRes.status, 404);

  const reqRes = await GET(new Request("http://localhost:30141/api/web-plugins?session=s1&request=r1"));
  assert.equal(reqRes.status, 404);
});
