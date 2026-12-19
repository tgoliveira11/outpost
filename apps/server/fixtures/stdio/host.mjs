import {randomUUID} from 'node:crypto'
export default function host(){
  const row={id:randomUUID(),state:'queued',channel:'email'}
  return {
    requestAction:async ({action,reference})=>action==='notify' && reference==='case-8' ? row : null,
    getActionStatus:async ({id})=>id===row.id ? row : null
  }
}
