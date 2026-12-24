const base='http://hindsight:8888', bank='kettu-test-p0';
const t=()=>performance.now();
async function req(method,path,body){const s=t();const r=await fetch(base+path,{method,headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined});const txt=await r.text();let j;try{j=JSON.parse(txt)}catch{j=txt}return {status:r.status,ms:Math.round(t()-s),json:j}}
const list=await req('GET',`/v1/default/banks/${bank}/documents?tags=kettu%3Aactive&tags_match=all_strict&limit=1`);
const id=list.json.items[0].id;
const old=await req('GET',`/v1/default/banks/${bank}/documents/${id}`);
const content=(old.json.original_text||'')+'\n更新：追加一行。';
const cfg=await req('PATCH',`/v1/default/banks/${bank}/config`,{updates:{retain_extraction_mode:'chunks'}});
const up=await req('POST',`/v1/default/banks/${bank}/memories`,{async:false,items:[{content,document_id:id,context:'bulk',metadata:{...(old.json.document_metadata||{}),kettu_title:'批量更新'},tags:['kettu','kettu:active'],update_mode:'replace'}]});
const g=await req('GET',`/v1/default/banks/${bank}/documents/${id}`);
const banks=await req('GET','/v1/default/banks?limit=100');
const cfgReset=await req('DELETE',`/v1/default/banks/${bank}/config`);
console.log(JSON.stringify({id,cfg:cfg.status,up:{status:up.status,ms:up.ms},get:{status:g.status,ms:g.ms,same:g.json.original_text===content,title:g.json.document_metadata?.kettu_title,tags:g.json.tags},counts:Object.fromEntries(banks.json.banks.map(b=>[b.bank_id,b.fact_count])),cfgReset:cfgReset.status},null,2));
