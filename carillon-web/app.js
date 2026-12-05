'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const S = BellSchedule, player=$('player'), starter='@starter';
  let db, plan, draft, revision=0, media=new Map(), ambiguous=new Set(), activeUrl='';
  let conflictingPaths=new Set();
  let armed=false, busy=false, generation=0, repeats=0, activeSong='', day='', events=[], cursor=0;
  let previous=Date.now(), previousTick=performance.now(), loadingSql, lastSecond='';
  const fresh = name=>({name,songs:[],rules:[],windows:[]});
  const title = path=>path===starter?'Starter chime':S.title(path);
  const filename = path=>path.replace(/\\/g,'/').split('/').pop().toLowerCase();
  function status(s){$('state').textContent=s;}
  function report(s){$('report').textContent=s;}
  function item(text){const li=document.createElement('li');li.textContent=text;return li;}
  function option(text,value){const opt=document.createElement('option');opt.textContent=text;opt.value=value;return opt;}
  function openDatabase(){
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open('carillon-web-church-v1',1);
      req.onupgradeneeded=()=>{for(const name of ['profile','played','history']) req.result.createObjectStore(name);};
      req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
  }
  function read(store,key){
    return new Promise((ok,no)=>{
      const req=db.transaction(store).objectStore(store).get(key);
      req.onsuccess=()=>ok(req.result);req.onerror=()=>no(req.error);
    });
  }
  async function save(next,replace=false){
    await new Promise((ok,no)=>{
      const tx=db.transaction(replace?['profile','played','history']:['profile'],'readwrite'),store=tx.objectStore('profile');
      const get=store.get('current');let conflict=false;
      get.onsuccess=()=>{
        if((get.result?get.result.revision:0)!==revision){conflict=true;tx.abort();return;}
        if(replace){tx.objectStore('history').clear();tx.objectStore('played').clear();}
        store.put({revision:revision+1,plan:next},'current');
      };
      tx.oncomplete=ok;tx.onabort=()=>no(Error(conflict?'This schedule changed in another window. Reopen this page before editing.':'Unable to save the schedule on this iPad.'));
    });
    if(replace)$('log').replaceChildren();
    revision++;plan=next;render();
  }
  function history(message){
    const li=item(new Date().toLocaleString()+' · '+message);
    $('log').prepend(li);while($('log').children.length>60) $('log').lastChild.remove();
    const tx=db.transaction('history','readwrite'),store=tx.objectStore('history');
    store.put(li.textContent,Date.now()+'-'+Math.random());const keys=store.getAllKeys();
    keys.onsuccess=()=>keys.result.slice(0,-60).forEach(k=>store.delete(k));
  }
  function rebuild(now=new Date()){
    day=S.dateKey(now);events=plan?S.dailyEvents(plan,now):[];
    cursor=events.findIndex(e=>e.at>=now.getTime());if(cursor<0)cursor=events.length;
    $('today').replaceChildren(...events.map(e=>item(e.time+' · '+title(e.song.path)+' · '+e.song.playlist)));
    if(!events.length) $('today').append(item('No scheduled bells today.'));
    lastSecond='';refresh(now);
  }
  function refresh(now){
    const clock=now.toLocaleString();if(clock===lastSecond)return;lastSecond=clock;$('clock').textContent=clock;
    if(!plan)return;
    $('silence').textContent=S.silence(plan,now)||'None';
    const next=armed?events[cursor]:events.find(e=>e.at>=now.getTime());
    $('next').textContent=next?next.time+' · '+title(next.song.path):'No more bells today';
  }
  function renderSongs(){
    const filter=$('search').value.toLowerCase(),frag=document.createDocumentFragment();
    for(const s of plan.songs){
      const label=title(s.path)+' · '+s.group+' · '+s.playlist;
      if(label.toLowerCase().includes(filter)) frag.append(item(label));
    }
    $('songs').replaceChildren(frag);
  }
  function render(){
    for (const id of ['dashboard','library','history','musicLabel']) $(id).hidden=!plan;
    $('setup').hidden=!!plan;$('heading').textContent=plan?plan.name:'Church setup';
    if(!plan)return;
    const seen=new Map();conflictingPaths=new Set();
    for(const song of plan.songs){
      if(song.custom)continue;
      const path=song.path.replace(/\\/g,'/').toLowerCase(),key=filename(path);
      if(seen.has(key)&&seen.get(key)!==path)conflictingPaths.add(key);
      seen.set(key,path);
    }
    $('recording').replaceChildren(option('Starter chime',starter),...Array.from(media,([key,file])=>option(file.name,key)));
    $('music').textContent=media.size+' MP3s available for this session. After reopening the app, select the recordings again. Keep the original files on your drive.';
    renderSongs();rebuild();
    $('custom').replaceChildren();
    plan.songs.filter(s=>s.custom).forEach(s=>{
      const row=item(s.times[0]+' · '+title(s.path)),btn=document.createElement('button');
      btn.textContent='Remove';btn.disabled=armed;btn.onclick=async()=>{
        try { await save({...plan,songs:plan.songs.filter(entry=>entry!==s)}); } catch(e){report(e.message);}
      };row.append(btn);$('custom').append(row);
    });
  }
  function controls(){
    $('arm').textContent=armed?'Stop bells':'Start bells';
    for(const field of ['database','files','time','recording','apply']) $(field).disabled=armed||busy;
    $('test').disabled=armed||busy;
    document.querySelectorAll('#daily button,#custom button').forEach(b=>b.disabled=armed||busy);
  }
  function stop(msg){
    generation++;armed=false;busy=false;repeats=0;player.pause();player.removeAttribute('src');player.load();
    if(activeUrl){URL.revokeObjectURL(activeUrl);activeUrl='';}
    status(msg);controls();lastSecond='';
  }
  function songUrl(song){
    if(song.path===starter && song.custom) return 'test-chime.mp3';
    const key=filename(song.path),file=media.get(key);
    if(/random music generator/i.test(song.path))throw Error('Random music rotation is unavailable in this trial.');
    if(ambiguous.has(key)||conflictingPaths.has(key))throw Error('More than one recording uses this filename: '+key);
    if(!file)throw Error('Select the MP3 for '+song.path);
    activeUrl=URL.createObjectURL(file);
    return activeUrl;
  }
  function claim(event){
    return new Promise((ok,no)=>{
      const tx=db.transaction(['played','profile'],'readwrite'),store=tx.objectStore('played');
      let won=false,mismatch=false;
      const current=tx.objectStore('profile').get('current');
      current.onsuccess=()=>{
        if(!current.result||current.result.revision!==revision){mismatch=true;tx.abort();return;}
        const get=store.get(event.id);
        get.onsuccess=()=>{if(!get.result){store.put(true,event.id);won=true;}};
      };
      tx.oncomplete=()=>ok(won);tx.onabort=()=>no(Error(mismatch?'Schedule changed. Reopen this page.':'Could not record this bell on the device.'));
    });
  }
  function trimPlayed(now){
    const cutoff=new Date(now);cutoff.setDate(cutoff.getDate()-7);
    const tx=db.transaction('played','readwrite'),store=tx.objectStore('played');
    store.delete(IDBKeyRange.upperBound(JSON.stringify([S.dateKey(cutoff)]).slice(0,-2),true));
  }
  async function dispatch(event){
    const stamp=generation;busy=true;controls();
    try{
      if(!await claim(event)||stamp!==generation){if(stamp===generation){busy=false;controls();}return;}
      if(S.silence(plan,new Date())){busy=false;controls();return;}
      if(activeUrl){URL.revokeObjectURL(activeUrl);activeUrl='';}
      player.src=songUrl(event.song);activeSong=title(event.song.path);repeats=event.song.repeats;
      await player.play();
      if(stamp===generation){status('Playing '+activeSong);history('Started '+activeSong);}
    }catch(e){if(stamp===generation){history(e.message);status(e.message);busy=false;repeats=0;controls();}}
  }
  player.onended=()=>{
    if(!busy)return;
    if(armed && repeats>1 && !S.silence(plan,new Date())){
      repeats--;player.currentTime=0;const stamp=generation;
      player.play().catch(e=>{if(stamp===generation){stop(e.message);history(e.message);}});return;
    }
    repeats=0;busy=false;controls();status(armed?'Bells are on.':'Bells stopped.');
  };
  player.onerror=()=>{if(!busy)return;stop('Audio could not be read. Bells stopped.');history('Audio could not be read.');};
  $('arm').onclick=async()=>{
    if(armed){stop('Bells stopped.');history('Stopped by operator');return;}
    if(!plan.songs.length){status('Add a daily bell or open a v9 schedule first.');return;}
    const stamp=++generation;
    try{
      armed=true;busy=true;controls();rebuild();previous=Date.now();previousTick=performance.now();
      // Safari needs the first play call within the tap. Respect silence during the confirmation.
      player.muted=!!S.silence(plan,new Date());player.src='test-chime.mp3';repeats=0;await player.play();
      if(stamp===generation){status('Bells are on.');history('Schedule started');}
    }catch(e){if(stamp===generation)stop('Could not start audio. '+e.message);}
  };
  $('test').onclick=async()=>{
    if(S.silence(plan,new Date())){status('Silence window active.');return;}
    const stamp=++generation;busy=true;controls();player.muted=false;player.src='test-chime.mp3';
    try{await player.play();if(stamp===generation)status('Playing test chime.');}catch(e){if(stamp===generation)stop(e.message);}
  };
  function tick(){
    const now=new Date(),mono=performance.now(),gap=mono-previousTick,jump=(now.getTime()-previous)-gap;
    previous=now.getTime();previousTick=mono;
    if(!plan){refresh(now);return;}
    if(day!==S.dateKey(now))trimPlayed(now);
    if(day!==S.dateKey(now)||gap>10000||Math.abs(jump)>2000){rebuild(now);if(armed)history('Schedule refreshed; missed times skipped');}
    refresh(now);if(!armed)return;
    if(S.silence(plan,now)){
      player.muted=true;
      if(busy&&repeats){player.pause();busy=false;repeats=0;status('Silence window active.');}
      return;
    }
    player.muted=false;
    if(!busy&&cursor<events.length&&events[cursor].at<=now.getTime()) dispatch(events[cursor++]);
  }
  setInterval(tick,250);
  document.addEventListener('visibilitychange',()=>{if(document.hidden && (armed||busy)){stop('Page left the foreground. Tap Start bells to resume.');history('Stopped when page was hidden');}});
  $('newChurch').onsubmit=async e=>{
    e.preventDefault();const name=$('orgName').value.trim();if(!name)return;
    try{await save(fresh(name));report('Church system saved on this device. Add a daily bell to begin.');}catch(e){report(e.message);}
  };
  $('daily').onsubmit=async e=>{
    e.preventDefault();if(armed||busy)return;
    try{
      const path=$('recording').value,time=S.timeValue($('time').value);
      if(plan.songs.some(s=>s.custom&&s.path===path&&s.times.includes(time)))throw Error('That daily bell is already on the schedule.');
      const song={playlist:'Daily List',group:'Daily List',path,from:'1900-01-01',to:'9999-12-31',times:[time],days:Array(7).fill(true),repeats:1,custom:true};
      await save({...plan,songs:[...plan.songs,song]});report('Daily bell saved.');
    }catch(e){report(e.message);}
  };
  $('files').onchange=e=>{
    if(armed||busy)return;
    const filenames=new Set();
    for(const file of e.target.files){
      if(!file.size||!file.name.toLowerCase().endsWith('.mp3'))continue;
      const key=filename(file.name);
      const prior=media.get(key);
      if(ambiguous.has(key)||filenames.has(key)||(prior&&(prior.size!==file.size||prior.lastModified!==file.lastModified))){ambiguous.add(key);media.delete(key);continue;}
      filenames.add(key);media.set(key,file);
    }
    render();e.target.value='';
  };
  function sqlEngine(){
    if(!loadingSql)loadingSql=new Promise((resolve,reject)=>{
      const js=document.createElement('script');js.src='sql-asm.js';js.onload=()=>initSqlJs().then(resolve,reject);js.onerror=()=>reject(Error('Database reader unavailable. Open the app online once.'));document.head.append(js);
    }).catch(e=>{loadingSql=null;throw e;});return loadingSql;
  }
  $('database').onchange=async e=>{
    const file=e.target.files[0];if(!file)return;e.target.value='';draft=null;$('preview').hidden=true;busy=true;controls();
    try{
      report('Reading v9 schedule on this device…');
      const engine=await sqlEngine(),data=new engine.Database(new Uint8Array(await file.arrayBuffer()));
      try{draft=S.readV9(data);}finally{data.close();}
      $('previewText').textContent=draft.name+' · '+draft.songs.length+' songs. Applying replaces the schedule on this device. Music files are selected separately.';
      $('preview').hidden=false;report('');
    }catch(e){report('Could not open this v9 schedule. '+e.message);}
    finally{busy=false;controls();}
  };
  $('cancel').onclick=()=>{draft=null;$('preview').hidden=true;};
  $('apply').onclick=async()=>{
    if(!draft||armed)return;
    try{
      await save(draft,true);draft=null;media.clear();ambiguous.clear();$('preview').hidden=true;render();
      report('v9 schedule saved. Choose the MP3 recordings for this session.');
    }catch(e){report(e.message);}
  };
  $('search').oninput=renderSongs;
  async function init(){
    db=await openDatabase();
    const stored=await read('profile','current');if(stored){plan=stored.plan;revision=stored.revision;}
    render();
    const req=db.transaction('history').objectStore('history').getAll();
    req.onsuccess=()=>$('log').replaceChildren(...req.result.reverse().map(item));
    if(!('serviceWorker' in navigator))throw Error('Offline mode unavailable.');
    await navigator.serviceWorker.register('sw.js');const reg=await navigator.serviceWorker.ready;
    const channel=new MessageChannel();channel.port1.onmessage=e=>{$('offline').textContent=e.data.ready?'Ready to open offline on this device.':'Offline setup incomplete.';};reg.active.postMessage('check',[channel.port2]);
  }
  init().catch(e=>{report(e.message);$('offline').textContent='Setup incomplete.';});
})();
