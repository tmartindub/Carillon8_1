const MAX_REQUEST_BYTES=3*1024*1024;
const MAX_TEXT_BYTES=2*1024*1024;
const emailPattern=/^[^\s@<>?,;&:#]+@[^\s@<>?,;&:#]+\.[^\s@<>?,;&:#]+$/;
const allowedKinds=new Set(['test','report','morning-test','morning','alert']);

function reply(request,env,status,body){
  const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Origin'};
  if(request.headers.get('Origin')===env.APP_ORIGIN)headers['Access-Control-Allow-Origin']=env.APP_ORIGIN;
  return new Response(body===null?null:JSON.stringify(body),{status,headers});
}
async function digest(value){
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
  return Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
}
function configuration(env){
  const allowed=String(env.ALLOWED_RECIPIENTS||'').split(/[;,]/).map(value=>value.trim().toLowerCase()).filter(Boolean);
  if(env.APP_ORIGIN!=='https://tmartindub.github.io'||String(env.GATEWAY_KEY||'').length<32||
    !String(env.SMTP_PASSWORD||'').replace(/\s/g,'')||env.SMTP_HOST!=='smtp.gmail.com'||String(env.SMTP_PORT)!=='465'||
    !emailPattern.test(env.SMTP_USER||'')||/[\r\n]/.test(env.SENDER_NAME||'')||
    !allowed.length||allowed.some(value=>!emailPattern.test(value)))return null;
  return new Set(allowed);
}
async function access(request,env){
  const origin=request.headers.get('Origin'),url=new URL(request.url);
  if(origin&&origin!==env.APP_ORIGIN)return reply(request,env,403,{status:'failed',message:'This website is not allowed to use this gateway.'});
  if(!['/send','/health'].includes(url.pathname))return reply(request,env,404,{status:'failed',message:'Unknown gateway endpoint.'});
  if(request.method==='OPTIONS'){
    const headers=(request.headers.get('Access-Control-Request-Headers')||'').toLowerCase().split(',').map(value=>value.trim()).filter(Boolean);
    const method=request.headers.get('Access-Control-Request-Method');
    if(origin!==env.APP_ORIGIN||!['GET','POST'].includes(method)||headers.some(value=>!['authorization','content-type'].includes(value)))
      return reply(request,env,403,{status:'failed',message:'Preflight request rejected.'});
    const response=reply(request,env,204,null);
    response.headers.set('Access-Control-Allow-Methods','GET, POST, OPTIONS');
    response.headers.set('Access-Control-Allow-Headers','Authorization, Content-Type');
    response.headers.set('Access-Control-Max-Age','600');
    return response;
  }
  if((url.pathname==='/health'&&request.method!=='GET')||(url.pathname==='/send'&&request.method!=='POST'))
    return reply(request,env,405,{status:'failed',message:'Method not allowed.'});
  if(!configuration(env))return reply(request,env,503,{status:'retry',message:'The sending gateway is not configured.'});
  const supplied=request.headers.get('Authorization')||'';
  if(supplied.length>1024)return reply(request,env,401,{status:'failed',message:'Invalid gateway access key.'});
  const actual=await digest(supplied),expected=await digest('Bearer '+env.GATEWAY_KEY);
  let different=0;for(let index=0;index<actual.length;index++)different|=actual.charCodeAt(index)^expected.charCodeAt(index);
  if(different)return reply(request,env,401,{status:'failed',message:'Invalid gateway access key.'});
  return null;
}
async function body(request){
  if(request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw Error('Use an application/json request.');
  if(Number(request.headers.get('Content-Length'))>MAX_REQUEST_BYTES)throw RangeError('The request is too large.');
  const reader=request.body?.getReader();if(!reader)throw Error('A message body is required.');
  const chunks=[];let length=0;
  for(;;){
    const result=await reader.read();if(result.done)break;
    length+=result.value.length;
    if(length>MAX_REQUEST_BYTES){await reader.cancel();throw RangeError('The request is too large.');}
    chunks.push(result.value);
  }
  const bytes=new Uint8Array(length);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
  catch{throw Error('The message must contain valid JSON.');}
}
function validate(value,allowed){
  if(!value||Array.isArray(value)||typeof value!=='object')throw Error('A message object is required.');
  const fields=new Set(['id','kind','createdAt','to','subject','text']);
  if(Object.keys(value).some(key=>!fields.has(key)))throw Error('Only message text and the documented message fields are accepted.');
  if(typeof value.id!=='string'||!/^[-a-zA-Z0-9:]{1,160}$/.test(value.id))throw Error('A valid message ID is required.');
  if(!allowedKinds.has(value.kind))throw Error('Unknown message type.');
  const now=Date.now();
  if(!Number.isSafeInteger(value.createdAt)||value.createdAt<now-7*86400000||value.createdAt>now+300000)throw Error('The message timestamp is outside the allowed delivery window.');
  if(!Array.isArray(value.to)||!value.to.length||value.to.length>20||value.to.some(address=>typeof address!=='string'||address.length>254||!emailPattern.test(address)))throw Error('Provide between one and twenty valid recipient addresses.');
  const to=[...new Set(value.to.map(address=>address.toLowerCase()))].sort();
  if(to.some(address=>!allowed.has(address)))throw Error('A recipient is not approved in the gateway configuration.');
  if(typeof value.subject!=='string'||!value.subject.trim()||value.subject.length>250||/[\r\n\u0000]/.test(value.subject))throw Error('Provide a subject without line breaks.');
  if(typeof value.text!=='string'||!value.text.trim()||new TextEncoder().encode(value.text).length>MAX_TEXT_BYTES)throw Error('Provide a nonempty email text body of at most 2 MiB.');
  return {id:value.id,kind:value.kind,createdAt:value.createdAt,to,subject:value.subject,text:value.text};
}

// This function is injectable in tests; test runs never connect to Gmail or send mail.
export async function sendGmail(message,env,smtpModule){
  const {WorkerMailer,LogLevel}=smtpModule||await import('@workermailer/smtp');
  const escaped=message.text.replace(/[&<>"']/g,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
  const html='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'+
    '<body style="margin:0;padding:20px;background:#ffffff;color:#173650;font-family:Arial,Helvetica,sans-serif;font-size:20px;line-height:1.5">'+
    '<div style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:20px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere">'+
    escaped.replace(/\r\n|\r|\n/g,'<br>')+'</div></body></html>';
  let mailer,attempted=false,accepted=false;
  try{
    mailer=await WorkerMailer.connect({host:env.SMTP_HOST,port:465,secure:true,startTls:false,
      credentials:{username:env.SMTP_USER,password:String(env.SMTP_PASSWORD).replace(/\s/g,'')},authType:'plain',logLevel:LogLevel.NONE,
      socketTimeoutMs:15000,responseTimeoutMs:10000});
    attempted=true;
    await mailer.send({from:{email:env.SMTP_USER,name:env.SENDER_NAME||'Westminster Chimes'},to:message.to,
      subject:message.subject,text:message.text,html});
    accepted=true;
  }catch(error){
    const failure=new Error(attempted?'Gmail did not confirm whether the message was accepted.':'Could not establish the authenticated Gmail connection.');
    failure.deliveryStatus=attempted?'unknown':'retry';throw failure;
  }finally{
    // A failed QUIT must never turn a Gmail-accepted message into a retry.
    if(mailer)try{await mailer.close();}catch{}
  }
  if(!accepted)throw Error('Gmail did not accept this message.');
}

export async function handleEmail(request,env,storage,sendSMTP=sendGmail){
  const denied=await access(request,env);if(denied)return denied;
  if(new URL(request.url).pathname==='/health')return reply(request,env,200,{status:'ready'});
  let message;
  try{message=validate(await body(request),configuration(env));}
  catch(error){return reply(request,env,error instanceof RangeError?413:400,{status:'failed',message:error.message});}
  const fingerprint=await digest(JSON.stringify(message)),key='message:'+message.id,now=Date.now();
  const reserved=await storage.transaction(async transaction=>{
    const previous=await transaction.get(key);
    if(previous){
      if(previous.fingerprint!==fingerprint)return {status:409,body:{id:message.id,status:'failed',message:'This message ID was already used for different content.'}};
      if(previous.status==='sent')return {status:200,body:{id:message.id,status:'sent'}};
      if(previous.status==='unknown'||previous.status==='sending'&&now-previous.startedAt>120000){
        await transaction.put(key,{...previous,status:'unknown'});
        return {status:409,body:{id:message.id,status:'unknown',message:'Check Gmail Sent Mail before sending another copy.'}};
      }
      if(previous.status==='sending')return {status:425,body:{id:message.id,status:'retry',message:'This message is already being processed.'}};
    }
    const minuteKey='rate:minute:'+Math.floor(now/60000),dayKey='rate:day:'+new Date(now).toISOString().slice(0,10);
    const minute=await transaction.get(minuteKey)||0,day=await transaction.get(dayKey)||0;
    if(minute>=10||day>=100)return {status:429,body:{id:message.id,status:'retry',message:'The gateway sending limit has been reached. Retry later.'}};
    await transaction.put(minuteKey,minute+1);await transaction.put(dayKey,day+1);
    await transaction.put(key,{fingerprint,status:'sending',startedAt:now});
    return null;
  });
  if(reserved)return reply(request,env,reserved.status,reserved.body);
  try{
    await sendSMTP(message,env);
    await storage.put(key,{fingerprint,status:'sent',startedAt:now,acceptedAt:Date.now()});
    return reply(request,env,200,{id:message.id,status:'sent'});
  }catch(error){
    const status=error.deliveryStatus==='retry'?'retry':'unknown';
    await storage.put(key,{fingerprint,status,startedAt:now});
    return reply(request,env,status==='retry'?503:409,{id:message.id,status,
      message:status==='retry'?'Could not connect to Gmail. The message can be retried.':'Gmail acceptance is uncertain. Check Sent Mail before sending another copy.'});
  }
}

export class EmailMailbox{
  constructor(context,env){this.storage=context.storage;this.env=env;}
  fetch(request){return handleEmail(request,this.env,this.storage);}
}
export default {
  async fetch(request,env){
    const denied=await access(request,env);if(denied)return denied;
    return env.MAILBOX.get(env.MAILBOX.idFromName('carillon-ipad')).fetch(request);
  }
};
