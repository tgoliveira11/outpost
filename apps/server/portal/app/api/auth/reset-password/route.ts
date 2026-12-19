import { redeem } from "@/app/api/guard";
export const POST = (req: Request) => redeem(req, false);
