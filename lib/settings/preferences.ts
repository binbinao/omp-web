import { existsSync } from "node:fs";
import type { HttpProxySettingsResponse, ToolSettingsResponse } from "../api-types";
import {
  CODEMODE_INLINE_BUDGET_MAX,
  isCodemodeInlineBudget,
  isCodemodeMode,
  isCodemodePreference,
  readCodemodePreference,
  readCodemodeSettings,
  writeCodemodeInlineBudget,
  writeCodemodeMode,
  writeCodemodePreference,
} from "../codemode-settings";
import { getGlobalSettingsPath, readGlobalSettings, updateGlobalSettings } from "../global-settings-file";
import { parseHttpProxy, resolveHttpProxies, setHttpProxy } from "../http-dispatcher";
import { isRecord } from "../is-record";
import {
  readBuiltinTools,
  readPowerShellToolEnabled,
  writeBuiltinTools,
  writePowerShellToolEnabled,
} from "../powershell-settings";
import { applyQueueModesToLiveSessions } from "../rpc-manager";
import { SETTINGS_BUILTIN_TOOLS } from "../tool-presets";
import { DEFAULT_NOTICE_SETTINGS, isNoticeSettingKey } from "../transcript-notices";
import { migrateNoticeSettings, noticeSettingsOf } from "../transcript-notices-server";
import {
  SettingsRefusal,
  type NoticesPayload,
  type PreferenceSettings,
  type QueueMode,
  type QueueModesPayload,
} from "./types";

const EMPTY_QUEUE_MODES: QueueModesPayload = { steeringMode: "one-at-a-time", followUpMode: "one-at-a-time" };

/** The omp side of a pi-only preference: fresh default payloads, and one refusal for every write. */
export function inertSettings<TPayload>(defaults: TPayload, refusal: SettingsRefusal): PreferenceSettings<TPayload> {
  return {
    capabilities: { write: false },
    unsupportedWrite: refusal,
    async read() {
      return structuredClone(defaults);
    },
    async write() {
      throw refusal;
    },
  };
}

const QUEUE_KEYS = ["steeringMode", "followUpMode"] as const;

function queueMode(value: unknown): QueueMode {
  return value === "all" ? "all" : "one-at-a-time";
}

async function readModes(): Promise<QueueModesPayload> {
  return readGlobalSettings(getGlobalSettingsPath(), (settings) => ({
    steeringMode: queueMode("steeringMode" in settings ? settings.steeringMode : settings.queueMode),
    followUpMode: queueMode(settings.followUpMode),
  }));
}

export function createPiQueueModesSettings(): PreferenceSettings<QueueModesPayload> {
  return {
    capabilities: { write: true },
    read: readModes,
    async write(input) {
      const body = isRecord(input) ? input : null;
      const update: Partial<QueueModesPayload> = {};
      for (const key of QUEUE_KEYS) {
        const value = body?.[key];
        if (value === undefined) continue;
        if (value !== "one-at-a-time" && value !== "all") {
          throw new SettingsRefusal(`${key} must be "one-at-a-time" or "all"`, 400);
        }
        update[key] = value;
      }
      if (Object.keys(update).length === 0) {
        throw new SettingsRefusal("Nothing to change: give steeringMode or followUpMode", 400);
      }
      // pi's defaults with no settings file: nothing to create.
      if (Object.values(update).includes("all") || existsSync(getGlobalSettingsPath())) {
        await updateGlobalSettings(getGlobalSettingsPath(), (settings) => {
          for (const key of QUEUE_KEYS) {
            const mode = update[key];
            if (mode === "all") settings[key] = "all";
            else if (mode) delete settings[key];
          }
          if (update.steeringMode) delete settings.queueMode;
        });
      }
      // The TUI applies its choice to the running session at once; here every open one.
      await applyQueueModesToLiveSessions();
      return readModes();
    },
  };
}

export function createOmpQueueModesSettings(): PreferenceSettings<QueueModesPayload> {
  return inertSettings(
    EMPTY_QUEUE_MODES,
    new SettingsRefusal("Queue modes are pi's steering and follow-up modes; the omp runtime has none", 409, "omp-runtime"),
  );
}

async function readNotices(): Promise<NoticesPayload> {
  return {
    notices: await readGlobalSettings(getGlobalSettingsPath(), (settings) => ({
      ...DEFAULT_NOTICE_SETTINGS,
      ...noticeSettingsOf(settings),
    })),
  };
}

export function createPiNoticesSettings(): PreferenceSettings<NoticesPayload> {
  return {
    capabilities: { write: true },
    read: readNotices,
    async write(input) {
      const { key, shown } = isRecord(input) ? input : {};
      if (!isNoticeSettingKey(key)) {
        throw new SettingsRefusal("key must be one of pi's notices settings", 400);
      }
      if (typeof shown !== "boolean") {
        throw new SettingsRefusal("shown must be a boolean", 400);
      }
      // Off with no settings file is already pi's default: nothing to create.
      if (!shown && !existsSync(getGlobalSettingsPath())) {
        return { notices: { ...DEFAULT_NOTICE_SETTINGS } };
      }
      await updateGlobalSettings(getGlobalSettingsPath(), (settings) => {
        migrateNoticeSettings(settings);
        settings.notices = { ...(isRecord(settings.notices) ? settings.notices : {}), [key]: shown };
      });
      return readNotices();
    },
  };
}

export function createOmpNoticesSettings(): PreferenceSettings<NoticesPayload> {
  return inertSettings(
    { notices: { ...DEFAULT_NOTICE_SETTINGS } },
    new SettingsRefusal("Notices are pi's own; the omp runtime shows its own", 409, "omp-runtime"),
  );
}

async function readToolSettings(): Promise<ToolSettingsResponse> {
  // One after the other: each takes the file lock, and a reader that finds it
  // held backs off for about a second.
  const powerShellEnabled = await readPowerShellToolEnabled();
  const builtinTools = await readBuiltinTools();
  const codemode = await readCodemodePreference();
  const { mode: codemodeMode, inlineBudget: codemodeInlineBudget } = await readCodemodeSettings();
  return { isWindows: process.platform === "win32", powerShellEnabled, builtinTools, codemode, codemodeMode, codemodeInlineBudget };
}

const TOOL_CHANGES = ["enabled", "builtinTools", "codemode", "codemodeMode", "codemodeInlineBudget"] as const;

export function createPiToolSettings(): PreferenceSettings<ToolSettingsResponse> {
  return {
    capabilities: { write: true },
    read: readToolSettings,
    async write(input) {
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        throw new SettingsRefusal("Expected a JSON object", 400, "invalid-request");
      }
      const changes = input as {
        enabled?: unknown;
        builtinTools?: unknown;
        codemode?: unknown;
        codemodeMode?: unknown;
        codemodeInlineBudget?: unknown;
      };
      if (TOOL_CHANGES.filter((key) => key in changes).length !== 1) {
        throw new SettingsRefusal(
          "Send one of enabled (PowerShell), builtinTools, codemode, codemodeMode or codemodeInlineBudget",
          400,
          "invalid-request",
        );
      }

      if ("builtinTools" in changes) {
        // The built-in tools new sessions start with; every other defaultTools entry is kept.
        const tools = changes.builtinTools;
        if (!Array.isArray(tools) || !tools.every((name) => SETTINGS_BUILTIN_TOOLS.includes(name))) {
          throw new SettingsRefusal(
            `builtinTools must list names from ${SETTINGS_BUILTIN_TOOLS.join(", ")}`,
            400,
            "invalid-request",
          );
        }
        await writeBuiltinTools(tools);
        return readToolSettings();
      }

      if ("codemodeMode" in changes) {
        // "on" removes the key: it is pi's default.
        if (!isCodemodeMode(changes.codemodeMode)) {
          throw new SettingsRefusal('codemodeMode must be "on" or "only"', 400, "invalid-request");
        }
        await writeCodemodeMode(changes.codemodeMode);
        return readToolSettings();
      }

      if ("codemodeInlineBudget" in changes) {
        // null removes the key, which gives sessions pi's default.
        const budget = changes.codemodeInlineBudget;
        if (budget !== null && !isCodemodeInlineBudget(budget)) {
          throw new SettingsRefusal(
            `codemodeInlineBudget must be a whole number from 0 to ${CODEMODE_INLINE_BUDGET_MAX}, or null`,
            400,
            "invalid-request",
          );
        }
        await writeCodemodeInlineBudget(budget ?? undefined);
        return readToolSettings();
      }

      if ("codemode" in changes) {
        if (!isCodemodePreference(changes.codemode)) {
          throw new SettingsRefusal('codemode must be "automatic" or "always"', 400, "invalid-request");
        }
        await writeCodemodePreference(changes.codemode);
        return readToolSettings();
      }

      if (process.platform !== "win32") {
        throw new SettingsRefusal("PowerShell tool settings are only available on Windows", 404, "invalid-request");
      }
      if (typeof changes.enabled !== "boolean") {
        throw new SettingsRefusal("enabled must be a boolean", 400, "invalid-request");
      }
      await writePowerShellToolEnabled(changes.enabled);
      return readToolSettings();
    },
  };
}

export function createOmpToolSettings(): PreferenceSettings<ToolSettingsResponse> {
  return inertSettings(
    {
      isWindows: false,
      powerShellEnabled: false,
      builtinTools: [],
      codemode: "automatic",
      codemodeMode: { value: "on" },
      codemodeInlineBudget: {},
    },
    new SettingsRefusal("Tool switches are pi's own; omp sessions pick their own tools", 409, "omp-runtime"),
  );
}

function proxyPayload(proxyUrl: string | undefined): HttpProxySettingsResponse {
  const url = proxyUrl ? new URL(proxyUrl) : undefined;
  return {
    enabled: !!url,
    // Display only: the saved URL may include proxy credentials.
    displayAddress: url ? `${url.protocol}//${url.host}` : null,
    sources: resolveHttpProxies(proxyUrl).sources,
  };
}

async function readProxy(): Promise<HttpProxySettingsResponse> {
  const proxyUrl = await readGlobalSettings(getGlobalSettingsPath(), (settings) => parseHttpProxy(settings.httpProxy));
  return proxyPayload(proxyUrl);
}

export function createPiHttpProxySettings(): PreferenceSettings<HttpProxySettingsResponse> {
  return {
    capabilities: { write: true },
    read: readProxy,
    async write(input) {
      const body = (typeof input === "object" && input !== null ? input : null) as {
        enabled?: unknown;
        httpProxy?: unknown;
      } | null;
      if (typeof body?.enabled !== "boolean") {
        throw new SettingsRefusal("enabled must be a boolean", 400);
      }
      const proxyUrl = body.enabled ? parseHttpProxy(body.httpProxy) : undefined;
      if (body.enabled && !proxyUrl) {
        const missing = body.httpProxy == null || (typeof body.httpProxy === "string" && !body.httpProxy.trim());
        throw new SettingsRefusal(
          missing ? "A proxy URL is required" : "Invalid proxy URL",
          400,
          missing ? "proxy-required" : "invalid-proxy",
        );
      }
      const settingsPath = getGlobalSettingsPath();
      if (proxyUrl || existsSync(settingsPath)) {
        await updateGlobalSettings(settingsPath, (settings) => {
          if (proxyUrl) settings.httpProxy = proxyUrl;
          else delete settings.httpProxy;
        });
      }
      // Apply the latest saved value under the read lock, including a concurrent save.
      return readGlobalSettings(settingsPath, (settings) => {
        const savedProxy = parseHttpProxy(settings.httpProxy);
        setHttpProxy(savedProxy);
        return proxyPayload(savedProxy);
      });
    },
  };
}

export function createOmpHttpProxySettings(): PreferenceSettings<HttpProxySettingsResponse> {
  return inertSettings(
    { enabled: false, displayAddress: null, sources: { http: "direct", https: "direct" } },
    new SettingsRefusal("The HTTP proxy is pi's own setting; omp takes its proxy from its environment", 409, "omp-runtime"),
  );
}
