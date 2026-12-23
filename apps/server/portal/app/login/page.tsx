import { LoginPage } from "@tgoliveira/secure-auth/react";

export default async function Login({ searchParams }: {
  searchParams: Promise<{ step?: string | string[] }>;
}) {
  const params = await searchParams;
  return <LoginPage
    className="owner-login"
    title="Sign in"
    description="Use the email address invited to manage this server."
    registerLinkLabel="Set up access"
    redirectIfAuthenticated={false}
    twoStep
    autoSubmitSavedLogin
    initialPasswordStep={params.step === "password"}
  />;
}
