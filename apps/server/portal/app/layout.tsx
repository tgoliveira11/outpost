import "./portal.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Outpost · Server access", robots: { index: false, follow: false } };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>
    <div className="portal-shell">
      <header>
        <svg width="33" height="33" viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="9" fill="#175440"/>
          <path d="M6 11l10 7 10-7M7 10h18v13H7z" stroke="#c4ffd8" strokeWidth="2" strokeLinejoin="round" fill="none"/>
        </svg>
        Outpost <span>Server</span>
      </header>
      <section>{children}</section>
      <footer>Restricted access · Owner account</footer>
    </div>
  </body></html>;
}
