'use strict';
// The page supplies the English defaults. Bind only the original interface text,
// before the database adds names, recordings, or addresses to the page.
const Language=(()=>{
  const picker=document.getElementById('languagePicker');
  const codes=new Set(Array.from(picker.options,option=>option.value));
  const preference='carillon-win-web.language';
  let strings={},request=0;
  function text(key,values){
    const result=Object.hasOwn(strings,key)?strings[key]:key;
    return values?result.replace(/\{(\w+)\}/g,(token,name)=>Object.hasOwn(values,name)?values[name]:token):result;
  }

  const labels=[];
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()){
    const node=walker.currentNode,key=node.data.trim();
    if(!/[a-z]/i.test(key)||node.parentElement.closest('script,noscript,[translate=no]'))continue;
    const source=node.data;
    const product='Westminster Chimes and Carillon Bells';
    if(key.includes(product)){
      labels.push(()=>{node.data=text(key.replace(product,'{app}'),{app:product});});
      continue;
    }
    labels.push(()=>{if(node.isConnected)node.data=source.replace(key,()=>text(key));});
  }
  for(const el of document.querySelectorAll('[title],[aria-label],[placeholder]')){
    for(const name of ['title','aria-label','placeholder']){
      const key=el.getAttribute(name);
      if(!key)continue;
      const slot=key.match(/^Play time (\d+)$/);
      labels.push(()=>el.setAttribute(name,slot?text('Play time {number}',{number:slot[1]}):text(key)));
    }
  }

  let initial;
  try{initial=localStorage.getItem(preference);}catch{/* Browser storage may be disabled. */}
  if(!codes.has(initial)){
    initial='en';
    for(const tag of navigator.languages?.length?navigator.languages:[navigator.language]){
      try{
        const locale=new Intl.Locale(tag);
        const code=locale.language==='zh'?(locale.maximize().script==='Hant'?'zh-TW':'zh-CN'):
          locale.language==='fil'?'tl':locale.language;
        if(codes.has(code)){initial=code;break;}
      }catch{/* Try the next browser preference. */}
    }
  }

  async function select(code,save){
    const current=++request;
    let next={};
    try{
      const response=await fetch('languages/'+code+'.json',{signal:AbortSignal.timeout(5000)});
      if(!response.ok)throw Error();
      next=await response.json();
      if(!next?.Language||!next.Save)throw Error();
    }catch{
      if(current!==request)return;
      if(save){
        picker.value=document.documentElement.lang;
        document.getElementById('state').textContent=text('Unable to open the language file. Please try again when online.');
        return;
      }
      code='en';next={};
    }
    if(current!==request)return;
    strings=next;
    document.documentElement.dir=['ar','fa','he','ps','ur'].includes(code)?'rtl':'ltr';
    document.documentElement.lang=picker.value=code;
    for(const apply of labels)apply();
    if(save){
      try{localStorage.setItem(preference,code);}catch{/* Keep the selection for this session. */}
      document.dispatchEvent(new Event('app-language'));
    }
  }
  picker.value=initial;
  picker.disabled=true;
  const ready=select(initial,false).finally(()=>{picker.disabled=false;});
  picker.onchange=()=>select(picker.value,true);
  return {text,ready};
})();
