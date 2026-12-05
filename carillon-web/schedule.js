// Based on Carillon Bells v9 Domain.cs, CarillonRepository.cs and CarillonRuntime.cs.
'use strict';
const BellSchedule = (() => {
  const days = ['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
  const pad = n => String(n).padStart(2,'0');
  const dateKey = d => [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-');
  const timeKey = d => [d.getHours(),d.getMinutes(),d.getSeconds()].map(pad).join(':');
  const weekday = d => (d.getDay()+6)%7;
  const title = path => path.split(/[\\/]/).pop().replace(/\.mp3$/i,'');
  const ordinal = (a,b) => a < b ? -1 : a > b ? 1 : 0;
  function dateValue(v) {
    if (v == null || v === '') return '';
    if (typeof v === 'number') return new Date(Date.UTC(1899,11,30) + Math.trunc(v)*86400000).toISOString().slice(0,10);
    const s = String(v).trim();
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/.exec(s);
    const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: .*)?$/.exec(s);
    if (!iso && !us) throw Error('Unrecognized v9 date: '+s);
    const y = Number(iso?iso[1]:us[3]), m = Number(iso?iso[2]:us[1]), d = Number(iso?iso[3]:us[2]);
    const key = [y,pad(m),pad(d)].join('-');
    if (dateKey(new Date(y,m-1,d)) !== key) throw Error('Invalid v9 date: '+s);
    return key;
  }
  function timeValue(v) {
    if (v == null || v === '') return '';
    if (typeof v === 'number') {
      const seconds = Math.round(Math.abs(v%1)*86400)%86400;
      return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(pad).join(':');
    }
    const m = /^(?:\d{4}-\d{2}-\d{2}[T ])?(\d{1,2})[:.](\d{2})(?:[:.](\d{2})(?:\.\d+)?)?\s*(AM|PM)?$/i.exec(String(v).trim());
    if (!m || +m[1]>23 || +m[2]>59 || +(m[3]||0)>59 || (m[4] && (+m[1]<1 || +m[1]>12))) throw Error('Unrecognized v9 time: '+v);
    let h=+m[1];
    if(m[4]) h=h%12+(m[4].toUpperCase()==='PM'?12:0);
    return [h,+m[2],+(m[3]||0)].map(pad).join(':');
  }
  function rows(db, sql) {
    const stmt = db.prepare(sql);
    try {
      const out=[];
      while (stmt.step()) out.push(stmt.getAsObject());
      return out;
    } finally { stmt.free(); }
  }
  function readV9(db) {
    const specialFields=['ash_wed_begin','holy_thu_begin','holy_sat_end','all_souls_day','other_silence_begin_date','other_silence_end_date','other_silence_begin_time','other_silence_end_time'];
    const settings=rows(db,'SELECT ORGANIZATION_NAME AS name,silence_enabled,'+specialFields.join(',')+' FROM PL_SETTINGS WHERE settings_id=1');
    if(settings.length!==1) throw Error('Expected one v9 organization settings row.');
    const s=settings[0];
    const windows=[];
    function period(label,from,to,start,end) {
      if (from && to && start && end) windows.push({label,begin:dateValue(from)+'T'+timeValue(start),end:dateValue(to)+'T'+timeValue(end)});
    }
    if (+s.silence_enabled) {
      period('Ash Wednesday',s.ash_wed_begin,s.ash_wed_begin,'02:05','23:55');
      period('Holy Thursday – Saturday',s.holy_thu_begin,s.holy_sat_end,'02:05','23:55');
      period('All Souls Day',s.all_souls_day,s.all_souls_day,'02:05','23:55');
      period('Funeral Silence',s.other_silence_begin_date,s.other_silence_end_date,s.other_silence_begin_time,s.other_silence_end_time);
    }
    const times=Array.from({length:12},(_,i)=>'scheduled_time'+(i+1));
    const cols=['playlist_name','song_name','season','play_date_from','play_date_to','num_times_to_play',...times,...days.map(d=>'play_'+d)];
    const songs=rows(db,'SELECT '+cols.join(',')+' FROM playlist').map(r=>({
      playlist:r.playlist_name,path:r.song_name,group:r.season||'Daily List',
      from:dateValue(r.play_date_from),to:dateValue(r.play_date_to),
      days:days.map(d=>!!+r['play_'+d]),times:[...new Set(times.map(t=>timeValue(r[t])).filter(Boolean))],
      repeats:Math.max(1,Math.min(5,Number(r.num_times_to_play)||1))
    }));
    const rules=rows(db,'SELECT Purpose AS label,start_time,end_time,'+days.join(',')+' FROM silence_schedule WHERE enabled<>0')
      .map(r=>({label:r.label||'Silence window',start:timeValue(r.start_time),end:timeValue(r.end_time),days:days.map(d=>!!+r[d])}));
    return {name:String(s.name||'').trim()||'Carillon Bells',songs,rules,windows};
  }
  function silence(plan,date,inclusive=false) {
    const day=weekday(date),time=timeKey(date),stamp=dateKey(date)+'T'+time;
    for (const r of plan.rules) {
      if(!r.start||!r.end||r.start===r.end) continue;
      const beforeEnd=inclusive ? time<=r.end : time<r.end;
      const active=r.start<r.end ? r.days[day] && time>=r.start && beforeEnd :
        (r.days[day] && time>=r.start)||(r.days[(day+6)%7] && beforeEnd);
      if(active) return r.label;
    }
    const w=plan.windows.find(w=>stamp>=w.begin && stamp<w.end);
    return w?w.label:'';
  }
  function dailyEvents(plan, date) {
    const key=dateKey(date),day=weekday(date),events=[];
    for(const song of plan.songs){
      if(!song.from||!song.to||key<song.from||key>song.to||!song.days[day]) continue;
      for(const time of song.times){
        const at=new Date(date.getFullYear(),date.getMonth(),date.getDate(),...time.split(':').map(Number));
        if(timeKey(at)!==time||silence(plan,at,true)) continue;
        events.push({song,time,at:at.getTime(),id:JSON.stringify([key,time,song.playlist,song.path])});
      }
    }
    return events.sort((a,b)=>a.at-b.at||ordinal(a.song.playlist,b.song.playlist)||ordinal(a.song.path,b.song.path));
  }
  return {readV9,dailyEvents,silence,dateKey,timeKey,timeValue,title};
})();
