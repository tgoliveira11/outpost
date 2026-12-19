import { health } from "../lib/vault.mjs";
export default async function handler(req,res) {
  res.setHeader("Cache-Control","private, no-store");
  if (req.method !== "GET") { res.setHeader("Allow","GET"); return res.status(405).end(); }
  try { return res.status(200).json(await health()); }
  catch { return res.status(503).end(); }
}
