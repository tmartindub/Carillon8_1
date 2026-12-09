'use strict';
const ChurchStore=(()=>{
  const original='carillon-web-church-v1';
  const keyRange=tag=>IDBKeyRange.bound([tag,''],[tag,[]]);
  function open(name,catalog=false){
    return new Promise((ok,no)=>{
      const req=indexedDB.open(name,1);
      req.onupgradeneeded=()=>{for(const s of catalog?['entries','settings']:['profile','played','history'])req.result.createObjectStore(s);};
      req.onsuccess=()=>ok(req.result);
      req.onerror=()=>no(req.error);
    });
  }
  function get(db,store,key){
    return new Promise((ok,no)=>{
      const r=db.transaction(store).objectStore(store).get(key);
      r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);
    });
  }
  function all(db,store,range){
    return new Promise((ok,no)=>{
      const r=db.transaction(store).objectStore(store).getAll(range);
      r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);
    });
  }
  function write(db,stores,action){
    return new Promise((ok,no)=>{
      const tx=db.transaction(stores,'readwrite');
      tx.oncomplete=ok;tx.onabort=()=>no(tx.error||Error('Storage write was interrupted.'));
      try{action(tx);}catch(e){tx.abort();no(e);}
    });
  }
  async function newDatabase(plan){
    const id='carillon-web-church-'+Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16)).join('-');
    const db=await open(id);
    try{await write(db,['profile'],tx=>tx.objectStore('profile').add({revision:1,plan},'current'));}
    finally{db.close();}
    return id;
  }
  async function activate(catalog,from,to){
    await write(catalog,['entries','settings'],tx=>{
      const entries=tx.objectStore('entries');
      entries.put(from,from.id);entries.put(to,to.id);
      tx.objectStore('settings').put(to.id,'active');
    });
  }
  async function copyAudio(db,key,file,expectedRevision){
    const bytes=new Blob([await file.arrayBuffer()],{type:'audio/mpeg'});
    const info={key,name:file.name,size:file.size,modified:file.lastModified};
    await write(db,['profile'],tx=>{
      const s=tx.objectStore('profile');
      if(expectedRevision===undefined){s.put(bytes,['audio',key]);s.put(info,['audio-info',key]);return;}
      const current=s.get('current');
      current.onsuccess=()=>{
        if((current.result?.revision||0)!==expectedRevision){tx.abort();return;}
        s.put(bytes,['audio',key]);s.put(info,['audio-info',key]);
      };
    });
    return info;
  }
  function saveLastPlayback(db,record){
    return write(db,['profile'],tx=>{
      const store=tx.objectStore('profile'),previous=store.get('lastPlayback');
      previous.onsuccess=()=>{
        if(!previous.result||previous.result.at<=record.at)store.put(record,'lastPlayback');
      };
    });
  }
  return {original,open,get,all,newDatabase,activate,copyAudio,saveLastPlayback,info:db=>all(db,'profile',keyRange('audio-info'))};
})();
