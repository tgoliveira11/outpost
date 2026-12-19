import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/secure";
import { Enroll, Logout } from "./security";

export default async function Admin() {
  const owner = await requireOwner(false);
  if (!owner) redirect("/login");
  if (!owner.mfaEnabled) return <Enroll />;
  if (!(await requireOwner(true))) redirect("/login");
  return <>
    <h1>Server access</h1>
    <p>Your email and second factor are verified. You have read-only access to this server.</p>
    <dl>
      <dt>Central messaging</dt><dd>Disabled</dd>
      <dt>API key issuance</dt><dd>Disabled</dd>
    </dl>
    <Logout />
  </>;
}
