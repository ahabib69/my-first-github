import {createHash} from 'node:crypto';
import {userDb,requireUser,cors,json} from '../_lib/db.js';
import {decryptSecret} from '../_lib/crypto.js';
import {catalog} from '../providers.js';
const OWNER='mdasadhabib69@gmail.com';
const slugify=s=>String(s||'my-api').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,48)||'my-api';
export default async function handler(req,res){
 if(cors(req,res))return;const user=await requireUser(req,res);if(!user)return;if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
 const prompt=String(req.body?.prompt||'').trim();if(prompt.length<20||prompt.length>6000)return json(res,400,{error:'Prompt must be 20–6000 characters.'});
 const db=userDb(req),owner=(user.email||'').toLowerCase()===OWNER;
 const {data:profile}=await db.from('cs_platform_users').select('plan_active,plan_expires_at,token_credits').eq('id',user.id).maybeSingle();
 if(!owner&&!(profile?.plan_active&&profile?.plan_expires_at&&new Date(profile.plan_expires_at)>new Date())&&!(profile?.token_credits>0))return json(res,402,{error:'PAYMENT_REQUIRED',message:'Activate Basic/Pro or earn token credits.'});
 const {data:providers}=await db.from('cs_gateway_provider_credentials').select('id,provider').eq('user_id',user.id).is('deleted_at',null).limit(5);
 if(!providers?.length)return json(res,424,{error:'MODEL_PROVIDER_REQUIRED',message:'Connect a provider in Providers. Free-tier models work when supported by that provider.'});
 const system='Return ONLY JSON with keys name,title,description,method,input_schema,output_schema,execution_mode,handler,prompt_template,model,guardrails,retries. Use JSON Schema objects. method GET or POST. execution_mode llm_workflow,code_handler,hybrid. For code_handler set handler.operation to exactly one of echo,uppercase,lowercase,slugify,word_count,reverse. Do not emit executable code. name lowercase kebab-case.';
 let spec,providerUsed;
 for(const p of providers){try{
  const {data:d,error}=await db.rpc('cs_gateway_get_provider_for_test',{p_id:p.id});const c=Array.isArray(d)?d[0]:d;if(error||!c)continue;const key=decryptSecret(c.secret_ciphertext),cfg=catalog[p.provider];if(!cfg)continue;
  let endpoint,headers,payload;
  if(p.provider==='google'){endpoint=cfg.base_url+'/models/gemini-2.0-flash:generateContent';headers={'Content-Type':'application/json','x-goog-api-key':key};payload={contents:[{parts:[{text:system+'\nPROMPT:\n'+prompt}]}],generationConfig:{responseMimeType:'application/json',temperature:0.1}}}
  else{endpoint=cfg.base_url+'/chat/completions';headers={'Content-Type':'application/json',Authorization:'Bearer '+key};payload={model:p.provider==='groq'?'llama-3.3-70b-versatile':p.provider==='openrouter'?'openrouter/auto':'gpt-4o-mini',temperature:0.1,response_format:{type:'json_object'},messages:[{role:'system',content:system},{role:'user',content:prompt}]}}
  const r=await fetch(endpoint,{method:'POST',headers,body:JSON.stringify(payload),signal:AbortSignal.timeout(30000)});if(!r.ok)continue;const j=await r.json();const raw=p.provider==='google'?j.candidates?.[0]?.content?.parts?.[0]?.text:j.choices?.[0]?.message?.content;if(!raw)continue;const x=JSON.parse(raw);
  if(x.execution_mode==='code_handler'&&!['echo','uppercase','lowercase','slugify','word_count','reverse'].includes(x.handler?.operation))continue;if(!/^[a-z0-9-]{2,48}$/.test(x.name)||!['GET','POST','PUT','PATCH'].includes(x.method)||x.input_schema?.type!=='object'||x.output_schema?.type!=='object'||!['llm_workflow','code_handler','hybrid'].includes(x.execution_mode))continue;
  spec=x;providerUsed=p.provider;break;
 }catch{}}
 if(!spec)return json(res,502,{error:'MODEL_GENERATION_FAILED',message:'No connected provider returned a valid contract. Check provider key/model quota.'});
 spec.name=slugify(spec.name);spec.path='/u/'+spec.name;spec.auth_mode='bearer';spec.runtime={kind:spec.execution_mode,provider:providerUsed,timeout_ms:20000,max_body_bytes:65536};
 const digest=createHash('sha256').update(JSON.stringify(spec)).digest('hex');
 const {data:api,error}=await db.from('cs_platform_apis').insert({owner_id:user.id,slug:spec.name,title:String(spec.title||spec.name).slice(0,100),description:String(spec.description||prompt).slice(0,2000)}).select('*').single();
 if(error)return json(res,409,{error:'API_SAVE_FAILED',message:'Could not save API; check whether this slug already exists.'});
 const {data:version,error:ve}=await db.from('cs_platform_api_versions').insert({api_id:api.id,version:'1.0.0',spec_json:spec,bundle_sha256:digest,status:'draft'}).select('*').single();
 if(ve){await db.from('cs_platform_apis').delete().eq('id',api.id);return json(res,500,{error:'VERSION_SAVE_FAILED'});}
 return json(res,201,{api,version,spec,spec_hash:digest,provider_used:providerUsed,status:'draft'});
}