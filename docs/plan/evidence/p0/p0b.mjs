const base='http://hindsight:8888', bank='kettu-test-p0';
const t=()=>performance.now();
async function req(method,path,body){const s=t();const r=await fetch(base+path,{method,headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined});const txt=await r.text();let j;try{j=JSON.parse(txt)}catch{j=txt}return {status:r.status,ms:Math.round(t()-s),json:j}}
const id='kettu-p0-'+Date.now();
const content='回收站测试：这段内容应能进入回收站并恢复。\nTrash round-trip.';
const r={};
r.retain=await req('POST',`/v1/default/banks/${bank}/memories`,{async:false,items:[{content,document_id:id,context:'trash test',metadata:{kettu_title:'回收站测试',kettu_description:'trash'},tags:['kettu','kettu:active'],update_mode:'replace'}]});
r.get=await req('GET',`/v1/default/banks/${bank}/documents/${id}`);
r.listRuns=[];for(let i=0;i<3;i++){r.listRuns.push(await req('GET',`/v1/default/banks/${bank}/documents?tags=kettu%3Aactive&tags_match=all_strict&time_field=updated_at&limit=8`))}
const units=await req('GET',`/v1/default/banks/${bank}/memories/list?document_id=${id}&limit=100`);
r.units={status:units.status,ms:units.ms,count:(units.json.items||[]).length,state:(units.json.items||[]).map(x=>x.state),ids:(units.json.items||[]).map(x=>x.id)};
r.invalidate=await req('POST',`/v1/default/banks/${bank}/memories/invalidate`,{memory_ids:r.units.ids,reason:'kettu-trash'});
r.tagTrash=await req('PATCH',`/v1/default/banks/${bank}/documents/${id}`,{remove_tags:['kettu:active'],add_tags:['kettu:trash']});
const active=await req('GET',`/v1/default/banks/${bank}/documents?tags=kettu%3Aactive&tags_match=all_strict&limit=100`);
const trash=await req('GET',`/v1/default/banks/${bank}/documents?tags=kettu%3Atrash&tags_match=all_strict&limit=100`);
r.afterTrash={activeHas:(active.json.items||[]).some(x=>x.id===id),trashHas:(trash.json.items||[]).some(x=>x.id===id),activeMs:active.ms,trashMs:trash.ms};
r.recall=await req('POST',`/v1/default/banks/${bank}/memories/recall`,{query:'回收站测试 内容',budget:'low',max_tokens:1024,tags:['kettu:active'],tags_match:'all_strict'});
r.recallCheck={status:r.recall.status,ms:r.recall.ms,count:(r.recall.json.results||[]).length,ids:(r.recall.json.results||[]).map(x=>x.id)};
const restore=[];
for(const uid of r.units.ids){restore.push(await req('PATCH',`/v1/default/banks/${bank}/memories/${uid}`,{state:'valid'}))}
r.restoreUnits={statuses:restore.map(x=>x.status),ms:restore.reduce((a,x)=>a+x.ms,0)};
r.tagActive=await req('PATCH',`/v1/default/banks/${bank}/documents/${id}`,{remove_tags:['kettu:trash'],add_tags:['kettu:active']});
const active2=await req('GET',`/v1/default/banks/${bank}/documents?tags=kettu%3Aactive&tags_match=all_strict&limit=100`);
r.afterRestore={activeHas:(active2.json.items||[]).some(x=>x.id===id)};
r.delete=await req('DELETE',`/v1/default/banks/${bank}/documents/${id}`);
r.getAfterDelete=await req('GET',`/v1/default/banks/${bank}/documents/${id}`);
r.stats=await req('GET',`/v1/default/banks/${bank}/stats`);
console.log(JSON.stringify({id,r},null,2));
