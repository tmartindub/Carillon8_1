'use strict';
const SystemReport = (() => {
  const $=id=>document.getElementById(id);
  const weekday=flags=>['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].filter((_,i)=>flags[i]).join(', ')||'No weekdays';
  const bytes=n=>Number.isFinite(n)?(n/1048576).toFixed(1)+' MiB':'Unavailable';
  const on=value=>value?'On':'Off';
  const length=seconds=>{
    const n=Math.round(seconds);
    return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(v=>String(v).padStart(2,'0')).join(':');
  };
  function build(state,history,storage){
    const {plan,now,collections,activeFolder}=state;
    const today=BellSchedule.dailyEvents(plan,now),remaining=today.filter(e=>e.at>=now.getTime());
    const catalog=plan.songs.map(song=>({song,audio:state.recording(song)}));
    const missing=catalog.filter(row=>!row.audio.available);
    const date=BellSchedule.dateKey(now),yesterday=new Date(now);
    yesterday.setDate(now.getDate()-1);
    const lastDate=BellSchedule.dateKey(yesterday),counts=new Map();
    for(const entry of history||[]){
      const body=entry.text.slice(entry.text.indexOf(' · ')+3);
      if(!/^(Started |Played )/.test(body))continue;
      const key=BellSchedule.dateKey(new Date(entry.at));counts.set(key,(counts.get(key)||0)+1);
    }
    const logCount=day=>history?String(counts.get(day)||0):'Unavailable';
    const nameOf=s=>s.path==='@starter'?'Starter chime':BellSchedule.title(s.path);
    const event=e=>e.time+' | '+nameOf(e.song)+' | '+e.song.playlist+' | '+e.song.group+' | ×'+e.song.repeats;
    const lines=['CARILLON BELLS — FULL SYSTEM REPORT',plan.name,now.toLocaleString()+' ('+Intl.DateTimeFormat().resolvedOptions().timeZone+')'];
    function section(title){lines.push('','── '+title+' ──');}
    function row(name,value){lines.push(name+': '+value);}
    section('Operating status');
    row('Schedule',state.armed?'Enabled':'Paused');row('Player',state.player);
    row('Audio muted',on(state.muted));row('Volume',state.volume);
    row('Active silence',BellSchedule.silence(plan,now)||'None');
    row('Current session opened',new Date(state.openedAt).toLocaleString());row('Session uptime',length((now-state.openedAt)/1000));
    row('Network indicator',navigator.onLine?'Online':'Offline');row('Offline setup',state.offline);
    row('Browser',navigator.userAgent);row('Display',window.innerWidth+' × '+window.innerHeight+' CSS pixels');
    row('Schedule database revision',state.revision);row('Playback logging',on(plan.logging!==false));
    row('Recorded playback starts today',logCount(date));row('Recorded playback starts yesterday',logCount(lastDate));
    section('Audio library and storage');
    row('Playlist',catalog.length+' entries, '+missing.length+' missing recordings');
    row('Saved recordings on this device',state.storedCount+' ('+bytes(state.storedBytes)+')');
    row('Keep newly added MP3s for restart',on(state.keep));
    row('Browser storage used / estimated quota',bytes(storage?.usage)+' / '+bytes(storage?.quota));
    const measured=plan.songs.filter(s=>Number.isFinite(s.seconds));
    row('Known playlist duration',length(measured.reduce((sum,s)=>sum+s.seconds,0))+' across '+measured.length+' measured entries');
    row('Missing or ambiguous recordings',missing.length);
    for(const {song,audio} of missing)lines.push('  '+song.path+' | '+audio.label);
    section('Today’s full schedule');
    row('Scheduled events',today.length);row('Remaining by time',remaining.length);
    row('First event',today.length?event(today[0]):'None');row('Last event',today.length?event(today[today.length-1]):'None');
    row('Next by time',remaining.length?event(remaining[0]):'None');
    for(const e of today)lines.push((e.at<now?'Elapsed':'Upcoming')+' | '+event(e));
    section('Full playlist and play settings');
    if(!catalog.length)lines.push('No playlist entries.');
    for(const [i,{song,audio}] of catalog.entries()){
      lines.push((i+1)+'. '+nameOf(song)+' | '+song.path+' | '+audio.label);
      lines.push('   '+song.playlist+' / '+song.group+' | '+(song.from||'No start date')+' through '+(song.to||'no end date')+' | '+weekday(song.days)+' | ×'+song.repeats);
      lines.push('   Play times: '+(song.times.map((t,i)=>t?'#'+(i+1)+' '+t:'').filter(Boolean).join(', ')||'None')+' | Duration: '+(Number.isFinite(song.seconds)?length(song.seconds):'Unmeasured'));
    }
    section('Seasonal groups');
    const groups=new Map();
    for(const song of plan.songs)groups.set(song.group,(groups.get(song.group)||0)+1);
    for(const g of plan.groups||[])if(!groups.has(g.name))groups.set(g.name,0);
    if(!groups.size)lines.push('No groups.');
    const configured=new Map((plan.groups||[]).map(g=>[g.name,g]));
    for(const [name,n] of groups){
      const g=configured.get(name);
      lines.push(name+' | '+n+' playlist entries | '+(g?[g.start||'No start date',g.end||'no end date',g.time||'no group time'].join(' / '):'Per-song schedule'));
    }
    section('Random music rotation');
    row('Fallback directory',plan.fallbackFolder||'None');row('Active collection',activeFolder||'None');
    for(let slot=1;slot<=7;slot++){
      const r=(plan.rotation||[]).find(r=>r.slot===slot),folder=r?.folder||(slot===1?plan.fallbackFolder:'');
      const recordings=collections.get(folder)||[];
      lines.push('Slot '+slot+' | '+(folder||'Unassigned')+' | '+(slot===1?'Default':[r?.start||'—',r?.end||'—'].join(' through '))+' | '+recordings.length+' MP3s');
      for(const file of recordings)lines.push('   '+file.name+' | '+file.status);
    }
    section('Weekly, liturgical and funeral silence');
    for(const [i,r] of plan.rules.entries())lines.push('Window '+(r.id||i+1)+' | '+r.label+' | '+on(r.enabled!==false)+' | '+weekday(r.days)+' | '+(r.start||'—')+' – '+(r.end||'—'));
    if(!plan.rules.length)lines.push('No weekly rules configured.');
    const special=plan.special||{};
    row('Holiday and funeral silence',on(!!Number(special.silence_enabled)));
    for(const [k,label] of [['ash_wed_begin','Ash Wednesday'],['holy_thu_begin','Holy Thursday'],['holy_sat_end','Holy Saturday'],['all_souls_day','All Souls Day']])row(label,special[k]||'Unset');
    row('Funeral begins',[special.other_silence_begin_date,special.other_silence_begin_time].filter(Boolean).join(' ')||'Unset');
    row('Funeral ends',[special.other_silence_end_date,special.other_silence_end_time].filter(Boolean).join(' ')||'Unset');
    for(const w of plan.windows)lines.push(w.label+' | '+w.begin+' – '+w.end);
    section('Appearance');
    row('Theme',plan.theme||'Porcelain Blue');if(plan.colors)row('Custom background / text',plan.colors.bg+' / '+plan.colors.ink);
    row('Font',(plan.font?.family||'Original')+' / '+(plan.font?.size||'automatic size'));
    row('Clock hands',BellClock.names[plan.handStyle||0]||'Original');
    section('Activity log — last 30 days');
    if(!history)lines.push('The device log could not be read.');
    else if(!history.length)lines.push('No retained log entries.');
    else{row('Retained entries',history.length);for(const entry of history)lines.push(entry.text);}
    lines.push('','End of full system report.');
    return lines.join('\n');
  }
  function init(api){
    let generation=0,currentFile=null;
    function ready(file){
      currentFile=file;$('saveReport').disabled=$('htmlReport').disabled=!file;
      let share=false;
      try{share=!!(file&&navigator.share&&navigator.canShare&&navigator.canShare({files:[file]}));}catch(e){}
      $('shareReport').hidden=!share;
    }
    async function refresh(){
      const serial=++generation;ready(null);$('reportText').textContent='Preparing full report…';
      try{
        const state=api.reportState();
        const [history,storage]=await Promise.all([api.reportHistory().catch(()=>null),
          navigator.storage?.estimate?navigator.storage.estimate().catch(()=>null):null]);
        if(serial!==generation)return;
        const text=build(state,history,storage);
        const filename=(state.plan.name.replace(/[^\w.-]+/g,'-').slice(0,64)||'Church')+'-Carillon-report-'+BellSchedule.dateKey(state.now)+'.txt';
        ready(new File([text],filename,{type:'text/plain'}));$('reportText').textContent=text;
        $('mailReport').href='mailto:?subject='+encodeURIComponent(state.plan.name+' — Carillon Bells full system report')+'&body='+encodeURIComponent('Please see the attached Carillon Bells system report.');
      }catch(error){if(serial===generation)$('reportText').textContent='Could not prepare report. '+error.message;}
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
      const html='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Carillon Bells — Full system report</title><style>pre{white-space:pre-wrap;overflow-wrap:anywhere;font:16px/1.55 system-ui,sans-serif;max-width:75em;margin:2em auto;padding:1em}</style>'+pre.outerHTML+'</html>';
      download(new Blob([html],{type:'text/html'}),currentFile.name.replace(/\.txt$/,'.html'));
    };
    $('shareReport').onclick=async()=>{
      if(!currentFile)return;
      try{await navigator.share({files:[currentFile],title:'Carillon Bells full system report'});}
      catch(e){if(e.name!=='AbortError')$('reportNote').textContent='Use Save full report, then attach the saved file in Mail.';}
    };
    return refresh;
  }
  return {init};
})();
