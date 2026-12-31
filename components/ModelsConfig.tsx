"use client";

import { OmpModelsNotice } from "./OmpModelsNotice";

interface Props {
  embedded?: boolean;
  cwd?: string | null;
  onClose: () => void;
}

export function ModelsConfig({ embedded = false, cwd = null, onClose }: Props) {
  return <OmpModelsNotice embedded={embedded} cwd={cwd} onClose={onClose} />;
}
