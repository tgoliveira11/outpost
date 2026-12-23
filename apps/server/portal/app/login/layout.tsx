import { secureAuth } from "@/lib/secure";
import { LoginProviders } from "./providers";

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return <LoginProviders config={secureAuth.uiConfig}>{children}</LoginProviders>;
}
