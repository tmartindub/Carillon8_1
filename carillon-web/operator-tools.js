'use strict';
const OperatorTools=(()=>{
  const $=id=>document.getElementById(id);
  function option(value,text){const node=document.createElement('option');node.value=value;node.textContent=text;return node;}
  function randomSong(song){return /random music generator/i.test(BellSchedule.title(song.path));}
  function activeSlot(plan,now){
    const slots=(plan.rotation||[]).slice().sort((a,b)=>a.slot-b.slot);
    const day=BellSchedule.dateKey(now).slice(5);
    return slots.find(row=>{
      if(row.slot===1||!row.folder||!row.start||!row.end)return false;
      const start=ChurchDatabase.dateValue(row.start).slice(5),end=ChurchDatabase.dateValue(row.end).slice(5);
      return start<=end?day>=start&&day<=end:day>=start||day<=end;
    })||slots.find(r=>r.slot===1);
  }
  function init(api){
    const get=api.plan;
    const dayBoxes=Array.from($('ruleDays').querySelectorAll('input'));
    function message(s){$('toolsMessage').textContent=s;$('toolsMessage').hidden=!s;}
    function submit(id,fn){
      $(id).onsubmit=e=>{e.preventDefault();api.edit(fn).then(result=>{if(result)message(result);}).catch(e=>message(e.message));};
    }
    function loadRule(){
      const id=Number($('ruleChoice').value),r=get().rules.find((r,i)=>(r.id||i+1)===id);
      $('ruleName').value=r?r.label:'Silence window '+id;$('ruleOn').checked=r?r.enabled!==false:false;
      $('ruleStart').value=r&&r.start||'';$('ruleEnd').value=r&&r.end||'';
      dayBoxes.forEach((box,i)=>box.checked=!!(r&&r.days[i]));
    }
    const calendarFields=['ash_wed_begin','all_souls_day','holy_thu_begin','holy_sat_end','other_silence_begin_date','other_silence_end_date','other_silence_begin_time','other_silence_end_time'];
    function fillSpecial(s){
      $('specialOn').checked=!!Number(s.silence_enabled);
      for(const id of calendarFields)$(id).value=id.endsWith('_time')?BellSchedule.timeValue(s[id]):ChurchDatabase.dateValue(s[id]);
    }
    function specialForm(){
      const special={...get().special,silence_enabled:Number($('specialOn').checked)};
      for(const id of calendarFields)special[id]=$(id).value;
      special.ash_wed_end=special.ash_wed_begin;
      return special;
    }
    $('calcHoly').onclick=()=>fillSpecial(ChurchCalendar.holyDates(specialForm(),new Date()));
    submit('specialEditor',async()=>{
      const special=specialForm();
      const funeral=calendarFields.filter(id=>id.startsWith('other_')).map(id=>special[id]);
      if(funeral.some(Boolean)&&!funeral.every(Boolean))throw Error('Enter both funeral dates and both times.');
      const windows=ChurchDatabase.specialWindows(special);
      if(windows.some(w=>w.end<=w.begin))throw Error('The end of each silence window must follow its start.');
      await api.save({...get(),special,windows});showRules();return 'Calendar silence saved.';
    });
    function showRules(prefer){
      fillSpecial(get().special||{});
      const ids=new Set(Array.from({length:12},(_,i)=>i+1));
      const byId=new Map(get().rules.map((r,i)=>[r.id||i+1,r]));byId.forEach((_,id)=>ids.add(id));
      $('ruleChoice').replaceChildren(...Array.from(ids).sort((a,b)=>a-b).map(id=>{
        const r=byId.get(id);return option(id,id+' · '+(r?r.label:'Silence window')+(r&&r.enabled!==false?' (on)':''));
      }));
      if(prefer)$('ruleChoice').value=prefer;loadRule();
      $('rules').replaceChildren(...get().windows.map(w=>{const li=document.createElement('li');li.textContent=w.label+' · '+w.begin+' – '+w.end;return li;}));
    }
    $('ruleChoice').onchange=loadRule;
    submit('ruleEditor',async()=>{
      const id=Number($('ruleChoice').value),start=BellSchedule.timeValue($('ruleStart').value),end=BellSchedule.timeValue($('ruleEnd').value);
      const rule={id,label:$('ruleName').value.trim(),enabled:$('ruleOn').checked,start,end,days:dayBoxes.map(b=>b.checked)};
      if(!rule.label||rule.enabled&&(!start||!end||start===end||!rule.days.includes(true)))throw Error('Choose weekdays and two different times for an enabled window.');
      const rules=get().rules.map((r,i)=>({...r,id:r.id||i+1})).filter(r=>r.id!==id).concat(rule).sort((a,b)=>a.id-b.id);
      await api.save({...get(),rules});showRules(id);return 'Silence window saved.';
    });
    function loadGroup(){
      const name=$('groupChoice').value,r=(get().groups||[]).find(g=>g.name===name),song=get().songs.find(s=>s.group===name);
      $('groupName').value=name;$('groupStart').value=r?ChurchDatabase.dateValue(r.start):song&&song.from||'';
      $('groupEnd').value=r?ChurchDatabase.dateValue(r.end):song&&song.to||'';$('groupTime').value=r?BellSchedule.timeValue(r.time):song&&song.times[0]||'';
    }
    function showGroups(name){
      const names=[...new Set([...(get().groups||[]).map(g=>g.name),...get().songs.map(s=>s.group)])].filter(n=>n&&n.trim().toLowerCase()!=='daily list').sort();
      $('groupChoice').replaceChildren(...names.map(n=>option(n,n)),option('','New group…'));
      if(name)$('groupChoice').value=name;loadGroup();
    }
    $('calcGroups').onclick=()=>api.edit(async()=>{
      await api.save(ChurchCalendar.recalculateGroups(get(),new Date()));showGroups();return 'Holiday group dates recalculated.';
    }).then(s=>{if(s)message(s);}).catch(e=>message(e.message));
    $('groupChoice').onchange=loadGroup;
    submit('groupEditor',async()=>{
      const old=$('groupChoice').value,name=$('groupName').value.trim(),start=$('groupStart').value,end=$('groupEnd').value,time=BellSchedule.timeValue($('groupTime').value);
      if(!name||name.toLowerCase()==='daily list'||start>end)throw Error('Choose a seasonal group name and a valid date range.');
      const same=n=>n.trim().toLowerCase()===name.toLowerCase();
      if((get().groups||[]).some(g=>g.name!==old&&same(g.name)))throw Error('That group already exists.');
      const group={name,start,end,time},groups=(get().groups||[]).filter(g=>g.name!==old).concat(group);
      const songs=get().songs.map(s=>s.group===old||same(s.group)?{...s,group:name,from:start,to:end,times:[time]}:s);
      await api.save({...get(),groups,songs});showGroups(name);return 'Group schedule saved.';
    });
    for(let i=1;i<=7;i++)$('rotationSlot').append(option(i,i===1?'1 · Default collection':i+' · Seasonal collection'));
    function collection(){
      const slot=Number($('rotationSlot').value);return (get().rotation||[]).find(r=>r.slot===slot)||{slot};
    }
    function showSlot(){
      const r=collection();$('rotationDates').hidden=r.slot===1;$('rotationFolder').value=r.folder||'';
      $('rotationStart').value=ChurchDatabase.dateValue(r.start);$('rotationEnd').value=ChurchDatabase.dateValue(r.end);
      const recordings=api.poolKeys(r.folder);$('poolCount').textContent=recordings.length+' MP3s available for this collection.';
    }
    $('rotationSlot').onchange=showSlot;
    submit('rotationForm',async()=>{
      const slot=Number($('rotationSlot').value),folder=$('rotationFolder').value.trim(),start=$('rotationStart').value,end=$('rotationEnd').value;
      if(!folder||slot>1&&(!start||!end))throw Error('Enter a collection name and both seasonal dates.');
      const rotation=(get().rotation||[]).filter(r=>r.slot!==slot).concat({slot,folder,start:slot===1?'':start,end:slot===1?'':end});
      await api.save({...get(),rotation});showSlot();return 'Random music slot saved.';
    });
    $('poolFiles').onchange=e=>{
      const files=Array.from(e.target.files);e.target.value='';if(!files.length)return;
      api.edit(async()=>{
        const folder=collection().folder;
        if(!folder)throw Error('Save a music collection name before adding its MP3s.');
        const info=await api.addPool(folder,files);showSlot();return info;
      }).then(s=>{if(s)message(s);}).catch(e=>message(e.message));
    };
    $('addGenerator').onclick=()=>api.edit(async()=>{
      const old=get().songs.find(randomSong);if(old)return 'Random Music Generator is already in the playlist.';
      const song={...api.starter(),path:'Random Music Generator.mp3'};
      await api.save({...get(),songs:[...get().songs,song]});return 'Random Music Generator added. Select it in the playlist to set its times.';
    }).then(s=>{if(s)message(s);}).catch(e=>message(e.message));
    BellClock.names.forEach((name,i)=>$('handChoice').append(option(i,name)));
    function draw(){
      if($('overlay').hidden)return;
      const now=new Date();
      if(!$('clockPanel').hidden)BellClock.draw($('clockFace'),get().handStyle||0,now);
      if(!$('handsPanel').hidden)BellClock.draw($('handPreview'),Number($('handChoice').value),now);
    }
    $('handChoice').onchange=draw;
    $('saveHands').onclick=()=>api.edit(async()=>{await api.save({...get(),handStyle:Number($('handChoice').value)});return 'Clock hands saved.';}).then(s=>{if(s)message(s);}).catch(e=>message(e.message));
    function showReport(){
      const plan=get(),now=new Date(),today=BellSchedule.dailyEvents(plan,now),pending=today.filter(e=>e.at>=now.getTime());
      const missing=plan.songs.filter(s=>!api.available(s));
      const summary=[plan.name,now.toLocaleString(),$('uptime').textContent,'Schedule '+($('arm').checked?'enabled':'paused'),
        today.length+' scheduled bells today, '+pending.length+' remaining','Next bell: '+(pending[0]?pending[0].time+' · '+BellSchedule.title(pending[0].song.path):'none today'),
        'Silence: '+(BellSchedule.silence(plan,now)||'none'),plan.songs.length+' playlist entries, '+missing.length+' missing recordings.'].join('\n');
      const lines=[summary,'','Missing recordings',...missing.map(s=>s.path),'','Remaining schedule',...pending.map(e=>e.time+' · '+BellSchedule.title(e.song.path)),'','Recent log',...Array.from($('log').children,li=>li.textContent)];
      $('reportText').textContent=lines.join('\n');$('mailReport').href='mailto:?subject='+encodeURIComponent(plan.name+' · Carillon Bells report')+'&body='+encodeURIComponent(summary);
    }
    $('saveReport').onclick=()=>{const a=document.createElement('a'),url=URL.createObjectURL(new Blob([$('reportText').textContent],{type:'text/plain'}));
      a.href=url;a.download='Carillon-Bells-report.txt';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);};
    function open(panel){
      message('');document.querySelector('.dialog').classList.toggle('wideClock',panel==='clockPanel');
      if(panel==='silencePanel')showRules();if(panel==='groupsPanel')showGroups();if(panel==='randomPanel')showSlot();
      if(panel==='reportsPanel')showReport();if(panel==='handsPanel')$('handChoice').value=get().handStyle||0;
      draw();
    }
    function lock(locked){
      for(const id of ['silencePanel','groupsPanel','randomPanel','handsPanel']){
        for(const e of $(id).querySelectorAll('input,button,select'))e.disabled=locked;
      }
    }
    return {open,draw,lock};
  }
  return {init,activeSlot,randomSong};
})();
