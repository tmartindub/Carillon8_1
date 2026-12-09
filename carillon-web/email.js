'use strict';
const CarillonEmail=(()=>{
  const unchanged=Symbol('unchanged');
  const addresses=value=>[...new Set(String(value||'').split(/[;,]/).map(v=>v.trim()).filter(Boolean))];
  function settings(mail){
    let url;try{url=new URL(mail.gateway_url||'');}catch(error){throw Error('Enter the HTTPS sending gateway URL before enabling email.');}
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('Enter the HTTPS sending gateway URL without a password or query string.');
    if(String(mail.gateway_key||'').length<32)throw Error('Paste the gateway access key from your private iPad setup file (at least 32 characters). Gmail is already configured in the sending gateway.');
    return {url:url.href.replace(/\/$/,'')+'/send',key:mail.gateway_key};
  }
  function recipients(value){
    const list=addresses(value);
    if(!list.length||list.length>20||list.some(v=>!/^([^\s@<>?,;&:#]+)@([^\s@<>?,;&:#]+)\.[^\s@<>?,;&:#]+$/.test(v)))throw Error('Enter complete recipient email addresses, separated by commas or semicolons.');
    return list;
  }
  function init(api){
    let working=false,lastTick=-Infinity;
    const message=text=>{document.getElementById('emailDeliveryStatus').textContent=text;};
    function update(change,write=true,expectedRevision=null){
      return new Promise((resolve,reject)=>{
        const database=api.emailDatabase();
        if(!database){reject(Error('Open a database before sending email.'));return;}
        const transaction=database.transaction('profile',write?'readwrite':'readonly'),store=transaction.objectStore('profile');
        let conflict;
        if(expectedRevision!==null){
          const current=store.get('current');
          current.onsuccess=()=>{
            if((current.result?.revision||0)!==expectedRevision){
              conflict=Error('The schedule changed in another window. Reopen this page before sending email.');
              transaction.abort();
            }
          };
        }
        const request=store.get('emailDelivery');let result;
        request.onsuccess=()=>{
          try{
            const state=request.result||{installation:crypto.randomUUID(),jobs:[],notice:'No email has been sent from this database.'};
            result=change(state);
            if(write&&result!==unchanged)store.put(state,'emailDelivery');
            if(result===unchanged)result=undefined;
          }catch(error){transaction.abort();reject(error);}
        };
        transaction.oncomplete=()=>resolve(result);
        transaction.onabort=()=>reject(conflict||transaction.error||Error('Unable to save pending email on this iPad.'));
      });
    }
    async function show(){
      const state=await update(state=>({notice:state.notice,pending:state.jobs.filter(job=>job.status==='queued').length,
        uncertain:state.jobs.filter(job=>job.status==='unknown').length,failed:state.jobs.filter(job=>job.status==='failed').length}),false);
      message(state.notice+(state.pending?' '+state.pending+' pending.':'')+(state.failed?' '+state.failed+' failed.':'')+
        (state.uncertain?' '+state.uncertain+' uncertain; check Gmail Sent Mail before resending.':''));
    }
    async function enqueue(kind,to,subject,text,morningDate,expectedRevision=api.emailRevision()){
      if(expectedRevision!==api.emailRevision())throw Error('Email settings changed while the report was being prepared. Send a fresh report.');
      const mail=api.plan().mail||{};
      if(!Number(mail.email_enabled))throw Error('Enable email before sending.');
      const transport=settings(mail),destinations=recipients(to);
      if(new TextEncoder().encode(text).length>2*1024*1024)throw Error('The report exceeds the 2 MiB email-body limit. Nothing was sent.');
      const now=Date.now();
      await update(state=>{
        const id=morningDate?state.installation+':morning:'+morningDate:crypto.randomUUID();
        if(state.jobs.some(job=>job.id===id)||morningDate&&state.lastMorning===morningDate)return unchanged;
        state.jobs=state.jobs.filter(job=>job.status==='queued'||now-job.createdAt<7*86400000);
        if(state.jobs.filter(job=>job.status==='queued').length>=30)throw Error('The email queue is full. Check delivery before adding more reports.');
        state.jobs.push({id,kind,to:destinations,subject,text,endpoint:transport.url,createdAt:now,status:'queued',attempts:0,nextAttempt:0});
        if(morningDate)state.lastMorning=morningDate;
        state.notice='Email saved for automatic delivery.';
      },true,expectedRevision);
      await show();await flush();
    }
    async function flush(){
      if(working||document.hidden||!navigator.onLine||!api.plan())return;
      const revision=api.emailRevision(),mail=api.plan().mail||{};
      if(!Number(mail.email_enabled))return;
      let transport;try{transport=settings(mail);}catch(error){message(error.message);return;}
      working=true;
      try{
        const now=Date.now();
        const job=await update(state=>{
          let changed=false;
          for(const item of state.jobs){
            if(item.status==='queued'&&now-item.createdAt>7*86400000){item.status='failed';state.notice='An unsent email expired after seven days. Generate a fresh report.';changed=true;}
          }
          const item=state.jobs.find(item=>item.status==='queued'&&item.endpoint===transport.url&&item.nextAttempt<=now&&(!item.leaseUntil||item.leaseUntil<=now));
          if(!item){
            if(state.jobs.some(item=>item.status==='queued'&&item.endpoint!==transport.url)){
              const notice='Pending email for a previous gateway is held. New email uses the current gateway.';
              if(state.notice!==notice){state.notice=notice;changed=true;}
            }
            return changed?null:unchanged;
          }
          item.leaseUntil=now+90000;item.attempts++;return {...item};
        },true,revision);
        if(!job){await show();return;}
        let outcome='queued',notice='Gateway unavailable; email remains saved for retry.';
        const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),45000);
        try{
          const response=await fetch(transport.url,{method:'POST',mode:'cors',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
            headers:{'Content-Type':'application/json',Authorization:'Bearer '+transport.key},signal:controller.signal,
            body:JSON.stringify({id:job.id,kind:job.kind,createdAt:job.createdAt,to:job.to,subject:job.subject,text:job.text})});
          const result=await response.json();
          if(response.ok&&result.id===job.id&&result.status==='sent'){
            outcome='sent';notice='Gmail accepted the email at '+new Date().toLocaleString()+'.';
          }else if(result.id===job.id&&result.status==='unknown'){
            outcome='unknown';notice='Gmail acceptance is uncertain. Check Sent Mail before sending another copy; automatic retry is stopped for this message.';
          }else if(response.status>=400&&response.status<500&&![408,425,429].includes(response.status)){
            outcome='failed';notice=result.message||'Gateway rejected this email. Check email settings.';
          }else if(result.status==='retry'&&result.message){
            notice=result.message+' Email remains saved for retry.';
          }
        }catch(error){/* Keep the same message ID when a reply is lost; the gateway checks for duplicates. */}
        finally{clearTimeout(timeout);}
        await update(state=>{
          const item=state.jobs.find(item=>item.id===job.id);
          if(item){item.status=outcome;item.leaseUntil=0;item.nextAttempt=Date.now()+Math.min(3600000,30000*2**Math.min(item.attempts-1,7));if(outcome==='sent'||outcome==='unknown')delete item.text;}
          state.notice=notice;
        });
        await show();
      }finally{working=false;}
    }
    async function report(morning=false){
      const revision=api.emailRevision(),mail=api.plan().mail||{};
      await enqueue(morning?'morning-test':'report',mail.morning_report_recipients||mail.test_recipient,
        api.plan().name+(morning?' — Morning Health Report':' — Carillon Bells full system report'),await SystemReport.text(api),undefined,revision);
    }
    async function test(){
      await enqueue('test',api.plan().mail?.test_recipient,api.plan().name+' — Test Message','The Carillon iPad email sending connection is working.');
    }
    async function alert(text){
      const mail=api.plan()?.mail||{};
      if(!Number(mail.email_enabled)||!mail.email_recipients)return;
      try{
        settings(mail);
        await enqueue('alert',mail.email_recipients,api.plan().name+' — iPad alert',new Date().toLocaleString()+'\n\n'+text);
      }catch(error){message('Alert email could not be queued: '+error.message);}
    }
    async function tick(now=new Date()){
      const elapsed=performance.now();
      if(!api.emailEnabled()||document.hidden||!api.plan()||elapsed-lastTick<15000)return;
      lastTick=elapsed;
      try{
        const revision=api.emailRevision(),mail=api.plan().mail||{},time=mail.morning_time??'05:00';
        if(Number(mail.email_enabled)&&/^\d{2}:\d{2}$/.test(time||'')&&mail.morning_report_recipients){
          settings(mail);
          const current=String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');
          const date=BellSchedule.dateKey(now);
          const alreadyQueued=await update(state=>state.lastMorning===date,false);
          if(current>=time&&!alreadyQueued)await enqueue('morning',mail.morning_report_recipients,
            api.plan().name+' — Morning Health Report',await SystemReport.text(api),date,revision);
        }
        await flush();
      }catch(error){message('Email delivery needs attention: '+error.message);}
    }
    async function retry(){
      await update(state=>{for(const job of state.jobs)if(['failed','queued'].includes(job.status)&&(!job.leaseUntil||job.leaseUntil<=Date.now())){job.status='queued';job.nextAttempt=0;job.leaseUntil=0;}state.notice='Retry requested. Uncertain messages will not be resent automatically.';});
      await flush();await show();
    }
    return {test,report,alert,tick,show,retry};
  }
  return {init,settings,recipients};
})();
