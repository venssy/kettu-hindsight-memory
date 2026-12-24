import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const handlers={}
globalThis.kettu={on(n,f){handlers[n]=f},async call(name,...args){
 if(name==='settings.get')return args[0]==='serverUrl'?'http://hindsight:8888':'p2test'
 if(name==='settings.secret')return null
 if(name==='views.refresh')return null
 if(name==='network.fetch'){const [url,init={}]=args;const res=await fetch(url,{method:init.method,headers:init.headers,body:init.body,signal:AbortSignal.timeout(init.timeoutMs||20000)});return {status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()}}
 throw new Error(name)}}
const t=require('/root/kettu-hindsight-memory/plugin/sh.kettu/main.js').__test
const scope={layer:'global'}
const ms=async(fn)=>{const s=performance.now();const v=await fn();return {ms:Math.round(performance.now()-s),v}}
const out={}
const c=await ms(()=>t.createEntry({scope,draft:{title:'P2 写入测试',description:'创建',body:'回收站 round-trip 内容。'},source:{agentId:'p2',sessionId:'s2'}}))
out.create={ms:c.ms,ok:c.v.ok,id:c.v.entry?.id,title:c.v.entry?.title}
const id=c.v.entry.id
out.list=await ms(()=>handlers['memory.list']({scope,offset:0,limit:10}))
out.get=await ms(()=>handlers['memory.get']({scope,id}))
const u=await ms(()=>t.updateEntry({scope,id,draft:{title:'P2 更新',description:'更新',body:'更新后的正文。'},source:{agentId:'p2',sessionId:'s2'}}))
out.update={ms:u.ms,ok:u.v.ok,title:u.v.entry?.title,body:u.v.entry?.body,sameId:u.v.entry?.id===id}
const tr=await ms(()=>t.trashEntry({scope,id}))
out.trash={ms:tr.ms,...tr.v}
out.afterTrashList=await ms(()=>handlers['memory.list']({scope,offset:0,limit:10}))
out.afterTrashGet=await handlers['memory.get']({scope,id})
out.trashView=await t.trashData({}, {})
out.trashRows=out.trashView.blocks.find(b=>b.type==='list')?.rows.map(r=>r.id)
const rs=await ms(()=>t.restoreEntry({scope,id}))
out.restore={ms:rs.ms,...rs.v}
out.afterRestoreList=await ms(()=>handlers['memory.list']({scope,offset:0,limit:10}))
out.afterRestoreGet=await handlers['memory.get']({scope,id})
await t.trashEntry({scope,id})
const pg=await ms(()=>t.purgeEntry({scope,id}))
out.purge={ms:pg.ms,...pg.v}
out.afterPurgeGet=await handlers['memory.get']({scope,id})
console.log(JSON.stringify(out,null,2))
