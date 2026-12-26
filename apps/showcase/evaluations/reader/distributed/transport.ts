// Test-only injection, scoped to one synthetic object and one invocation.
import { AsyncLocalStorage } from "node:async_hooks";
export const attempts = new AsyncLocalStorage<{ url:string, fail:number, count:number }>();
export function fetch(input:any, options:any) {
  const test=attempts.getStore();
  if(test && input===test.url && options.method==="GET"){
    if (++test.count<=test.fail) return Promise.resolve(new Response(null,{status:503}));
  }
  return globalThis.fetch(input,options);
}
