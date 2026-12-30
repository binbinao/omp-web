"use client";

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { sendAgentCommand } from "@/lib/agent-client";
import { shortenPath } from "@/lib/display-path";
import { errorMessage } from "@/lib/errors";
import type { SubagentProfilesResponse } from "@/lib/api-types";
import type { SubagentProfile } from "@/lib/subagents";
import { profileKey } from "./agents-config-helpers";
import {
  ConfigButton,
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
  ConfigSidebarItem,
  ConfigSidebarList,
  ConfigSidebarText,
  ConfigSplitView,
  ConfigStatusDot,
  ConfigSwitch,
  useConfigDetailNavigation,
} from "./SettingsUi";

interface Draft {
  name: string;
  description: string;
  tools: string;
  systemPrompt: string;
}

function draftOf(profile: SubagentProfile): Draft {
  return {
    name: profile.name,
    description: profile.description,
    tools: profile.tools.join(", "),
    systemPrompt: profile.systemPrompt,
  };
}

/**
 * The Sub-agents panel under the omp runtime: omp's task agents, the `.md`
 * files in `<agentDir>/agents` (user) and `<cwd>/.omp/agents` (project).
 * A row's switch is its membership in omp's `task.disabledAgents`; editing
 * writes the file's name/description/tools frontmatter and prompt body.
 */
export function OmpAgentsPanel({
  embedded,
  cwd,
  sessionId,
  onClose,
  onReloaded,
  onDirtyChange,
}: {
  embedded: boolean;
  cwd: string;
  sessionId: string | null;
  onClose: () => void;
  onReloaded?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useI18n();
  const { openDetail } = useConfigDetailNavigation();
  const [profiles, setProfiles] = useState<SubagentProfile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createScope, setCreateScope] = useState<"project" | "global">("project");
  const [draft, setDraft] = useState<Draft>({ name: "", description: "", tools: "", systemPrompt: "" });
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [reloadNeeded, setReloadNeeded] = useState(Boolean(sessionId));
  const [reloading, setReloading] = useState(false);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/subagents/profiles?cwd=${encodeURIComponent(cwd)}`);
      const data = (await response.json()) as SubagentProfilesResponse & { error?: string };
      if (!response.ok || !Array.isArray(data.profiles)) throw new Error(data.error || `HTTP ${response.status}`);
      setProfiles(data.profiles);
      setSelectedKey((current) => {
        if (current && data.profiles.some((profile) => profileKey(profile) === current)) return current;
        return data.profiles[0] ? profileKey(data.profiles[0]) : null;
      });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, [cwd]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = profiles.find((profile) => profileKey(profile) === selectedKey);

  useEffect(() => {
    if (!creating && selected && !dirty) {
      setDraft(draftOf(selected));
    }
  }, [creating, selected, dirty]);

  const selectProfile = (profile: SubagentProfile) => {
    if (dirty) return;
    setCreating(false);
    setSelectedKey(profileKey(profile));
    setDraft(draftOf(profile));
    setActionError(null);
    setActionMessage(null);
  };

  const startCreate = () => {
    if (dirty) return;
    setCreating(true);
    setCreateScope("project");
    setDraft({ name: "", description: "", tools: "", systemPrompt: "" });
    setDirty(false);
    setActionError(null);
    setActionMessage(null);
  };

  const save = async () => {
    const name = draft.name.trim();
    if (!name) return;
    const scope: "project" | "global" = creating ? createScope : (selected?.scope === "global" ? "global" : "project");
    if (profiles.some((profile) => profile.scope === scope && profile.name === name && (creating || profileKey(profile) !== selectedKey))) {
      setActionError(t("agents.duplicate"));
      return;
    }
    setSaving(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const response = await fetch("/api/subagents/profiles", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cwd,
          scope,
          profile: {
            name,
            displayName: name,
            description: draft.description,
            systemPrompt: draft.systemPrompt,
            tools: draft.tools.split(",").map((item) => item.trim()).filter(Boolean),
          },
        }),
      });
      const data = (await response.json()) as { profile?: SubagentProfile; error?: string };
      if (!response.ok || !data.profile) throw new Error(data.error || `HTTP ${response.status}`);
      setProfiles((current) => [...current.filter((profile) => profileKey(profile) !== profileKey(data.profile!)), data.profile!]);
      setSelectedKey(profileKey(data.profile));
      setDraft(draftOf(data.profile));
      setCreating(false);
      setDirty(false);
      setActionMessage(t("i18n.saved"));
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    const profile = profiles.find((item) => profileKey(item) === selectedKey);
    if (!profile || profile.scope === "builtin") return;
    if (!window.confirm(t("agents.deleteConfirm"))) return;
    setSaving(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const response = await fetch("/api/subagents/profiles", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cwd, scope: profile.scope, name: profile.name }),
      });
      const data = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok || data.ok !== true) throw new Error(data.error || `HTTP ${response.status}`);
      const remaining = profiles.filter((item) => profileKey(item) !== profileKey(profile));
      const next = remaining[0] ?? null;
      setProfiles(remaining);
      setSelectedKey(next ? profileKey(next) : null);
      setDraft(next ? draftOf(next) : { name: "", description: "", tools: "", systemPrompt: "" });
      setDirty(false);
      setActionMessage(t("i18n.deletedFile"));
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (profile: SubagentProfile, enabled: boolean) => {
    setTogglingKey(profileKey(profile));
    setActionError(null);
    setActionMessage(null);
    try {
      const response = await fetch("/api/subagents/profiles", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cwd, scope: profile.scope, name: profile.name, enabled }),
      });
      const data = (await response.json()) as { profile?: SubagentProfile; error?: string };
      if (!response.ok || !data.profile) throw new Error(data.error || `HTTP ${response.status}`);
      setProfiles((current) => current.map((item) => (profileKey(item) === profileKey(profile) ? data.profile! : item)));
      setReloadNeeded(Boolean(sessionId));
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setTogglingKey(null);
    }
  };

  const reloadSession = async () => {
    if (!sessionId) return;
    setReloading(true);
    try {
      await sendAgentCommand(sessionId, { type: "reload" });
      setReloadNeeded(false);
      onReloaded?.();
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setReloading(false);
    }
  };

  const busy = saving || togglingKey !== null;
  const scopes = ["project", "global"] as const;
  const draftProfile = selected ?? profiles[0];

  return (
    <ConfigPanelShell embedded={embedded} title={t("common.agents")} subtitle={shortenPath(cwd)} closeLabel={t("agents.close")} onClose={onClose}>
      <div className="agents-feature-setting">
        <div className="agents-feature-copy">
          <strong>{t("agents.builtInTitle")}</strong>
          <span>{t("agents.ompNote")}</span>
          {reloadNeeded && <span role="status" className="agents-feature-reload-notice">{t("agents.reloadRequired")}</span>}
        </div>
        <div className="agents-feature-actions">
          {reloadNeeded && sessionId && (
            <ConfigButton size="small" onClick={() => void reloadSession()} disabled={reloading || busy}>
              {reloading ? t("agents.reloading") : t("agents.reloadSession")}
            </ConfigButton>
          )}
        </div>
      </div>
      <ConfigSplitView>
        <ConfigSidebar>
          <ConfigSidebarList>
            <ConfigListAction active={creating} onClick={startCreate}>
              {t("agents.new")}
            </ConfigListAction>
            {loading ? (
              <div className="config-sidebar-message">{t("agents.loading")}</div>
            ) : error ? (
              <div role="alert" className="config-sidebar-message is-error">{error}</div>
            ) : (
              scopes.map((scope) => {
                const scoped = profiles.filter((profile) => profile.scope === scope);
                if (scoped.length === 0) return null;
                return (
                  <div key={scope} className="config-sidebar-group">
                    <ConfigSidebarGroupLabel>{t(`agents.scope.${scope}`)}</ConfigSidebarGroupLabel>
                    {scoped.map((profile) => (
                      <ConfigSidebarItem
                        key={profileKey(profile)}
                        active={selectedKey === profileKey(profile) && !creating}
                        onClick={() => { selectProfile(profile); openDetail(); }}
                      >
                        <ConfigStatusDot active={profile.enabled} />
                        <ConfigSidebarText className={`is-grow${profile.enabled ? "" : " is-muted"}`}>{profile.displayName}</ConfigSidebarText>
                      </ConfigSidebarItem>
                    ))}
                  </div>
                );
              })
            )}
          </ConfigSidebarList>
        </ConfigSidebar>
        <ConfigDetailStack>
          {actionError && <div role="alert" className="config-sidebar-message is-error">{actionError}</div>}
          {actionMessage && <div role="status" className="config-sidebar-message">{actionMessage}</div>}
          {creating || draftProfile ? (
            <>
              <ConfigDetailHeader>
                <ConfigDetailTitle>{creating ? t("agents.new") : draftProfile.displayName}</ConfigDetailTitle>
                {!creating && draftProfile && (
                  <ConfigDetailHeaderInfo>
                    {t(`agents.scope.${draftProfile.scope}`)} · {draftProfile.filePath ? shortenPath(draftProfile.filePath) : ""}
                  </ConfigDetailHeaderInfo>
                )}
              </ConfigDetailHeader>
              {creating && (
                <ConfigField label={t("config.saveTo")}>
                  <select
                    className="mcp-add-input"
                    value={createScope}
                    onChange={(event) => setCreateScope(event.target.value as "project" | "global")}
                    disabled={saving}
                    aria-label={t("config.saveTo")}
                  >
                    <option value="project">{t("agents.scope.project")}</option>
                    <option value="global">{t("agents.scope.global")}</option>
                  </select>
                </ConfigField>
              )}
              <ConfigField label={t("agents.name")}>
                <input
                  className="config-add-source-input"
                  value={draft.name}
                  onChange={(event) => { setDraft({ ...draft, name: event.target.value }); setDirty(true); }}
                  disabled={saving || !creating}
                  aria-label={t("agents.name")}
                />
              </ConfigField>
              <ConfigField label={t("agents.description")}>
                <input
                  className="config-add-source-input"
                  value={draft.description}
                  onChange={(event) => { setDraft({ ...draft, description: event.target.value }); setDirty(true); }}
                  disabled={saving}
                  aria-label={t("agents.description")}
                />
              </ConfigField>
              <ConfigField label={t("agents.tools")}>
                <input
                  className="config-add-source-input"
                  value={draft.tools}
                  placeholder="read, grep, bash"
                  onChange={(event) => { setDraft({ ...draft, tools: event.target.value }); setDirty(true); }}
                  disabled={saving}
                  aria-label={t("agents.tools")}
                />
              </ConfigField>
              <ConfigField label={t("agents.prompt")}>
                <textarea
                  className="config-add-source-input is-multiline"
                  value={draft.systemPrompt}
                  onChange={(event) => { setDraft({ ...draft, systemPrompt: event.target.value }); setDirty(true); }}
                  disabled={saving}
                  rows={14}
                  aria-label={t("agents.prompt")}
                />
              </ConfigField>
              <ConfigDetailActions>
                {!creating && draftProfile && (
                  <ConfigSwitch
                    checked={draftProfile.enabled}
                    loading={togglingKey === profileKey(draftProfile)}
                    label={draftProfile.enabled ? t("agents.disable") : t("agents.enable")}
                    onChange={(enabled) => void toggle(draftProfile, enabled)}
                  />
                )}
                <ConfigButton variant="primary" onClick={() => void save()} disabled={busy || !draft.name.trim() || !dirty}>
                  {saving ? t("agents.saving") : t("agents.save")}
                </ConfigButton>
                {!creating && selected && selected.scope !== "builtin" && (
                  <ConfigButton variant="danger" onClick={() => void remove()} disabled={busy}>
                    {t("agents.delete")}
                  </ConfigButton>
                )}
              </ConfigDetailActions>
            </>
          ) : (
            <ConfigDetailHeader>
              <ConfigDetailTitle>{t("agents.empty")}</ConfigDetailTitle>
            </ConfigDetailHeader>
          )}
        </ConfigDetailStack>
      </ConfigSplitView>
    </ConfigPanelShell>
  );
}
