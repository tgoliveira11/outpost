import { getLoginTwoFactorInitialUsernameEmail } from "@tgoliveira/secure-auth/next";
import { LoginTwoFactorPage } from "@tgoliveira/secure-auth/react";
import { redirect } from "next/navigation";
import { invited, secureAuth } from "@/lib/secure";

export default async function Factor() {
  const email = await getLoginTwoFactorInitialUsernameEmail(secureAuth.getServices);
  if (!invited(email)) redirect("/login?error=expired_challenge");
  return <LoginTwoFactorPage
    className="owner-login"
    mode="credentials"
    title="Verify your sign-in"
    description="Enter your authenticator code or use a backup code."
    initialUsernameEmail={email}
  />;
}
