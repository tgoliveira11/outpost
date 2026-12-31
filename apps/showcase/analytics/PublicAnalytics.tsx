"use client";

import { useSession } from "next-auth/react";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

const site = "https://outpost.tgoliveira11.tech";
const measurement = "G-ZJVB0EWTB4";
const preference = "outpost.public-analytics.v1";
const titles = new Map([
  ["/", "Outpost"],
  ["/community", "Community"],
  ["/blog", "Journal"],
  ["/tags", "Tags"],
  ["/categories", "Categories"],
]);

// The Google tag only runs inside an opaque, disposable frame. Never inject
// the document URL, referrer, user data, article metadata or form values.
function frame(path: string) {
  const title = titles.get(path);
  if (!title || !/^G-[A-Z0-9]+$/.test(measurement)) return "";
  const nonce = crypto.randomUUID();
  const context = JSON.stringify({
    page_location: site + path,
    page_title: title,
    page_referrer: "",
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    client_id: crypto.randomUUID(),
  });
  return `<!doctype html><meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}' https://www.googletagmanager.com; connect-src https://www.google-analytics.com https://region1.google-analytics.com; img-src https://www.google-analytics.com; base-uri 'none'; form-action 'none'">
<script nonce="${nonce}">
window.dataLayer=[];
function gtag(){dataLayer.push(arguments)}
gtag('consent','default',{analytics_storage:'granted',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
gtag('js',new Date());
gtag('config','${measurement}',${context});
gtag('event','page_view',${context});
</script><script async src="https://www.googletagmanager.com/gtag/js?id=${measurement}"></script>`;
}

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
  const [view, setView] = useState<{ path: string; html: string } | null>(null);
  useEffect(() => {
    function refresh() {
      setChoice(null);
      setView(null);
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
  useEffect(() => {
    if (
      choice?.enabled &&
      choice.path === path &&
      location.href === site + path
    )
      setView({ path, html: frame(path) });
  }, [choice, path]);
  if (hasQuery || status !== "unauthenticated" || choice?.path !== path) return null;
  function choose(enabled: boolean) {
    if (enabled && choice?.enabled) return;
    setView(null);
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
      {choice.enabled && view?.path === path && view.html && (
        <iframe
          hidden
          title="Anonymous page measurement"
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={view.html}
        />
      )}
    </aside>
  );
}
