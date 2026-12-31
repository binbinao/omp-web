"use client";

import { useI18n } from "@/hooks/useI18n";
import type { ModelsSettingsTarget } from "@/lib/settings-navigation";

interface Props {
  onOpenModelsSettings: (target: ModelsSettingsTarget) => void;
  labelledBy: string;
}

/**
 * The "Get started" page's model step when omp reports no available models:
 * points users to Settings › Models (which names the resolved `models.yml` path).
 */
export function ModelOnboarding({ onOpenModelsSettings, labelledBy }: Props) {
  const { t } = useI18n();
  return (
    <div className="model-onboarding" aria-labelledby={labelledBy}>
      <p className="settings-general-description">{t("models.ompNote", { path: "models.yml" })}</p>
      <button
        type="button"
        className="model-onboarding-more"
        onClick={() => onOpenModelsSettings({ type: "add-provider" })}
      >
        {t("common.models")}
      </button>
    </div>
  );
}
