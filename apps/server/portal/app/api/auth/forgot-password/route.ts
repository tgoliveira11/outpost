import { requestLink } from "@/app/api/guard";
export const POST = (req: Request) => requestLink(req, false);
