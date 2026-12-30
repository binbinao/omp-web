"use client";

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { sendAgentCommand } from "@/lib/agent-client";
import { shortenPath } from "@/lib/display-path";
import { errorMessage } from "@/lib/errors";
import type { PluginsResponse } from "@/lib/api-types";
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

function packageKey(pkg: { source: string }): string {
  return `pkg:${pkg.source}`;
}

/**
 * The Plugins panel under the omp runtime: omp's own plugins, one global
 * list, every action through omp's CLI (`POST /api/plugins`), and its
 * top-level auto-discovered extensions listed read-only.
 */
export function OmpPluginsPanel({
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
  const [data, setData] = useState<PluginsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [installSource, setInstallSource] = useState("");
  const [reloadNeeded, setReloadNeeded] = useState(Boolean(sessionId));
  const [reloading, setReloading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/plugins?cwd=${encodeURIComponent(cwd)}`);
      const next = (await response.json()) as PluginsResponse & { error?: string };
      if (!response.ok || !Array.isArray(next.packages)) throw new Error(next.error || `HTTP ${response.status}`);
      setData(next);
      setSelected((current) => {
        const keys = next.packages.map(packageKey);
        if (current && keys.includes(current)) return current;
        return keys[0] ?? null;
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

  const run = useCallback(
    async (action: string, source: string, label: string) => {
      setBusyKey(label);
      setActionError(null);
      setActionMessage(null);
      try {
        const response = await fetch("/api/plugins", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, source, scope: "global", cwd }),
        });
        const next = (await response.json()) as PluginsResponse & { error?: string };
        if (!response.ok) throw new Error(next.error || `HTTP ${response.status}`);
        setData(next);
        setSelected((current) => {
          const keys = next.packages.map(packageKey);
          return current && keys.includes(current) ? current : (keys[0] ?? null);
        });
        if (action === "remove") setActionMessage(t("i18n.packageRemoved"));
        if (action === "install") setActionMessage(t("i18n.packageInstalled"));
        if (action === "update") setActionMessage(t("i18n.packageUpdated"));
        if (action === "enable" || action === "disable") {
          setActionMessage(action === "enable" ? t("i18n.packageEnabled") : t("i18n.packageDisabled"));
          setReloadNeeded(Boolean(sessionId));
        }
      } catch (cause) {
        setActionError(errorMessage(cause));
      } finally {
        setBusyKey(null);
      }
    },
    [cwd, sessionId, t],
  );

  const toggle = useCallback(
    (source: string, enabled: boolean) => void run(enabled ? "enable" : "disable", source, `toggle:${source}`),
    [run],
  );

  const install = () => {
    const source = installSource.trim();
    if (!source) return;
    setInstallSource("");
    setAdding(false);
    void run("install", source, "install");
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

  const packages = data?.packages ?? [];
  const extensions = data?.standaloneExtensions ?? [];
  const diagnostics = data?.diagnostics ?? [];
  const selectedPkg = packages.find((pkg) => packageKey(pkg) === selected);
  const anyBusy = busyKey !== null;

  return (
    <ConfigPanelShell embedded={embedded} title={t("common.plugins")} subtitle={shortenPath(cwd)} closeLabel={t("i18n.close")} onClose={onClose}>
      <div className="agents-feature-setting">
        <div className="agents-feature-copy">
          <strong>{t("i18n.plugins")}</strong>
          <span>{t("plugins.ompNote")}</span>
          {reloadNeeded && <span role="status" className="agents-feature-reload-notice">{t("agents.reloadRequired")}</span>}
        </div>
        <div className="agents-feature-actions">
          {reloadNeeded && sessionId && (
            <ConfigButton size="small" onClick={() => void reloadSession()} disabled={reloading || anyBusy}>
              {reloading ? t("agents.reloading") : t("agents.reloadSession")}
            </ConfigButton>
          )}
        </div>
      </div>
      <ConfigSplitView>
        <ConfigSidebar>
          <ConfigSidebarList>
            <ConfigListAction active={adding} onClick={() => { setAdding(true); openDetail(); }}>
              {t("i18n.addPlugin")}
            </ConfigListAction>
            {loading ? (
              <div className="config-sidebar-message">{t("i18n.loading")}</div>
            ) : error ? (
              <div role="alert" className="config-sidebar-message is-error">{error}</div>
            ) : null}
            {packages.map((pkg) => {
              const key = packageKey(pkg);
              return (
                <ConfigSidebarItem key={key} active={selected === key && !adding} onClick={() => { setSelected(key); setAdding(false); openDetail(); }}>
                  <ConfigStatusDot active={!pkg.disabled} />
                  <ConfigSidebarText className={`is-grow${pkg.disabled ? " is-muted" : ""}`}>{pkg.packageName || pkg.source}</ConfigSidebarText>
                </ConfigSidebarItem>
              );
            })}
            {extensions.length > 0 && (
              <div className="config-sidebar-group">
                <ConfigSidebarGroupLabel>{t("i18n.extensions")}</ConfigSidebarGroupLabel>
                {extensions.map((extension) => (
                  <ConfigSidebarItem key={`ext:${extension.path}`} active={false} onClick={() => {}}>
                    <ConfigStatusDot active />
                    <ConfigSidebarText className="is-grow">{extension.name}</ConfigSidebarText>
                  </ConfigSidebarItem>
                ))}
              </div>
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
                <ConfigDetailTitle>{t("i18n.addPlugin")}</ConfigDetailTitle>
                <ConfigDetailHeaderInfo>{t("plugins.ompAddHint")}</ConfigDetailHeaderInfo>
              </ConfigDetailHeader>
              <ConfigField label={t("i18n.source")}>
                <input
                  className="config-add-source-input"
                  value={installSource}
                  placeholder="superpowers@superpowers-dev"
                  onChange={(event) => setInstallSource(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter") install(); }}
                  disabled={busyKey === "install"}
                  aria-label={t("i18n.source")}
                />
              </ConfigField>
              <ConfigDetailActions>
                <ConfigButton variant="primary" onClick={install} disabled={!installSource.trim() || busyKey === "install"}>
                  {busyKey === "install" ? t("i18n.installing") : t("i18n.install")}
                </ConfigButton>
                <ConfigButton onClick={() => setAdding(false)} disabled={busyKey === "install"}>{t("i18n.cancel")}</ConfigButton>
              </ConfigDetailActions>
            </>
          ) : selectedPkg ? (
            <>
              <ConfigDetailHeader>
                <ConfigDetailTitle>{selectedPkg.packageName || selectedPkg.source}</ConfigDetailTitle>
                <ConfigDetailHeaderInfo>
                  {selectedPkg.source}{selectedPkg.version ? ` · ${selectedPkg.version}` : ""}
                </ConfigDetailHeaderInfo>
              </ConfigDetailHeader>
              <ConfigField label={selectedPkg.disabled ? t("i18n.disablePackage") : t("i18n.enablePackage")}>
                <ConfigSwitch
                  checked={!selectedPkg.disabled}
                  loading={busyKey === `toggle:${selectedPkg.source}`}
                  label={selectedPkg.disabled ? t("i18n.disablePackage") : t("i18n.enablePackage")}
                  onChange={(enabled) => toggle(selectedPkg.source, enabled)}
                />
              </ConfigField>
              <ConfigDetailActions>
                <ConfigButton
                  onClick={() => void run("update", selectedPkg.source, `update:${selectedPkg.source}`)}
                  disabled={busyKey === `update:${selectedPkg.source}`}
                >
                  {busyKey === `update:${selectedPkg.source}` ? t("i18n.updating") : t("i18n.update")}
                </ConfigButton>
                <ConfigButton variant="danger" onClick={() => void run("remove", selectedPkg.source, `remove:${selectedPkg.source}`)} disabled={busyKey === `remove:${selectedPkg.source}`}>
                  {busyKey === `remove:${selectedPkg.source}` ? t("i18n.removing") : t("i18n.remove")}
                </ConfigButton>
              </ConfigDetailActions>
            </>
          ) : (
            <ConfigDetailHeader>
              <ConfigDetailTitle>{t("i18n.noPlugins")}</ConfigDetailTitle>
            </ConfigDetailHeader>
          )}
        </ConfigDetailStack>
      </ConfigSplitView>
    </ConfigPanelShell>
  );
}
