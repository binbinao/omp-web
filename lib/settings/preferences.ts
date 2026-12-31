import type { HttpProxySettingsResponse, ToolSettingsResponse } from "../api-types";
import { DEFAULT_NOTICE_SETTINGS } from "../transcript-notices";
import {
  SettingsRefusal,
  type NoticesPayload,
  type PreferenceSettings,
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

export function createOmpQueueModesSettings(): PreferenceSettings<QueueModesPayload> {
  return inertSettings(
    EMPTY_QUEUE_MODES,
    new SettingsRefusal("Queue modes are pi's steering and follow-up modes; the omp runtime has none", 409, "omp-runtime"),
  );
}

export function createOmpNoticesSettings(): PreferenceSettings<NoticesPayload> {
  return inertSettings(
    { notices: { ...DEFAULT_NOTICE_SETTINGS } },
    new SettingsRefusal("Notices are pi's own; the omp runtime shows its own", 409, "omp-runtime"),
  );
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

export function createOmpHttpProxySettings(): PreferenceSettings<HttpProxySettingsResponse> {
  return inertSettings(
    { enabled: false, displayAddress: null, sources: { http: "direct", https: "direct" } },
    new SettingsRefusal("The HTTP proxy is pi's own setting; omp takes its proxy from its environment", 409, "omp-runtime"),
  );
}
