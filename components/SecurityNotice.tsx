"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { isNonLoopbackHost } from "@/lib/security-notice";

/** Shown when Omp Web is opened over a non-loopback host without OMP_WEB_PASSWORD. */
export function SecurityNotice() {
  const { t } = useI18n();
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !isNonLoopbackHost(window.location.hostname)) return;
    let cancelled = false;
    fetch("/api/web-auth", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { enabled?: boolean } | null) => {
        if (!cancelled && data && data.enabled === false) setShow(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  if (!show) return null;
  return (
    <div className="security-notice" role="alert">
      <span>{t("security.noPasswordWarning")}</span>
      <button type="button" className="security-notice-dismiss" onClick={() => setShow(false)}>
        {t("common.dismiss")}
      </button>
    </div>
  );
}
