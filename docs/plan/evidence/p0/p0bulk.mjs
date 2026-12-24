const base='http://hindsight:8888', bank='kettu-test-p0';
const t=()=>performance.now();
async function req(method,path,body){const s=t();const r=await fetch(base+path,{method,headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined});const txt=await r.text();let j;try{j=JSON.parse(txt)}catch{j=txt}return {status:r.status,ms:Math.round(t()-s),json:j}}
const out={};
out.cfg=await req('PATCH',`/v1/default/banks/${bank}/config`,{updates:{retain_extraction_mode:'chunks'}});
const times=[];
for(let i=0;i<30;i++){
  const id=`kettu-p0-bulk-${String(i).padStart(2,'0')}-${Date.now()}`;
  const c=`批量测试 ${i}：项目 ${i} 的约定是每周五发布，负责人 alice。\nBulk ${i}.`;
  const r=await req('POST',`/v1/default/banks/${bank}/memories`,{async:false,items:[{content:c,document_id:id,context:'bulk',metadata:{kettu_title:`批量 ${i}`},tags:['kettu','kettu:active'],update_mode:'replace'}]});
  times.push({i,status:r.status,ms:r.ms});
  if(i===0){out.units=await req('GET',`/v1/default/banks/${bank}/memories/list?document_id=${id}&limit=100`);out.docId=id}
}
out.retainMs=times.map(x=>x.ms);
out.retainStatus=[...new Set(times.map(x=>x.status))];
const l8=[];for(let i=0;i<5;i++)l8.push(await req('GET',`/v1/default/banks/${bank}/documents?tags=kettu%3Aactive&tags_match=all_strict&time_field=updated_at&limit=8`));
out.list8=l8.map(x=>x.ms);out.list8Total=l8[0].json?.total;
out.list20=await req('GET',`/v1/default/banks/${bank}/documents?tags=kettu%3Aactive&tags_match=all_strict&time_field=updated_at&limit=20`);
out.list100=await req('GET',`/v1/default/banks/${bank}/documents?tags=kettu%3Aactive&tags_match=all_strict&time_field=updated_at&limit=100`);
out.list20Ms=out.list20.ms;out.list100Ms=out.list100.ms;out.list100Count=out.list100.json?.items?.length;
const rec=await req('POST',`/v1/default/banks/${bank}/memories/recall`,{query:'每周五发布 负责人',budget:'low',max_tokens:1024,tags:['kettu:active'],tags_match:'all_strict'});
out.recall={status:rec.status,ms:rec.ms,count:(rec.json.results||[]).length,docs:[...new Set((rec.json.results||[]).map(x=>x.document_id))].slice(0,5)};
const big='大文档测试。'+('内容段落。'.repeat(1200)).slice(0,7900);
const bigId='kettu-p0-big-'+Date.now();
out.big=await req('POST',`/v1/default/banks/${bank}/memories`,{async:false,items:[{content:big,document_id:bigId,context:'big',metadata:{kettu_title:'大文档'},tags:['kettu','kettu:active'],update_mode:'replace'}]});
const bg=await req('GET',`/v1/default/banks/${bank}/documents/${bigId}`);
out.bigGet={status:bg.status,ms:bg.ms,units:bg.json?.memory_unit_count,same:bg.json?.original_text===big,chars:big.length};
out.bigDel=await req('DELETE',`/v1/default/banks/${bank}/documents/${bigId}`);
out.reset=await req('DELETE',`/v1/default/banks/${bank}/config`);
out.stats=await req('GET',`/v1/default/banks/${bank}/stats`);
out.unitSample=(out.units.json.items||[]).map(x=>({fact_type:x.fact_type,state:x.state,textSame:x.text?.includes('批量测试 0')}));
console.log(JSON.stringify(out,null,2));
