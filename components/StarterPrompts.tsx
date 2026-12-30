"use client";

import { useI18n } from "@/hooks/useI18n";

interface StarterPromptsProps {
  onSelect: (prompt: string) => void;
}

/** Starter prompt chips and a single-line tips bar for an empty new session. */
export function StarterPrompts({ onSelect }: StarterPromptsProps) {
  const { t } = useI18n();
  const prompts = [
    t("starter.promptExplain"),
    t("starter.promptImprove"),
    t("starter.promptTdd"),
    t("starter.promptReview"),
  ];
  return (
    <div className="starter-prompts">
      <div className="starter-prompts-list">
        {prompts.map((prompt) => (
          <button
            key={prompt}
            type="button"
            className="starter-prompt-chip"
            onClick={() => onSelect(prompt)}
          >
            {prompt}
          </button>
        ))}
      </div>
      <p className="starter-tips">{t("starter.tips")}</p>
    </div>
  );
}
