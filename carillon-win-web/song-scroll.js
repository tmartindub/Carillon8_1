'use strict';
// Keep the position visible on touch devices that fade their native scrollbars.
(() => {
  const list=document.getElementById('songs');
  const content=document.getElementById('songGroups');
  const track=document.getElementById('songScrollbar');
  const thumb=track.firstElementChild;
  let limit=0,travel=0,grab=0,pointer=null;

  function position(){
    const offset=Math.max(0,Math.min(list.scrollTop,limit));
    thumb.style.transform='translateY('+(limit?offset/limit*travel:0)+'px)';
    track.setAttribute('aria-valuenow',String(Math.round(offset)));
  }
  function measure(){
    limit=Math.max(0,list.scrollHeight-list.clientHeight);
    track.hidden=!limit||!list.clientHeight;
    if(track.hidden)return;
    const height=track.clientHeight;
    const size=Math.min(height,Math.max(28,height*list.clientHeight/list.scrollHeight));
    thumb.style.height=size+'px';travel=height-size;
    track.setAttribute('aria-valuemax',String(limit));
    position();
  }
  function drag(event){
    if(!travel)return;
    const at=event.clientY-track.getBoundingClientRect().top-grab;
    list.scrollTop=Math.max(0,Math.min(at/travel,1))*limit;
  }
  track.onpointerdown=event=>{
    if(pointer!==null||event.button!==0)return;
    measure();pointer=event.pointerId;
    const rect=thumb.getBoundingClientRect();
    grab=event.target===thumb?event.clientY-rect.top:rect.height/2;
    track.setPointerCapture(pointer);drag(event);
  };
  track.onpointermove=event=>{if(event.pointerId===pointer)drag(event);};
  track.onlostpointercapture=()=>{pointer=null;};
  track.onkeydown=event=>{
    const rowHeight=content.querySelector('summary')?.getBoundingClientRect().height||40;
    const byKey={ArrowDown:rowHeight,ArrowUp:-rowHeight,PageDown:list.clientHeight,PageUp:-list.clientHeight,Home:-limit,End:limit};
    if(!(event.key in byKey))return;
    event.preventDefault();list.scrollTop+=byKey[event.key];
  };
  list.addEventListener('scroll',position,{passive:true});
  const observer=new ResizeObserver(measure);
  observer.observe(list);observer.observe(content);
})();
