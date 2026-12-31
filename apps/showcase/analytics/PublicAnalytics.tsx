"use client";

import { useSession } from "next-auth/react";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

const site = "https://outpost.tgoliveira11.tech";

const preference = "outpost.public-analytics.v1";
const titles = new Map([
  ["/", "Outpost"],
  ["/community", "Community"],
  ["/blog", "Journal"],
  ["/tags", "Tags"],
  ["/categories", "Categories"],
]);

export function PublicAnalytics() {
  return <Suspense fallback={null}><EligiblePage /></Suspense>;
}

function EligiblePage() {
  const path = usePathname();
  const hasQuery = useSearchParams().size > 0;
  const { status } = useSession();
  const [choice, setChoice] = useState<{
    path: string;
    enabled: boolean;
  } | null>(null);

  useEffect(() => {
    function refresh() {
      setChoice(null);

      if (
        status !== "unauthenticated" ||
        hasQuery || !titles.has(path) ||
        location.href !== site + path ||
        navigator.doNotTrack === "1" ||
        (navigator as Navigator & { globalPrivacyControl?: boolean })
          .globalPrivacyControl ||
        document.visibilityState !== "visible"
      )
        return;
      try {
        setChoice({
          path,
          enabled: localStorage.getItem(preference) === "allow",
        });
      } catch {
        /* No storage, no measurement. */
      }
    }
    refresh();
    const sync = (e: StorageEvent) => {
      if (!e.key || e.key === preference) refresh();
    };
    window.addEventListener("storage", sync);
    window.addEventListener("hashchange", refresh);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("hashchange", refresh);
    };
  }, [path, status, hasQuery]);
  if (hasQuery || status !== "unauthenticated" || choice?.path !== path) return null;
  function choose(enabled: boolean) {
    if (enabled && choice?.enabled) return;

    try {
      localStorage.setItem(preference, enabled ? "allow" : "deny");
      setChoice({ path, enabled });
    } catch {
      setChoice(null);
    }
  }
  return (
    <aside
      aria-label="Privacy preferences"
      style={{ padding: "1rem", textAlign: "center", fontSize: "0.875rem" }}
    >
      <details>
        <summary style={{ cursor: "pointer" }}>
          Analytics preferences · {choice.enabled ? "On" : "Off"}
        </summary>
        <p>
          With your permission, Google Analytics measures visits to five public
          pages. Google receives the page name, network address and browser
          information. We exclude searches, form values and account pages. Your
          choice is saved in this browser. You can change it here at any time.{" "}
          <a href="https://policies.google.com/privacy" rel="noreferrer">
            Google privacy policy
          </a>
        </p>
        <button
          type="button"
          style={{ padding: "0.6rem", textDecoration: "underline" }}
          onClick={() => choose(true)}
        >
          Allow analytics
        </button>
        <button
          type="button"
          style={{ padding: "0.6rem", textDecoration: "underline" }}
          onClick={() => choose(false)}
        >
          Decline analytics
        </button>
      </details>
      {choice.enabled && (
        <iframe
          hidden
          title="Anonymous page measurement"
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          key={path}
          src="/public-measurement.html"
          onLoad={event => {
            if (location.href === site + path && titles.has(path))
              event.currentTarget.contentWindow?.postMessage(path, "*");
          }}
        />
      )}
    </aside>
  );
}
