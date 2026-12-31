import {createServer} from "node:http";
import {readFileSync} from "node:fs";
import {checkViewer} from "./e2e/article-image-viewer.mjs";
import assert from "node:assert/strict";
let withdrawn=false;
const app=createServer((req,res)=>{
 if(req.url==="/fixture.svg"){res.setHeader("Cache-Control","private, no-cache");
 if(withdrawn){res.writeHead(404);return res.end()}
 res.setHeader("ETag",'"fixture"');
 if(req.headers["if-none-match"]==='"fixture"'){res.writeHead(304);return res.end()}
 res.setHeader("Content-Type","image/svg+xml");return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"><rect width="800" height="400" fill="blue"/></svg>')}
 if(["/viewer.js","/viewer.css"].includes(req.url)){res.setHeader("Content-Type",req.url.endsWith(".js")?"application/javascript":"text/css");return res.end(readFileSync("."+req.url))}
 res.setHeader("Content-Type","text/html");res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/viewer.css"><main></main><script src="/viewer.js"></script>')
}).listen(0,"127.0.0.1");
await new Promise(r=>app.once("listening",r));
try{
 const origin="http://127.0.0.1:"+app.address().port;
 await checkViewer(origin);
 const conditional=()=>fetch(origin+"/fixture.svg",{headers:{"If-None-Match":'"fixture"'}});
 assert.equal((await conditional()).status,304);
 withdrawn=true;
 assert.equal((await conditional()).status,404);
}finally{app.close()}
