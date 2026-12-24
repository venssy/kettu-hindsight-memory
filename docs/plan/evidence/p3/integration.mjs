import { createRequire } from 'node:module'
const require=createRequire(import.meta.url)
const handlers={}; const store=new Map()
globalThis.kettu={on(n,f){handlers[n]=f},async call(name,...args){
 if(name==='settings.get')return args[0]==='serverUrl'?'http://hindsight:8888':'p3test'
 if(name==='settings.secret')return null
 if(name==='views.refresh')return null
 if(name==='storage.get')return store.has(args[0])?store.get(args[0]):null
 if(name==='storage.set'){store.set(args[0],args[1]);return null}
 if(name==='storage.delete'){store.delete(args[0]);return null}
 if(name==='network.fetch'){const [url,init={}]=args;const res=await fetch(url,{method:init.method,headers:init.headers,body:init.body,signal:AbortSignal.timeout(init.timeoutMs||20000)});return {status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()}}
 throw new Error(name)}}
const t=require('/root/kettu-hindsight-memory/plugin/sh.kettu/main.js').__test
const scope={layer:'global'}; const out={}
const a=await t.createEntry({scope,draft:{title:'P3 搜索甲',description:'发布约定',body:'每周五发布。'}})
const b=await t.createEntry({scope,draft:{title:'P3 搜索乙',description:'项目信息',body:'项目代号 Kettu。'}})
const s=performance.now(); out.searchRows=await t.slotSearch({id:'memory-search',query:'发布'}); out.searchMs=Math.round(performance.now()-s)
out.overview=await t.overviewCardData()
const run=await t.slotRun({id:'save-to-memory',text:'从消息存入的标题\n消息正文。'})
out.run=run
out.form=await t.saveMemoryData(run.open.params)
const act=await handlers['view.action']({action:'save-draft',values:{title:'消息草稿',description:'d',body:'消息正文。'},params:run.open.params,context:{}})
out.saveDraft=act
const list=await handlers['memory.list']({scope,offset:0,limit:20})
out.listCount=list.items.length
for(const item of list.items){await t.trashEntry({scope,id:item.id});await t.purgeEntry({scope,id:item.id})}
out.after=await handlers['memory.list']({scope,offset:0,limit:20})
console.log(JSON.stringify({searchMs:out.searchMs,searchCount:out.searchRows.length,first:out.searchRows[0]&&{title:out.searchRows[0].title,open:out.searchRows[0].open},overview:out.overview.blocks.map(b=>b.type),run:out.run,formTitle:out.form.fields[0].value,saveDraft:out.saveDraft,listCount:out.listCount,afterCount:out.after.items.length},null,2))
