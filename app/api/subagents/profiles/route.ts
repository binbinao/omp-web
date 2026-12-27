import { NextResponse } from "next/server";
import { existsSync } from "fs";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "@/lib/file-access";
import {
  deleteSubagentProfile,
  listSubagentProfileSources,
  saveSubagentProfile,
  type SubagentProfile,
  type SubagentWritableScope,
} from "@/lib/subagents";
import { ompRuntimeEnabled, settingsAgentDir } from "@/lib/omp-rpc/omp-runtime";
import {
  deleteOmpAgent,
  listOmpAgents,
  readDisabledOmpAgents,
  saveOmpAgent,
  setOmpAgentDisabled,
} from "@/lib/subagents-omp";
import { writeDisabledBuiltInSubagent } from "@/lib/subagent-settings";
import { errorMessage } from "@/lib/errors";

export const dynamic = "force-dynamic";

async function validateCwd(cwd: unknown): Promise<string> {
  if (typeof cwd !== "string" || !cwd || !existsSync(cwd)) throw new Error("Valid cwd required");
  if (!isExistingFilePathAllowed(cwd, await getAllowedFileRoots())) throw new Error("Access denied");
  return cwd;
}

function validateScope(scope: unknown): SubagentWritableScope {
  if (scope !== "global" && scope !== "project") throw new Error("scope must be global or project");
  return scope;
}

/** A built-in has no file to save or delete, but its switch is persisted all the same. */
function validateToggleScope(scope: unknown): SubagentWritableScope | "builtin" {
  if (scope === "builtin") return scope;
  if (scope !== "global" && scope !== "project") throw new Error("scope must be global, project, or builtin");
  return scope;
}

export async function GET(req: Request) {
  try {
    // omp's task agents: `<agentDir>/agents` and `<cwd>/.omp/agents`, listed
    // like the pi panel lists profile sources (no trust gate on the listing).
    if (ompRuntimeEnabled()) {
      const cwd = typeof new URL(req.url).searchParams.get("cwd") === "string"
        ? (new URL(req.url).searchParams.get("cwd") as string)
        : "";
      if (!cwd || !existsSync(cwd)) throw new Error("Valid cwd required");
      const disabled = await readDisabledOmpAgents();
      return NextResponse.json({ profiles: listOmpAgents(cwd, settingsAgentDir(), disabled) });
    }
    const cwd = await validateCwd(new URL(req.url).searchParams.get("cwd"));
    return NextResponse.json({ profiles: listSubagentProfileSources(cwd) });
  } catch (error) {
    const message = errorMessage(error);
    return NextResponse.json({ error: message }, { status: message === "Access denied" ? 403 : 400 });
  }
}

export async function PUT(req: Request) {
  try {
    const body = await req.json() as {
      cwd?: unknown;
      scope?: unknown;
      profile?: Omit<SubagentProfile, "scope" | "filePath">;
    };
    if (!body.profile || typeof body.profile.name !== "string") {
      return NextResponse.json({ error: "profile required" }, { status: 400 });
    }
    if (ompRuntimeEnabled()) {
      const cwd = typeof body.cwd === "string" && body.cwd && existsSync(body.cwd) ? body.cwd : "";
      if (!cwd) throw new Error("Valid cwd required");
      const scope = validateScope(body.scope);
      return NextResponse.json({ profile: saveOmpAgent(cwd, settingsAgentDir(), scope, body.profile) });
    }
    const cwd = await validateCwd(body.cwd);
    const scope = validateScope(body.scope);
    return NextResponse.json({ profile: saveSubagentProfile(cwd, scope, body.profile) });
  } catch (error) {
    const message = errorMessage(error);
    return NextResponse.json({ error: message }, { status: message === "Access denied" ? 403 : 400 });
  }
}

export async function PATCH(req: Request) {
  try {
    const body = await req.json() as { cwd?: unknown; scope?: unknown; name?: unknown; enabled?: unknown };
    if (typeof body.name !== "string") return NextResponse.json({ error: "name required" }, { status: 400 });
    if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "enabled required" }, { status: 400 });
    if (ompRuntimeEnabled()) {
      // A task agent's switch is its membership in `task.disabledAgents`.
      const cwd = typeof body.cwd === "string" && body.cwd && existsSync(body.cwd) ? body.cwd : "";
      if (!cwd) throw new Error("Valid cwd required");
      const scope = validateScope(body.scope);
      await setOmpAgentDisabled(body.name, !body.enabled);
      const source = listOmpAgents(cwd, settingsAgentDir(), new Set()).find((profile) => profile.scope === scope && profile.name === body.name);
      if (!source) return NextResponse.json({ error: "Agent profile not found" }, { status: 404 });
      return NextResponse.json({ profile: { ...source, enabled: body.enabled } });
    }
    const cwd = await validateCwd(body.cwd);
    const scope = validateToggleScope(body.scope);
    const name = body.name;
    const source = listSubagentProfileSources(cwd).find((profile) =>
      profile.scope === scope && profile.name.toLowerCase() === name.toLowerCase()
    );
    if (!source) return NextResponse.json({ error: "Agent profile not found" }, { status: 404 });
    if (scope === "builtin") {
      writeDisabledBuiltInSubagent(source.name, !body.enabled);
      return NextResponse.json({ profile: { ...source, enabled: body.enabled } });
    }
    const profile: Omit<SubagentProfile, "scope" | "filePath"> = {
      name: source.name,
      displayName: source.displayName,
      description: source.description,
      systemPrompt: source.systemPrompt,
      tools: source.tools,
      ...(source.extensionTools !== undefined ? { extensionTools: [...source.extensionTools] } : {}),
      ...(source.disallowedExtensionTools !== undefined ? { disallowedExtensionTools: [...source.disallowedExtensionTools] } : {}),
      loadSkills: source.loadSkills,
      ...(source.skills !== undefined ? { skills: [...source.skills] } : {}),
      loadExtensions: source.loadExtensions,
      ...(source.extensions !== undefined ? { extensions: [...source.extensions] } : {}),
      codemode: source.codemode,
      mcp: source.mcp,
      promptMode: source.promptMode,
      model: source.model,
      thinking: source.thinking,
      maxTurns: source.maxTurns,
      inheritContext: source.inheritContext,
      runInBackground: source.runInBackground,
      color: source.color,
      isolation: source.isolation,
      persistSession: source.persistSession,
      enabled: source.enabled,
    };
    return NextResponse.json({ profile: saveSubagentProfile(cwd, scope, { ...profile, enabled: body.enabled }) });
  } catch (error) {
    const message = errorMessage(error);
    return NextResponse.json({ error: message }, { status: message === "Access denied" ? 403 : 400 });
  }
}

export async function DELETE(req: Request) {
  try {
    const body = await req.json() as { cwd?: unknown; scope?: unknown; name?: unknown };
    if (typeof body.name !== "string") return NextResponse.json({ error: "name required" }, { status: 400 });
    if (ompRuntimeEnabled()) {
      const cwd = typeof body.cwd === "string" && body.cwd && existsSync(body.cwd) ? body.cwd : "";
      if (!cwd) throw new Error("Valid cwd required");
      const scope = validateScope(body.scope);
      deleteOmpAgent(cwd, settingsAgentDir(), scope, body.name);
      return NextResponse.json({ ok: true });
    }
    const cwd = await validateCwd(body.cwd);
    const scope = validateScope(body.scope);
    deleteSubagentProfile(cwd, scope, body.name);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = errorMessage(error);
    return NextResponse.json({ error: message }, { status: message === "Access denied" ? 403 : 400 });
  }
}
