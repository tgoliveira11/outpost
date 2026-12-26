import {verifyCaller,confirmPending} from "./pending";
export default async function handler(req,res){
  res.setHeader("Cache-Control","private, no-store");
  if(req.method!=="POST" || req.headers.origin || req.headers["content-type"]!=="application/json" ||
    Date.now()>DEADLINE_MS || req.body?.tx!=="123456" || req.body?.generation!=="GEN_UUID")return res.status(403).end();
  try{await verifyCaller(req.headers["x-showcase-identity"])}catch{return res.status(403).end()}
  let issued=false;
  try{await confirmPending("NAMESPACE_UUID",req.body.tx,req.body.generation,async()=>{issued=true})}
  catch{return res.status(409).end()}
  return res.status(issued?204:500).end();
}
