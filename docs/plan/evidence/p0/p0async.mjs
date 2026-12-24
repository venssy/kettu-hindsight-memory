const base='http://hindsight:8888', bank='kettu-test-p0';
const t=()=>performance.now();
async function req(method,path,body){const s=t();const r=await fetch(base+path,{method,headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined});const txt=await r.text();let j;try{j=JSON.parse(txt)}catch{j=txt}return {status:r.status,ms:Math.round(t()-s),json:j}}
const id='kettu-p0-async-'+Date.now();
const content='异步写入测试：内容应在后台完成抽取。\nAsync retain test.';
const r={id};
r.post=await req('POST',`/v1/default/banks/${bank}/memories`,{async:true,items:[{content,document_id:id,context:'async',metadata:{kettu_title:'异步测试'},tags:['kettu','kettu:active'],update_mode:'replace'}]});
r.immediateGet=await req('GET',`/v1/default/banks/${bank}/documents/${id}`);
const start=t();let doc=null,polls=0;
while(t()-start<120000){polls++;doc=await req('GET',`/v1/default/banks/${bank}/documents/${id}`);if(doc.status===200&&doc.json.memory_unit_count>0)break;await new Promise(x=>setTimeout(x,1000))}
r.completed={polls,ms:Math.round(t()-start),status:doc?.status,units:doc?.json?.memory_unit_count,sameText:doc?.json?.original_text===content};
r.ops=await req('GET',`/v1/default/banks/${bank}/operations?limit=5`);
r.opIds=(r.ops.json.operations||r.ops.json.items||[]).slice(0,5).map(x=>({id:x.id||x.operation_id,status:x.status,type:x.operation_type||x.type}));
r.units=await req('GET',`/v1/default/banks/${bank}/memories/list?document_id=${id}&limit=100`);
r.unitCount=(r.units.json.items||[]).length;
console.log(JSON.stringify(r,null,2));
