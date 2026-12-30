"use client";

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { sendAgentCommand } from "@/lib/agent-client";
import { shortenPath } from "@/lib/display-path";
import { errorMessage } from "@/lib/errors";
import { readJsonOrThrow } from "@/lib/fetch-json";
import { getLastSettingsSelection, setLastSettingsSelection } from "@/lib/settings-navigation";
import type { SkillInfo, SkillToggleResult, SkillsResponse } from "@/lib/api-types";
import {
  ConfigButton,
  ConfigDetail,
  ConfigDetailActions,
  ConfigDetailHeader,
  ConfigDetailHeaderInfo,
  ConfigDetailStack,
  ConfigDetailTitle,
  ConfigField,
  ConfigListAction,
  ConfigPanelShell,
  ConfigSidebar,
  ConfigSidebarGroupLabel,
  ConfigSidebarGroupSwitch,
  ConfigSidebarItem,
  ConfigSidebarList,
  ConfigSidebarText,
  ConfigSplitView,
  ConfigStatusDot,
  ConfigSwitch,
  useConfigDetailNavigation,
} from "./SettingsUi";
import {
  applySkillToggleResults,
  orderSkillsByDormancy,
  scopeLabel,
  skillInstructionsBody,
  skillsToSwitch,
  sourceLabel,
} from "./SkillsConfig";
import { MarkdownBody } from "./MarkdownBody";

interface GroupStatus {
  group: string;
  error: string;
}

/**
 * The Skills panel under the omp runtime: `omp skill list` as the listing,
 * each skill's switch writes the `hide` frontmatter flag (omp's own
 * model-invocation switch; hidden skills stay out of the system prompt), and
 * Add runs `omp skill install` against its Skillshare registry.
 */
export function OmpSkillsPanel({
  embedded,
  cwd,
  sessionId,
  onClose,
  onReloaded,
}: {
  embedded: boolean;
  cwd: string;
  sessionId: string | null;
  onClose: () => void;
  onReloaded?: () => void;
}) {
  const { t } = useI18n();
  const { openDetail } = useConfigDetailNavigation();
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [diagnostics, setDiagnostics] = useState<SkillsResponse["diagnostics"]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(() => getLastSettingsSelection("skills", cwd));
  const [toggling, setToggling] = useState<Set<string>>(new Set());
  const [saveError, setSaveError] = useState<string | null>(null);
  const [bulkGroup, setBulkGroup] = useState<string | null>(null);
  const [groupStatus, setGroupStatus] = useState<GroupStatus | null>(null);
  const [adding, setAdding] = useState(false);
  const [installSpec, setInstallSpec] = useState("");
  const [installScope, setInstallScope] = useState<"project" | "global">("global");
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [reloadNeeded, setReloadNeeded] = useState(Boolean(sessionId));
  const [reloading, setReloading] = useState(false);
  const [instructions, setInstructions] = useState<string | null>(null);
  const [instructionsError, setInstructionsError] = useState<string | null>(null);

  const loadSkills = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/skills?cwd=${encodeURIComponent(cwd)}`);
      const d = await readJsonOrThrow<Partial<SkillsResponse>>(res);
      const list = d.skills ?? [];
      setSkills(list);
      setDiagnostics(d.diagnostics ?? []);
      setSelected((current) => {
        if (current && list.some((skill) => skill.filePath === current)) return current;
        const initial = list.find((skill) => !skill.disableModelInvocation) ?? list[0];
        return initial?.filePath ?? null;
      });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [cwd]);

  useEffect(() => {
    void loadSkills();
  }, [loadSkills]);

  const selectedSkill = skills.find((skill) => skill.filePath === selected) ?? null;

  useEffect(() => {
    if (!selectedSkill || adding) {
      setInstructions(null);
      setInstructionsError(null);
      return;
    }
    const controller = new AbortController();
    setInstructions(null);
    setInstructionsError(null);
    fetch(`/api/skills/content?cwd=${encodeURIComponent(cwd)}&filePath=${encodeURIComponent(selectedSkill.filePath)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const d = (await res.json()) as { content?: string; error?: string };
        if (!res.ok || typeof d.content !== "string") throw new Error(d.error ?? `HTTP ${res.status}`);
        setInstructions(skillInstructionsBody(d.content, selectedSkill.name));
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setInstructionsError(errorMessage(e));
      });
    return () => controller.abort();
  }, [selectedSkill, adding, cwd]);

  const toggle = useCallback(async (skill: SkillInfo) => {
    const next = !skill.disableModelInvocation;
    setToggling((s) => new Set(s).add(skill.filePath));
    setSaveError(null);
    setGroupStatus(null);
    try {
      const res = await fetch("/api/skills", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cwd, filePath: skill.filePath, disableModelInvocation: next }),
      });
      const d = (await res.json()) as { success?: boolean } & Pick<SkillToggleResult, "error" | "code">;
      if (!res.ok || d.error) {
        setSaveError(d.error ?? `HTTP ${res.status}`);
        return;
      }
      setSkills((prev) => prev.map((s) => (s.filePath === skill.filePath ? { ...s, disableModelInvocation: next } : s)));
      setReloadNeeded(Boolean(sessionId));
    } catch (e) {
      setSaveError(errorMessage(e));
    } finally {
      setToggling((s) => {
        const n = new Set(s);
        n.delete(skill.filePath);
        return n;
      });
    }
  }, [cwd, sessionId]);

  const setGroupSkills = useCallback(async (group: string, groupSkills: SkillInfo[], enabled: boolean) => {
    const targets = skillsToSwitch(groupSkills, enabled);
    if (targets.length === 0) return;
    const filePaths = targets.map((skill) => skill.filePath);
    const disableModelInvocation = !enabled;
    setToggling((current) => new Set([...current, ...filePaths]));
    setBulkGroup(group);
    setSaveError(null);
    setGroupStatus(null);
    try {
      const res = await fetch("/api/skills", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cwd, filePaths, disableModelInvocation }),
      });
      const d = await readJsonOrThrow<{ results?: SkillToggleResult[] }>(res);
      if (!d.results) throw new Error(`HTTP ${res.status}`);
      setSkills((prev) => applySkillToggleResults(prev, d.results!, disableModelInvocation));
      setReloadNeeded(Boolean(sessionId));
      const failures = d.results.filter((result) => result.error);
      if (failures.length > 0) {
        const names = new Map(targets.map((skill) => [skill.filePath, skill.name]));
        setGroupStatus({
          group,
          error: [
            t("skills.bulkFailed", { count: failures.length, total: d.results.length }),
            ...failures.map((failure) => `${names.get(failure.filePath) ?? failure.filePath}: ${failure.error}`),
          ].join("\n"),
        });
      }
    } catch (e) {
      setGroupStatus({ group, error: errorMessage(e) });
    } finally {
      setToggling((current) => {
        const next = new Set(current);
        for (const filePath of filePaths) next.delete(filePath);
        return next;
      });
      setBulkGroup(null);
    }
  }, [cwd, sessionId, t]);

  const install = async () => {
    const spec = installSpec.trim();
    if (!spec) return;
    setInstalling(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await fetch("/api/skills/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ package: spec, scope: installScope, cwd }),
      });
      const d = (await res.json()) as { success?: boolean; error?: string };
      if (!res.ok || (!d.success && d.error)) throw new Error(d.error ?? `HTTP ${res.status}`);
      setInstallSpec("");
      setAdding(false);
      setActionMessage(t("skills.ompInstalled"));
      await loadSkills();
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setInstalling(false);
    }
  };

  const reloadSession = async () => {
    if (!sessionId) return;
    setReloading(true);
    try {
      await sendAgentCommand(sessionId, { type: "reload" });
      setReloadNeeded(false);
      onReloaded?.();
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setReloading(false);
    }
  };

  const groups: { label: string; skills: SkillInfo[] }[] = [];
  for (const scope of ["project", "global", "path"] as const) {
    const inScope = skills.filter((skill) => sourceLabel(skill) === scope);
    if (inScope.length > 0) groups.push({ label: scopeLabel(scope, t), skills: inScope });
  }

  return (
    <ConfigPanelShell embedded={embedded} title={t("common.skills")} subtitle={shortenPath(cwd)} closeLabel={t("i18n.close")} onClose={onClose}>
      <div className="agents-feature-setting">
        <div className="agents-feature-copy">
          <strong>{t("common.skills")}</strong>
          <span>{t("skills.ompNote")}</span>
          {reloadNeeded && <span role="status" className="agents-feature-reload-notice">{t("agents.reloadRequired")}</span>}
        </div>
        <div className="agents-feature-actions">
          {reloadNeeded && sessionId && (
            <ConfigButton size="small" onClick={() => void reloadSession()} disabled={reloading || toggling.size > 0 || installing}>
              {reloading ? t("agents.reloading") : t("agents.reloadSession")}
            </ConfigButton>
          )}
        </div>
      </div>
      <ConfigSplitView>
        <ConfigSidebar>
          <ConfigSidebarList>
            <ConfigListAction active={adding} onClick={() => { setAdding(true); setSelected(null); setLastSettingsSelection("skills", cwd, null); openDetail(); }}>
              {t("i18n.addSkill")}
            </ConfigListAction>
            {loading ? (
              <div className="config-sidebar-message">{t("i18n.loading")}</div>
            ) : error ? (
              <div role="alert" className="config-sidebar-message is-error">{error}</div>
            ) : skills.length === 0 ? (
              <div className="config-sidebar-message is-empty">{t("i18n.noSkills")}</div>
            ) : (
              groups.map(({ label, skills: groupSkills }) => {
                const ordered = orderSkillsByDormancy(groupSkills);
                const visible = ordered.filter((skill) => !skill.disableModelInvocation).length;
                return (
                  <div key={label} className="config-sidebar-group">
                    <ConfigSidebarGroupLabel
                      aside={
                        <ConfigSidebarGroupSwitch
                          enabled={visible}
                          total={ordered.length}
                          label={t(visible === ordered.length ? "skills.groupSwitchOn" : "skills.groupSwitchOff", { group: label })}
                          loading={bulkGroup === label}
                          onChange={(enabled) => void setGroupSkills(label, groupSkills, enabled)}
                          disabled={loading || toggling.size > 0 || installing}
                        />
                      }
                    >
                      {label}
                    </ConfigSidebarGroupLabel>
                    {ordered.map((skill) => (
                      <ConfigSidebarItem
                        key={skill.filePath}
                        active={selected === skill.filePath && !adding}
                        onClick={() => {
                          setSelected(skill.filePath);
                          setLastSettingsSelection("skills", cwd, skill.filePath);
                          setAdding(false);
                          openDetail();
                        }}
                      >
                        <ConfigStatusDot active={!skill.disableModelInvocation} />
                        <ConfigSidebarText className={`is-grow${skill.disableModelInvocation ? " is-muted" : ""}`}>{skill.name}</ConfigSidebarText>
                      </ConfigSidebarItem>
                    ))}
                    {groupStatus?.group === label && (
                      <div role="alert" className="config-sidebar-message is-error">{groupStatus.error}</div>
                    )}
                  </div>
                );
              })
            )}
            {diagnostics.map((diagnostic) => (
              <div key={`diag:${diagnostic.message}`} className="config-sidebar-message">{diagnostic.message}</div>
            ))}
          </ConfigSidebarList>
        </ConfigSidebar>
        <ConfigDetailStack>
          {actionError && <div role="alert" className="config-sidebar-message is-error">{actionError}</div>}
          {actionMessage && <div role="status" className="config-sidebar-message">{actionMessage}</div>}
          {adding ? (
            <>
              <ConfigDetailHeader>
                <ConfigDetailTitle>{t("i18n.addSkill")}</ConfigDetailTitle>
                <ConfigDetailHeaderInfo>{t("skills.ompAddHint")}</ConfigDetailHeaderInfo>
              </ConfigDetailHeader>
              <ConfigField label={t("i18n.source")}>
                <input
                  className="config-add-source-input"
                  value={installSpec}
                  placeholder="@alice/pdf-tools"
                  onChange={(event) => setInstallSpec(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter") void install(); }}
                  disabled={installing}
                  aria-label={t("i18n.source")}
                />
              </ConfigField>
              <ConfigField label={t("config.saveTo")}>
                <select
                  className="mcp-add-input"
                  value={installScope}
                  onChange={(event) => setInstallScope(event.target.value as "project" | "global")}
                  disabled={installing}
                  aria-label={t("config.saveTo")}
                >
                  <option value="global">{t("skills.scope.global")}</option>
                  <option value="project">{t("skills.scope.project")}</option>
                </select>
              </ConfigField>
              <ConfigDetailActions>
                <ConfigButton variant="primary" onClick={() => void install()} disabled={!installSpec.trim() || installing}>
                  {installing ? t("i18n.installing") : t("i18n.install")}
                </ConfigButton>
                <ConfigButton onClick={() => setAdding(false)} disabled={installing}>{t("i18n.cancel")}</ConfigButton>
              </ConfigDetailActions>
            </>
          ) : selectedSkill ? (
            <>
              <ConfigDetailHeader>
                <ConfigDetailTitle>{selectedSkill.name}</ConfigDetailTitle>
                <ConfigDetailHeaderInfo>
                  {sourceLabel(selectedSkill) !== "path" ? scopeLabel(sourceLabel(selectedSkill), t) : shortenPath(selectedSkill.filePath)}
                  {selectedSkill.sourceInfo?.source ? ` · ${selectedSkill.sourceInfo.source}` : ""}
                </ConfigDetailHeaderInfo>
              </ConfigDetailHeader>
              <ConfigField label={selectedSkill.disableModelInvocation ? t("i18n.hiddenFromPrompt") : t("i18n.visibleInPrompt")}>
                <ConfigSwitch
                  checked={!selectedSkill.disableModelInvocation}
                  loading={toggling.has(selectedSkill.filePath)}
                  label={selectedSkill.disableModelInvocation ? t("i18n.hiddenFromPrompt") : t("i18n.visibleInPrompt")}
                  onChange={() => void toggle(selectedSkill)}
                />
              </ConfigField>
              {saveError && <div role="alert" className="config-sidebar-message is-error">{saveError}</div>}
              <ConfigDetail>
                {instructionsError ? (
                  <div role="alert" className="config-sidebar-message is-error">{instructionsError}</div>
                ) : instructions === null ? (
                  <div className="config-sidebar-message">{t("i18n.loading")}</div>
                ) : (
                  <MarkdownBody>{instructions}</MarkdownBody>
                )}
              </ConfigDetail>
            </>
          ) : (
            <ConfigDetailHeader>
              <ConfigDetailTitle>{t("i18n.noSkills")}</ConfigDetailTitle>
            </ConfigDetailHeader>
          )}
        </ConfigDetailStack>
      </ConfigSplitView>
    </ConfigPanelShell>
  );
}
