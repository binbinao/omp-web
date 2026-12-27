"use client";

import { useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { useFontPreferences } from "@/hooks/useFontPreferences";
import { FONT_FAMILY_MAX_LENGTH, FONT_WEIGHT_DEFAULT, FONT_WEIGHT_OPTIONS, type FontKind } from "@/lib/font-preferences";
import { ConfigButton } from "./SettingsUi";

const FONT_FIELDS = [
  { kind: "ui", label: "settings.uiFontFamily", placeholder: "settings.uiFontPlaceholder", reset: "settings.resetUiFont", weightLabel: "settings.uiFontWeight" },
  { kind: "mono", label: "settings.monoFontFamily", placeholder: "settings.monoFontPlaceholder", reset: "settings.resetMonoFont", weightLabel: "settings.monoFontWeight" },
] as const;

/**
 * Curated families, because browsers cannot enumerate installed fonts
 * (`queryLocalFonts` is Chromium-only and asks for a permission). Uninstalled
 * names fall back to the field's default stack, so a foreign entry is harmless.
 * Generic names resolve against GENERIC_FAMILIES in lib/font-preferences.ts.
 */
const FONT_FAMILY_OPTIONS: Record<FontKind, readonly string[]> = {
  ui: [
    "Arial", "Helvetica Neue", "Verdana", "Trebuchet MS", "Avenir Next", "Futura", "Gill Sans",
    "Segoe UI", "Roboto", "Inter", "Noto Sans", "Georgia", "Times New Roman", "Palatino",
    "American Typewriter", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC",
  ],
  mono: [
    "ui-monospace", "Menlo", "Monaco", "Consolas", "Courier New", "JetBrains Mono", "Fira Code",
    "Cascadia Code", "Source Code Pro", "IBM Plex Mono", "Roboto Mono", "Hack", "Inconsolata",
    "Ubuntu Mono", "Noto Sans Mono", "DejaVu Sans Mono",
  ],
};

/** The select's sentinel for "show the free-text field instead". */
const CUSTOM_FAMILY = "__custom__";

/**
 * Rows for the Fonts & layout section, shaped like the size and width rows below:
 * label, family dropdown, weight name (Light, Regular, …) and reset in the header line, the weight slider under it.
 * The dropdown is drawn in the font it names, so it doubles as the preview; Custom swaps it for a text field.
 */
export function FontSettings() {
  const { t } = useI18n();
  const fonts = useFontPreferences();
  // Custom keeps the field open after picking "Custom…"; a stored value outside
  // the curated lists (typed earlier, set by another tab) opens it by itself.
  const [custom, setCustom] = useState<Record<FontKind, boolean>>(() => ({
    ui: fonts.ui !== "" && !FONT_FAMILY_OPTIONS.ui.includes(fonts.ui),
    mono: fonts.mono !== "" && !FONT_FAMILY_OPTIONS.mono.includes(fonts.mono),
  }));

  return <div className="settings-font-rows">{FONT_FIELDS.map(({ kind, label, placeholder, reset, weightLabel }) => {
    const family = fonts[kind];
    const weight = fonts[`${kind}Weight`];
    const weightIndex = FONT_WEIGHT_OPTIONS.findIndex((option) => option.value === weight);
    const showField = custom[kind] || (family !== "" && !FONT_FAMILY_OPTIONS[kind].includes(family));
    return (
      <div key={kind} className="settings-chat-option settings-chat-range-option settings-font-row">
        <div className="settings-chat-range-header settings-font-header">
          <label htmlFor={`settings-font-${kind}`}>{t(label)}</label>
          {showField ? (
            <input
              id={`settings-font-${kind}`}
              className={`settings-font-input${kind === "mono" ? " is-mono" : ""}`}
              type="text"
              value={family}
              placeholder={t(placeholder)}
              maxLength={FONT_FAMILY_MAX_LENGTH}
              aria-describedby="settings-typography-description"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(event) => fonts.setFontPreference(kind, event.target.value)}
            />
          ) : (
            <select
              id={`settings-font-${kind}`}
              className={`settings-font-select${kind === "mono" ? " is-mono" : ""}`}
              value={family}
              aria-describedby="settings-typography-description"
              onChange={(event) => {
                const value = event.target.value;
                if (value === CUSTOM_FAMILY) {
                  setCustom((current) => ({ ...current, [kind]: true }));
                } else {
                  setCustom((current) => ({ ...current, [kind]: false }));
                  fonts.setFontPreference(kind, value);
                }
              }}
            >
              <option value="">{t("settings.fontDefault")}</option>
              {FONT_FAMILY_OPTIONS[kind].map((name) => <option key={name} value={name}>{name}</option>)}
              <option value={CUSTOM_FAMILY}>{t("settings.fontCustom")}</option>
            </select>
          )}
          <output htmlFor={`settings-font-${kind}-weight`} title={`${t(weightLabel)}: ${weight}`}>{t(FONT_WEIGHT_OPTIONS[weightIndex].label)}</output>
          <ConfigButton
            variant="ghost"
            size="small"
            className="settings-chat-reset"
            title={t(reset)}
            aria-label={t(reset)}
            disabled={!fonts[kind] && weight === FONT_WEIGHT_DEFAULT}
            onClick={() => {
              setCustom((current) => ({ ...current, [kind]: false }));
              fonts.resetFontPreference(kind);
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5" />
            </svg>
          </ConfigButton>
        </div>
        <input
          id={`settings-font-${kind}-weight`}
          type="range"
          min={FONT_WEIGHT_OPTIONS[0].value}
          max={FONT_WEIGHT_OPTIONS[FONT_WEIGHT_OPTIONS.length - 1].value}
          step={100}
          value={weight}
          aria-label={t(weightLabel)}
          aria-valuetext={`${weight} ${t(FONT_WEIGHT_OPTIONS[weightIndex].label)}`}
          onChange={(event) => fonts.setFontWeight(kind, Number(event.target.value))}
        />
      </div>
    );
  })}</div>;
}
