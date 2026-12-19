import { decide } from "../lib/vault.mjs";

export default async function handler(req,res) {
  res.setHeader("Cache-Control","private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow","POST");
    return res.status(405).end();
  }
  if (req.headers["content-type"] !== "application/json") return res.status(415).end();
  if (req.url.includes("?") || Object.keys(req.query ?? {}).length) return res.status(400).end();
  if (Number(req.headers["content-length"]) > 16384) return res.status(413).end();
  try {
    const result = await decide(req.body);
    return res.status(200).json(result);
  } catch {
    return res.status(403).end();
  }
}
