import "server-only";
import type { EmailProvider } from "@tgoliveira/secure-auth/email";
import { users } from "@tgoliveira/secure-auth/drizzle/schema";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { readAdminEmail } from "@/lib/env";
import { intent, enqueue, projectMode } from "./identity-intent";

export function checkMail() {
  const admin = readAdminEmail();
  const key = projectMode() ? process.env.OUTPOST_SERVER_KEY_V2 : process.env.OUTPOST_SHOWCASE_SEND_KEY;
  if (process.env.VERCEL_ENV !== "production" || process.env.EMAIL_PROVIDER !== "outpost-server" ||
      !admin || !key || !/^[!-~]{32,512}$/.test(key)) throw Error("Showcase mail unavailable");
  return {admin,key};
}

export function createEmailProvider(): EmailProvider {
  return {
    async send(mail) {
      const {admin,key} = checkMail();
      const [account] = await db.select({status:users.status, verified:users.emailVerifiedAt})
        .from(users).where(eq(users.email,admin)).limit(1);
      const message=intent(mail,admin,account);
      await enqueue(message,key);
    },
  };
}
