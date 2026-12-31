"use client";

import { OmpAgentsPanel } from "./OmpAgentsPanel";

interface Props {
  embedded?: boolean;
  cwd: string;
  onClose: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function AgentsConfig({ embedded = false, cwd, onClose, onDirtyChange }: Props) {
  return <OmpAgentsPanel embedded={embedded} cwd={cwd} onClose={onClose} onDirtyChange={onDirtyChange} />;
}
