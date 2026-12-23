import { PasskeySettings } from "@tgoliveira/secure-auth/react";
import { redirect } from "next/navigation";
import { requireOwner, secureAuth } from "@/lib/secure";
import { Logout } from "../security";

export default async function SignInPasskeys() {
  const owner = await requireOwner(true);
  if (!owner?.mfaEnabled) redirect("/login");

  return <>
    <h1>Sign-in passkeys</h1>
    <p>Use a passkey instead of your password. You will still need your second factor.</p>
    <p>Service Vault authorization uses a separate credential. Manage it on the Server access page.</p>
    <PasskeySettings userId={owner.id} appSlug={secureAuth.config.app.slug}
      allowSignInCapabilityPromotion={false} />
    <nav><a href="/admin">Server access</a> · <Logout /></nav>
  </>;
}
