'use strict';
const SystemReport = (() => {
  const $=id=>document.getElementById(id);
  function build(state,history,administration){
    const {plan,now}=state;
    const today=BellSchedule.dailyEvents(plan,now,true);
    const lines=['CARILLON BELLS — DAILY REPORT',plan.name,now.toLocaleString()];
    lines.push('',"── Today's schedule ──");
    if(!today.length)lines.push('No scheduled songs today.');
    for(const event of today){
      if(event.kind==='silence'){
        const continuation=[event.continuesBefore?'continues from yesterday':'',event.continuesAfter?'continues tomorrow':''].filter(Boolean).join('; ');
        lines.push(event.time+' – '+event.endTime+' · Silence: '+event.label+(continuation?' ('+continuation+')':''));
        continue;
      }
      const song=event.song,title=song.path==='@starter'?'Starter chime':BellSchedule.title(song.path);
      lines.push(event.time+' | '+title+' | '+song.playlist+' | ×'+(song.repeats||1));
    }
    lines.push('','── Administration — last 10 entries ──');
    if(!Array.isArray(administration))lines.push('Administration activity could not be read.');
    else if(!administration.length)lines.push('No administration entries recorded yet.');
    else for(const entry of administration.slice(0,10))lines.push(entry.text);
    lines.push('','── Activity log — last 20 entries ──');
    const activity=Array.isArray(history)?history.map(entry=>ChurchStore.activityText(entry.text,entry.at)).filter(Boolean).slice(0,20):null;
    if(!activity)lines.push('The playback activity log could not be read.');
    else if(!activity.length)lines.push('No playback activity entries recorded yet.');
    else lines.push(...activity);
    return lines.join('\n');
  }
  async function text(api,state=api.reportState()){
    const [history,administration]=await Promise.all([api.reportHistory().catch(()=>null),
      api.reportAdministration?api.reportAdministration().catch(()=>null):Promise.resolve([])]);
    return build(state,history,administration);
  }
  function init(api){
    let generation=0,currentFile=null;
    function ready(file){
      currentFile=file;$('saveReport').disabled=$('htmlReport').disabled=!file;
    }
    async function refresh(){
      const serial=++generation;ready(null);$('reportText').textContent='Preparing daily report…';
      try{
        const state=api.reportState(),content=await text(api,state);
        if(serial!==generation)return;
        const filename=(state.plan.name.replace(/[^\w.-]+/g,'-').slice(0,64)||'Church')+'-Carillon-daily-report-'+BellSchedule.dateKey(state.now)+'.txt';
        ready(new File([content],filename,{type:'text/plain'}));$('reportText').textContent=content;
      }catch(error){if(serial===generation)$('reportText').textContent='Could not prepare daily report. '+error.message;}
    }
    $('refreshReport').onclick=refresh;
    function download(blob,filename){
      const url=URL.createObjectURL(blob),a=document.createElement('a');
      a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
    }
    $('saveReport').onclick=()=>{if(currentFile)download(currentFile,currentFile.name);};
    $('htmlReport').onclick=()=>{
      if(!currentFile)return;
      const pre=document.createElement('pre');pre.textContent=$('reportText').textContent;
      const html='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Westminster Chimes and Carillon Bells — Daily report</title><style>pre{white-space:pre-wrap;overflow-wrap:anywhere;font:20px/1.55 system-ui,sans-serif;max-width:75em;margin:2em auto;padding:1em}</style>'+pre.outerHTML+'</html>';
      download(new Blob([html],{type:'text/html'}),currentFile.name.replace(/\.txt$/,'.html'));
    };
    return refresh;
  }
  return {init,text};
})();
