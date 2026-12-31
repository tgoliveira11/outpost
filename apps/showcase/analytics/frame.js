// Executed only by the opaque sandbox. A direct visit must remain inert.
window.addEventListener("message", (event) => {
  const site = "https://outpost.tgoliveira11.tech";
  const path = event.data;
  const titles = new Map([
    ["/", "Outpost"], ["/blog", "Journal"], ["/community", "Community"],
    ["/tags", "Tags"], ["/categories", "Categories"],
  ]);
  if (parent === window || event.source !== parent || event.origin !== site ||
      location.href !== site + "/public-measurement.html" || !titles.has(path) ||
      navigator.doNotTrack === "1" || navigator.globalPrivacyControl) return;

  // Opaque frames throw on document.cookie. Supply empty, read-only storage
  // without granting same-origin access or persisting an identifier.
  Object.defineProperty(document, "cookie", {get: () => "", set: () => {}});
  const context = {
    page_location: site + path, page_title: titles.get(path), page_referrer: "",
    send_page_view: true, allow_google_signals: false,
    allow_ad_personalization_signals: false, client_id: crypto.randomUUID(),
  };
  const id = "G-ZJVB0EWTB4";
  window.dataLayer = [];
  function gtag() { window.dataLayer.push(arguments); }
  gtag("consent", "default", {analytics_storage:"denied", ad_storage:"denied",
    ad_user_data:"denied", ad_personalization:"denied"});
  gtag("set", context);
  gtag("js", new Date());
  gtag("config", id, context);
  const script = document.createElement("script");
  script.src = "https://www.googletagmanager.com/gtag/js?id=" + id;
  document.head.appendChild(script);
}, {once:true});
