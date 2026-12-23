"use client";

import { SessionProvider } from "next-auth/react";
import { SecureAuthUIProvider, type SecureAuthUIPublicConfig } from "@tgoliveira/secure-auth/react";

export function LoginProviders({ config, children }: {
  config: SecureAuthUIPublicConfig;
  children: React.ReactNode;
}) {
  // The owner portal supports credentials challenges only. Render the guest
  // form in the first document, even when a stale owner session needs renewal.
  return <SessionProvider session={null}>
    <SecureAuthUIProvider config={config}>{children}</SecureAuthUIProvider>
  </SessionProvider>;
}
