import { randomUUID } from "crypto";
import { closeSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { basename, join } from "path";
import { pathToFileURL } from "url";
import { NextResponse } from "next/server";
import { getPackageDir } from "@earendil-works/pi-coding-agent";
import { resolveSessionPath } from "@/lib/session-reader";
import { contentDisposition } from "@/lib/content-disposition";

export const runtime = "nodejs";

type ExportHtmlModule = {
  exportFromFile: (inputPath: string, outputPath: string) => Promise<string>;
};

function stripTitleSlotIfPresent(filePath: string, tempDir: string): string {
  const fd = openSync(filePath, "r");
  let firstLine = "";
  try {
    const buffer = Buffer.alloc(4096);
    const bytes = readSync(fd, buffer, 0, buffer.length, 0);
    firstLine = buffer.subarray(0, bytes).toString("utf8").split("\n", 1)[0] ?? "";
  } finally {
    closeSync(fd);
  }
  let parsed: { type?: string } | null = null;
  try {
    parsed = JSON.parse(firstLine.trim()) as { type?: string };
  } catch {
    return filePath;
  }
  if (parsed?.type !== "title") return filePath;

  const content = readFileSync(filePath, "utf8");
  const newline = content.indexOf("\n");
  const strippedPath = join(tempDir, basename(filePath));
  writeFileSync(strippedPath, newline === -1 ? "" : content.slice(newline + 1), "utf8");
  return strippedPath;
}

// What `pi --export` runs. Starting the CLI for it loads all of pi first, which
// takes seconds on some machines; the export itself is about 10 ms per MB.
async function exportSession(filePath: string, outputPath: string): Promise<void> {
  const exporterUrl = pathToFileURL(join(getPackageDir(), "dist", "core", "export-html", "index.js")).href;
  // A runtime file URL: keep the import native for Node instead of bundling.
  const { exportFromFile } = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ exporterUrl)) as ExportHtmlModule;
  await exportFromFile(filePath, outputPath);
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const inline = new URL(req.url).searchParams.get("inline") === "1";

  try {
    const filePath = await resolveSessionPath(id);
    if (!filePath) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    // Per-request private directory. A fixed /tmp/omp-web-export is created by
    // whichever OS user runs the first WebUI process; other users on the same
    // host then cannot write into it and history export fails.
    const tempDir = mkdtempSync(join(tmpdir(), "omp-web-export-"));
    const sessionBase = basename(filePath, ".jsonl");
    const fileName = `omp-session-${sessionBase}.html`;
    const outputPath = join(tempDir, `${randomUUID()}.html`);

    try {
      const exportInputPath = stripTitleSlotIfPresent(filePath, tempDir);
      await exportSession(exportInputPath, outputPath);

      const html = readFileSync(outputPath, "utf8");
      return new Response(html, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Disposition": contentDisposition(inline ? "inline" : "attachment", fileName, "session.html"),
          "Cache-Control": "no-cache",
          "Content-Security-Policy": "frame-ancestors 'none'",
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
        },
      });
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
