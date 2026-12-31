"use client";

import type { ModelsSettingsTarget } from "@/lib/settings-navigation";
import { OmpModelsNotice } from "./OmpModelsNotice";

interface Props {
  embedded?: boolean;
  cwd?: string | null;
  onClose: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  initialTarget?: ModelsSettingsTarget | null;
}

export function ModelsConfig({ embedded = false, cwd = null, onClose }: Props) {
  return <OmpModelsNotice embedded={embedded} cwd={cwd} onClose={onClose} />;
}
