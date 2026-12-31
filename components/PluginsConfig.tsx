"use client";

import type { ProjectTrustStatus } from "@/lib/api-types";
import { OmpPluginsPanel } from "./OmpPluginsPanel";

interface Props {
  embedded?: boolean;
  cwd: string;
  trust?: ProjectTrustStatus | null;
  sessionId?: string | null;
  onClose: () => void;
  onReloaded?: () => void;
}

export function PluginsConfig({ embedded = false, cwd, onClose }: Props) {
  return <OmpPluginsPanel embedded={embedded} cwd={cwd} onClose={onClose} />;
}
