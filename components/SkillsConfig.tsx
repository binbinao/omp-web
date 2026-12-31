"use client";

import type {
  ProjectTrustStatus,
  SkillInfo as Skill,
  SkillsResponse,
  SkillToggleResult,
} from "@/lib/api-types";
import { displayPathWithin } from "@/lib/display-path";
import { parseFrontmatter } from "@/lib/frontmatter";
import type { Translate } from "@/lib/i18n/types";
import { OmpSkillsPanel } from "./OmpSkillsPanel";
import { itemsToSwitch } from "./settings-ui-helpers";

type SkillScope = "global" | "project" | "path";

export function sourceLabel(skill: Skill): SkillScope {
  const src = skill.sourceInfo?.source;
  const scope = skill.sourceInfo?.scope;
  if (scope === "user" || src === "user") return "global";
  if (scope === "project" || src === "project") return "project";
  return "path";
}

export function scopeLabel(scope: SkillScope, t: Translate): string {
  if (scope === "project") return t("skills.scope.project");
  if (scope === "global") return t("skills.scope.global");
  return t("skills.scope.path");
}

export function orderSkillsByDormancy<
  T extends Pick<Skill, "disableModelInvocation">,
>(skills: T[]): T[] {
  return [
    ...skills.filter((skill) => !skill.disableModelInvocation),
    ...skills.filter((skill) => skill.disableModelInvocation),
  ];
}

export function skillsToSwitch<
  T extends Pick<Skill, "disableModelInvocation">,
>(skills: T[], enabled: boolean): T[] {
  return itemsToSwitch(skills, enabled, (skill) => !skill.disableModelInvocation);
}

export function applySkillToggleResults<
  T extends Pick<Skill, "filePath" | "disableModelInvocation">,
>(skills: T[], results: SkillToggleResult[], disableModelInvocation: boolean): T[] {
  const changed = new Set(results.filter((result) => !result.error).map((result) => result.filePath));
  return skills.map((skill) =>
    changed.has(skill.filePath) ? { ...skill, disableModelInvocation } : skill,
  );
}

export function skillToggleError(result: Pick<SkillToggleResult, "error" | "code">, t: Translate): string | undefined {
  return result.code === "read_only" ? t("skills.readOnly") : result.error;
}

export function skillDiagnosticText(
  { type, message, path, collision }: SkillsResponse["diagnostics"][number],
  cwd: string,
  t: Translate,
): string {
  if (collision) {
    return t("skills.nameCollision", {
      name: collision.name,
      kept: displayPathWithin(collision.winnerPath, cwd),
      skipped: displayPathWithin(collision.loserPath, cwd),
    });
  }
  return `${type}: ${path ? `${displayPathWithin(path, cwd)}: ` : ""}${message}`;
}

export function skillInstructionsBody(content: string, name?: string): string {
  const body = parseFrontmatter(content).rest.trim();
  if (!name) return body;
  const firstLine = body.match(/^#{1,6}[ \t]+(.*?)[ \t]*#*[ \t]*(?:\r?\n|$)/);
  if (!firstLine || firstLine[1].trim().toLowerCase() !== name.trim().toLowerCase()) return body;
  return body.slice(firstLine[0].length).trim();
}

export function resolveSkillLink(href: string, fromDocument: string): { document: string; anchor: string } {
  const hash = href.indexOf("#");
  const [linkPath, anchor] = [hash < 0 ? href : href.slice(0, hash), hash < 0 ? "" : href.slice(hash + 1)]
    .map((part) => { try { return decodeURIComponent(part); } catch { return part; } });
  if (!linkPath) return { document: fromDocument, anchor };
  if (linkPath.startsWith("/")) return { document: linkPath, anchor };
  const parts = fromDocument.split("/").slice(0, -1);
  for (const part of linkPath.split("/")) {
    if (part === ".." && parts.length && parts[parts.length - 1] !== "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return { document: parts.join("/"), anchor };
}

interface Props {
  embedded?: boolean;
  cwd: string;
  trust?: ProjectTrustStatus | null;
  sessionId?: string | null;
  onClose: () => void;
  onReloaded?: () => void;
}

export function SkillsConfig({ embedded = false, cwd, onClose }: Props) {
  return <OmpSkillsPanel embedded={embedded} cwd={cwd} onClose={onClose} />;
}
