"use client";

import { OmpPluginsPanel } from "./OmpPluginsPanel";

interface Props {
  embedded?: boolean;
  cwd: string;
  onClose: () => void;
}

export function PluginsConfig({ embedded = false, cwd, onClose }: Props) {
  return <OmpPluginsPanel embedded={embedded} cwd={cwd} onClose={onClose} />;
}
