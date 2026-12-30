"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/hooks/useI18n";

const INSTALL_URL = "https://omp.sh/docs/install";

interface OmpStatus {
  runtime: "omp" | "pi";
  ok?: boolean;
  binary?: string;
  reason?: "missing" | "failed";
}

/** Above Get Started: shown only when the omp runtime is on and `omp` does not run. */
export function OmpMissingNotice() {
  const { t } = useI18n();
  const [status, setStatus] = useState<OmpStatus | null>(null);
  const [checking, setChecking] = useState(false);

  const check = async () => {
    setChecking(true);
    try {
      const res = await fetch("/api/omp/status", { cache: "no-store" });
      setStatus(res.ok ? ((await res.json()) as OmpStatus) : null);
    } catch {
      setStatus(null);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void check();
  }, []);

  if (!status || status.runtime !== "omp" || status.ok !== false) return null;
  return (
    <div className="omp-missing-notice" role="alert">
      <strong>{status.reason === "missing" ? t("omp.missingTitle") : t("omp.failedTitle")}</strong>
      <ol>
        <li>
          <a href={INSTALL_URL} target="_blank" rel="noreferrer">{INSTALL_URL}</a>
        </li>
        <li>{t("omp.setBinary")}</li>
      </ol>
      <button type="button" onClick={() => void check()} disabled={checking}>
        {t("omp.recheck")}
      </button>
    </div>
  );
}
