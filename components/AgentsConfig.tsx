"use client";

import type { ProjectTrustStatus } from "@/lib/api-types";
import { OmpAgentsPanel } from "./OmpAgentsPanel";

interface Props {
  embedded?: boolean;
  cwd: string;
  trust?: ProjectTrustStatus | null;
  sessionId?: string | null;
  onClose: () => void;
  onReloaded?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function AgentsConfig({ embedded = false, cwd, onClose, onDirtyChange }: Props) {
  return <OmpAgentsPanel embedded={embedded} cwd={cwd} onClose={onClose} onDirtyChange={onDirtyChange} />;
}
