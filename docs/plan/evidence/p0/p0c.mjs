const base='http://hindsight:8888', bank='kettu-test-p0';
const t=()=>performance.now();
async function req(method,path,body){const s=t();const r=await fetch(base+path,{method,headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined});const txt=await r.text();let j;try{j=JSON.parse(txt)}catch{j=txt}return {status:r.status,ms:Math.round(t()-s),json:j}}
const id='kettu-p0-'+Date.now(), content='回收站测试二：可恢复的内容。\nTrash round-trip two.';
const r={id};
r.retain=await req('POST',`/v1/default/banks/${bank}/memories`,{async:false,items:[{content,document_id:id,context:'trash2',metadata:{kettu_title:'回收站二'},tags:['kettu','kettu:active'],update_mode:'replace'}]});
r.get=await req('GET',`/v1/default/banks/${bank}/documents/${id}`);
r.sameText=r.get.json?.original_text===content;
const lists=[];for(let i=0;i<5;i++)lists.push(await req('GET',`/v1/default/banks/${bank}/documents?tags=kettu%3Aactive&tags_match=all_strict&time_field=updated_at&limit=8`));
r.listMs=lists.map(x=>x.ms);r.listStatus=lists[0].status;
const units=await req('GET',`/v1/default/banks/${bank}/memories/list?document_id=${id}&limit=100`);
const uids=(units.json.items||[]).map(x=>x.id);r.units={count:uids.length,states:(units.json.items||[]).map(x=>x.state)};
r.invalidate=await req('POST',`/v1/default/banks/${bank}/memories/invalidate`,{memory_ids:uids,reason:'kettu-trash'});
r.tagTrash=await req('PATCH',`/v1/default/banks/${bank}/documents/${id}`,{remove_tags:['kettu:active'],add_tags:['kettu:trash']});
const active=await req('GET',`/v1/default/banks/${bank}/documents?tags=kettu%3Aactive&tags_match=all_strict&limit=100`);
const trash=await req('GET',`/v1/default/banks/${bank}/documents?tags=kettu%3Atrash&tags_match=all_strict&limit=100`);
r.afterTrash={activeHas:(active.json.items||[]).some(x=>x.id===id),trashHas:(trash.json.items||[]).some(x=>x.id===id)};
const rec=await req('POST',`/v1/default/banks/${bank}/memories/recall`,{query:'回收站测试二 可恢复',budget:'low',max_tokens:1024,tags:['kettu:active'],tags_match:'all_strict'});
r.recall={status:rec.status,ms:rec.ms,count:(rec.json.results||[]).length,trashedDocReturned:(rec.json.results||[]).some(x=>x.document_id===id)};
let restoreMs=0;for(const uid of uids){const x=await req('PATCH',`/v1/default/banks/${bank}/memories/${uid}`,{state:'valid'});restoreMs+=x.ms}
r.restoreMs=restoreMs;
r.tagActive=await req('PATCH',`/v1/default/banks/${bank}/documents/${id}`,{remove_tags:['kettu:trash'],add_tags:['kettu:active']});
const active2=await req('GET',`/v1/default/banks/${bank}/documents?tags=kettu%3Aactive&tags_match=all_strict&limit=100`);
r.afterRestore={activeHas:(active2.json.items||[]).some(x=>x.id===id)};
r.del=await req('DELETE',`/v1/default/banks/${bank}/documents/${id}`);
r.afterDel=await req('GET',`/v1/default/banks/${bank}/documents/${id}`);
r.stats=await req('GET',`/v1/default/banks/${bank}/stats`);
console.log(JSON.stringify(r,null,2));
