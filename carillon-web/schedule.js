// Based on Carillon Bells v9 Domain.cs and CarillonRuntime.cs.
'use strict';
const BellSchedule = (() => {
  const pad = n => String(n).padStart(2,'0');
  const dateKey = d => [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-');
  const timeKey = d => [d.getHours(),d.getMinutes(),d.getSeconds()].map(pad).join(':');
  const weekday = d => (d.getDay()+6)%7;
  const title = path => path.split(/[\\/]/).pop().replace(/\.mp3$/i,'');
  const ordinal = (a,b) => a < b ? -1 : a > b ? 1 : 0;
  function timeValue(v) {
    if (v == null || v === '') return '';
    if (typeof v === 'number') {
      const seconds = Math.round(Math.abs(v%1)*86400)%86400;
      return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(pad).join(':');
    }
    const m = /^(?:\d{4}-\d{2}-\d{2}[T ])?(\d{1,2})[:.](\d{2})(?:[:.](\d{2})(?:\.\d+)?)?\s*(AM|PM)?$/i.exec(String(v).trim());
    if (!m || +m[1]>23 || +m[2]>59 || +(m[3]||0)>59 || (m[4] && (+m[1]<1 || +m[1]>12))) throw Error('Unrecognized time: '+v);
    let h=+m[1];
    if(m[4]) h=h%12+(m[4].toUpperCase()==='PM'?12:0);
    return [h,+m[2],+(m[3]||0)].map(pad).join(':');
  }
  function silence(plan,date,inclusive=false) {
    const day=weekday(date),time=timeKey(date),stamp=dateKey(date)+'T'+time;
    for (const r of plan.rules) {
      if(r.enabled===false||!r.start||!r.end||r.start===r.end) continue;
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
      for(const time of new Set(song.times.filter(Boolean))){
        const at=new Date(date.getFullYear(),date.getMonth(),date.getDate(),...time.split(':').map(Number));
        if(timeKey(at)!==time||silence(plan,at,true)) continue;
        events.push({song,time,at:at.getTime(),id:JSON.stringify([key,time,song.playlist,song.path])});
      }
    }
    return events.sort((a,b)=>a.at-b.at||ordinal(a.song.playlist,b.song.playlist)||ordinal(a.song.path,b.song.path));
  }
  return {dailyEvents,silence,dateKey,timeKey,timeValue,title};
})();
