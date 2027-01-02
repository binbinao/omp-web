import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { SessionManager } = await jiti.import("@earendil-works/pi-coding-agent");
const { openSessionManager, readSessionHead, readSessionInfo, readSessionTitleSlot } = await jiti.import("./session-reader.ts");

function writeOmpStyleSession(root) {
  const sessionDir = join(root, "sessions", "--project--");
  const manager = SessionManager.create(join(root, "project"), sessionDir);
  // Entries the SDK itself writes, so the only foreign part is the title slot.
  manager.appendMessage({ role: "user", content: "hello" });
  manager.appendMessage({ role: "assistant", content: "hi there" });
  const file = manager.getSessionFile();
  const headerFirst = readFileSync(file, "utf8").trimEnd().split("\n");
  const titleSlot = JSON.stringify({
    type: "title",
    v: 1,
    title: "A titled omp session",
    updatedAt: new Date().toISOString(),
    pad: " ".repeat(120),
  });
  writeFileSync(file, `${titleSlot}\n${headerFirst.join("\n")}\n`);
  return file;
}

test("openSessionManager reads a title-first (omp) session file", () => {
  const root = mkdtempSync(join(tmpdir(), "omp-session-read-"));
  try {
    const file = writeOmpStyleSession(root);
    const sm = openSessionManager(file);
    assert.equal(sm.getEntries().length, 2);
    assert.equal(sm.getHeader()?.id, sm.getSessionId());
    assert.equal(sm.getLeafId(), sm.getEntries()[1].id);
    // pi titles live in session_info entries; the slot is not one of those.
    assert.equal(sm.getSessionName(), undefined);
    assert.equal(readSessionTitleSlot(file), "A titled omp session");
    // The cached read-only manager returns the same view.
    const again = openSessionManager(file);
    assert.equal(again.getLeafId(), sm.getLeafId());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("readSessionTitleSlot returns null for pi's header-first files", () => {
  const root = mkdtempSync(join(tmpdir(), "omp-session-read-"));
  try {
    const sessionDir = join(root, "sessions", "--project--");
    const manager = SessionManager.create(join(root, "project"), sessionDir);
    manager.appendMessage({ role: "user", content: "hello" });
    const file = manager.getSessionFile();
    assert.equal(readSessionTitleSlot(file), null);
    const sm = openSessionManager(file);
    assert.equal(sm.getEntries().length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("readSessionHead and readSessionInfo read header and line-3 relation metadata on title-first omp files", async () => {
  const root = mkdtempSync(join(tmpdir(), "omp-session-head-"));
  try {
    const file = writeOmpStyleSession(root);
    const head = readSessionHead(file);
    assert.ok(head, "expected readSessionHead to parse title-first omp session");
    assert.equal(head.header.cwd, join(root, "project"));
    assert.equal(head.familyParentId, null);

    // Now create a title-first subagent session with parentSession in header and relation on line 3.
    const sessionDir = join(root, "sessions", "--project--");
    const childManager = SessionManager.create(join(root, "project"), sessionDir);
    const parentId = head.header.id;
    childManager.appendCustomEntry("omp-web:subagent", {
      version: 1,
      parentSessionId: parentId,
      parentSessionPath: file,
      profile: "research",
      description: "inspect files",
    });
    childManager.appendMessage({ role: "user", content: "find bugs" });
    const childFile = childManager.getSessionFile();
    const lines = readFileSync(childFile, "utf8").trimEnd().split("\n");
    const parsedHeader = JSON.parse(lines[0]);
    parsedHeader.parentSession = file;
    lines[0] = JSON.stringify(parsedHeader);
    const titleSlot = JSON.stringify({
      type: "title",
      v: 1,
      title: "Subagent child",
      updatedAt: new Date().toISOString(),
    });
    writeFileSync(childFile, `${titleSlot}\n${lines.join("\n")}\n`);

    const childHead = readSessionHead(childFile);
    assert.ok(childHead, "expected readSessionHead to parse title-first subagent session");
    assert.equal(childHead.header.id, childManager.getSessionId());
    assert.equal(childHead.familyParentId, parentId);

    const info = await readSessionInfo(childFile);
    assert.equal(info?.relation?.kind, "subagent");
    assert.equal(info?.relation?.parentSessionId, parentId);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

