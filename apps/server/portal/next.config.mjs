export default {
  turbopack: { root: process.cwd() },
  poweredByHeader: false,
  transpilePackages: ["next-auth"],
  serverExternalPackages: ["postgres", "bcryptjs", "@node-rs/argon2", "@simplewebauthn/server"],
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'" },
      { key: "Cache-Control", value: "private, no-store" }
    ] }]
  }
}
