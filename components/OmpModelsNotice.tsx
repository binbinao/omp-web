"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { shortenPath } from "@/lib/display-path";
import { readJsonOrThrow } from "@/lib/fetch-json";
import { errorMessage } from "@/lib/errors";
import { ConfigPanelShell } from "./SettingsUi";

/**
 * The Models section for omp: omp configures its own models in `models.yml`
 * under its agent directory. The models omp reports are listed read-only;
 * a session's model is picked in the top bar.
 */
export function OmpModelsNotice({ embedded, cwd, onClose }: { embedded: boolean; cwd: string | null; onClose: () => void }) {
  const { t } = useI18n();
  const [models, setModels] = useState<{ id: string; providerName: string; name: string }[] | null>(null);
  const [modelsPath, setModelsPath] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/models-config")
      .then(async (response) => {
        const data = await readJsonOrThrow<{ modelsPath?: string }>(response);
        if (!cancelled && typeof data.modelsPath === "string" && data.modelsPath) {
          setModelsPath(data.modelsPath);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const params = cwd ? `?cwd=${encodeURIComponent(cwd)}` : "";
    void fetch(`/api/models${params}`)
      .then(async (response) => {
        const data = await readJsonOrThrow<{ modelList?: { id: string; providerName: string; name: string }[] }>(response);
        if (!cancelled) setModels(data.modelList ?? []);
      })
      .catch((cause) => {
        if (!cancelled) console.error(errorMessage(cause));
      });
    return () => { cancelled = true; };
  }, [cwd]);

  const pathLabel = modelsPath ? shortenPath(modelsPath) : "models.yml";

  return (
    <ConfigPanelShell embedded={embedded} title={t("common.models")} closeLabel={t("i18n.close")} onClose={onClose}>
      <p className="settings-general-description">{t("models.ompNote", { path: pathLabel })}</p>
      {models && models.length > 0 && (
        <div className="settings-chat-options" role="list" aria-label={t("common.models")}>
          {models.map((model) => (
            <div key={`${model.providerName}:${model.id}`} role="listitem" className="settings-chat-option settings-chat-switch-option">
              <span>{model.name}</span>
              <span className="settings-general-description">{model.providerName}</span>
            </div>
          ))}
        </div>
      )}
    </ConfigPanelShell>
  );
}
