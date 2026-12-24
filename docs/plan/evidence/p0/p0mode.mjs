const base='http://hindsight:8888', bank='kettu-test-p0';
const t=()=>performance.now();
async function req(method,path,body){const s=t();const r=await fetch(base+path,{method,headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined});const txt=await r.text();let j;try{j=JSON.parse(txt)}catch{j=txt}return {status:r.status,ms:Math.round(t()-s),json:j}}
const out={};
for(const mode of ['verbatim','chunks']){
  out[mode]={};
  out[mode].cfg=await req('PATCH',`/v1/default/banks/${bank}/config`,{updates:{retain_extraction_mode:mode}});
  const id='kettu-p0-mode-'+mode+'-'+Date.now();
  const content=`模式测试 ${mode}：项目每周五发布。\nMode ${mode} test.`;
  out[mode].retain=await req('POST',`/v1/default/banks/${bank}/memories`,{async:false,items:[{content,document_id:id,context:'mode',metadata:{kettu_title:'模式 '+mode},tags:['kettu','kettu:active'],update_mode:'replace'}]});
  const g=await req('GET',`/v1/default/banks/${bank}/documents/${id}`);
  out[mode].get={status:g.status,ms:g.ms,units:g.json?.memory_unit_count,same:g.json?.original_text===content};
  out[mode].del=await req('DELETE',`/v1/default/banks/${bank}/documents/${id}`);
}
out.reset=await req('DELETE',`/v1/default/banks/${bank}/config`);
console.log(JSON.stringify(out,null,2));
