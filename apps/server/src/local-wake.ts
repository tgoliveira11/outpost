import { symlink, lstat, readlink, readdir, unlink } from "node:fs/promises";

import { isAbsolute, join, resolve } from "node:path";

const valid = (id: string) => /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);

// Local acceleration only. One trusted consumer process per directory.
// Concurrent publishers install complete records with exclusive symlinks. Never follow a slot.
export function localWake(directory: string, capacity: number) {
  if (!isAbsolute(directory) || resolve(directory)!==directory ||
      !Number.isSafeInteger(capacity) || capacity<1 || capacity>4096) throw Error("Invalid spool");
  let busy=false;
  async function slots() {
    const stat=await lstat(directory);
    if (!stat.isDirectory() || stat.uid!==process.getuid?.() || (stat.mode & 0o777)!==0o700)
      throw Error("Unsafe spool");
    return (await readdir(directory)).filter(name=>/^wake-[0-9]+$/.test(name));
  }
  return {
    async publish(id:string, signal:AbortSignal) {
      if(!valid(id)) throw Error("Invalid wake");
      signal.throwIfAborted();
      const taken=new Set(await slots());
      if(taken.size>=capacity) throw Error("Full spool");
      for(let i=0;i<capacity;i++){
        signal.throwIfAborted();
        if(taken.has("wake-"+i)) continue;
        try { await symlink(id,join(directory,"wake-"+i)); return; }
        catch(e){ if((e as NodeJS.ErrnoException).code!=="EEXIST") throw e; }
      }
      throw Error("Full spool");
    },
    async consume(handle:(id:string)=>Promise<unknown>) {
      if(busy) throw Error("Overlapping consumer");
      busy=true;
      try {
        const [name]=await slots();
        if(!name) return false;
        const file=join(directory,name);
        const stat=await lstat(file);
        if(!stat.isSymbolicLink()) throw Error("Invalid spool record");
        const id=await readlink(file);
        if(!valid(id)) throw Error("Invalid wake");
        await handle(id);
        await unlink(file);
        return true;
      } finally { busy=false; }
    }
  };
}
