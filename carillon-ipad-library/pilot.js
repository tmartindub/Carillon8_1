(function () {
  'use strict';
  function id(name) { return document.getElementById(name); }
  var db, media = id('player'), options = [], prepared = [], loading = false, importing = false;
  var ready = false, generation = 0, selectionVersion = 0, mode = 'idle';
  var deadline = 0, previousWall = 0, previousElapsed = 0, position = 0, queue = [];
  var chime = new URL('test-chime.mp3', document.baseURI).href;
  function status(message) { id('status').textContent = message; }
  function progress(message) { id('progress').textContent = message; }
  function errorName(error) { return (error && (error.name || error.message)) || 'Unknown error'; }
  function record(message) {
    var log = id('log'), item = document.createElement('li');
    item.textContent = new Date().toLocaleTimeString() + ' · ' + message;
    log.insertBefore(item, log.firstChild);
    while (log.children.length > 40) log.removeChild(log.lastChild);
  }
  function controls() {
    var busy = importing || mode !== 'idle';
    id('files').disabled = !db || busy;
    id('first').disabled = !options.length || busy;
    id('second').disabled = !options.length || busy;
    id('test').disabled = busy || loading || !ready;
    id('arm').disabled = busy || loading || !ready;
  }
  function openDb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open('carillon-ipad-library-pilot-v1', 1);
      req.onupgradeneeded = function () {
        req.result.createObjectStore('catalog', {keyPath:'key'});
        req.result.createObjectStore('media');
      };
      req.onerror = function () { reject(req.error); };
      req.onblocked = function () { progress('Close other copies of this test and reload.'); };
      req.onsuccess = function () { resolve(req.result); };
    });
  }
  function read(store, key) {
    return new Promise(function (resolve, reject) {
      var s = db.transaction(store, 'readonly').objectStore(store);
      var req = key === undefined ? s.getAll() : s.get(key);
      req.onerror = function () { reject(req.error); };
      req.onsuccess = function () { resolve(req.result); };
    });
  }
  function storeFile(file, entry) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(['catalog','media'], 'readwrite'), fault;
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function (event) { fault = event.target.error; };
      tx.onabort = function () { reject(fault || tx.error || Error('Import aborted')); };
      tx.objectStore('catalog').add(entry);
      tx.objectStore('media').add(file.slice(0,file.size,'audio/mpeg'), entry.key);
    });
  }
  function option(value, label) {
    var el = document.createElement('option');
    el.value = value; el.textContent = label;
    return el;
  }
  async function loadCatalog() {
    var first = id('first'), second = id('second');
    var oldFirst = first.value, oldSecond = second.value;
    options = await read('catalog');
    options.sort(function (a,b) { return a.name.localeCompare(b.name) || a.key.localeCompare(b.key); });
    first.replaceChildren(option('', 'Choose a recording'));
    second.replaceChildren(option('', 'None'));
    var fa = document.createDocumentFragment(), fb = document.createDocumentFragment();
    options.forEach(function (track) { fa.appendChild(option(track.key,track.name)); fb.appendChild(option(track.key,track.name)); });
    first.appendChild(fa); second.appendChild(fb);
    if (options.some(function (t) { return t.key === oldFirst; })) first.value = oldFirst;
    else if (options.length) first.value = options[0].key;
    if (options.some(function (t) { return t.key === oldSecond; })) second.value = oldSecond;
    var bytes = options.reduce(function (sum, item) { return sum + item.bytes; },0);
    id('count').textContent = options.length + ' MP3' + (options.length === 1 ? '' : 's') + ' stored on this device · ' + (bytes/1048576).toFixed(1) + ' MiB';
    await prepareSelection();
  }
  async function prepareSelection() {
    var stamp = ++selectionVersion, loaded = [];
    loading = true;
    ready = false;
    controls();
    try {
      var selected = [id('first').value, id('second').value].filter(Boolean);
      if (selected.length === 2 && selected[0] === selected[1]) {
        status('Choose a different second recording to test switching files.');
        return;
      }
      for (var i = 0; i < selected.length; i++) {
        var key = selected[i], track = options.find(function (entry) { return entry.key === key; });
        var blob = await read('media', key);
        if (!track || !(blob instanceof Blob) || blob.size !== track.bytes) throw Error('Recording missing from browser storage. Reimport from Files.');
        loaded.push({name:track.name, url:URL.createObjectURL(blob)});
      }
      if (stamp !== selectionVersion) return;
      media.removeAttribute('src'); media.load();
      prepared.forEach(function (track) { URL.revokeObjectURL(track.url); });
      prepared = loaded;
      loaded = [];
      ready = prepared.length > 0;
      status(ready ? 'Recording ready. Not armed.' : 'Not armed. Choose a recording.');
    } catch (error) {
      if (stamp === selectionVersion) status(error.message || 'Could not read a recording.');
    } finally {
      loaded.forEach(function (track) { URL.revokeObjectURL(track.url); });
      if (stamp === selectionVersion) { loading = false; controls(); }
    }
  }
  async function importSelection(list) {
    if (importing || !db || mode !== 'idle' || !list.length) return;
    importing = true;
    controls();
    var added = 0, skipped = 0, rejected = 0, failure = null;
    var known = new Set(options.map(function (item) { return item.key; }));
    try {
      for (var i=0; i<list.length; i++) {
        var f=list[i];
        progress('Checking or saving file ' + (i+1) + ' of ' + list.length + '…');
        if (!f.size || !/\.mp3$/i.test(f.name)) { rejected++; continue; }
        var key=JSON.stringify([f.name,f.size,f.lastModified]);
        if (known.has(key)) { skipped++; continue; }
        await storeFile(f,{key:key,name:f.name,bytes:f.size});
        known.add(key);
        added++;
      }
    } catch (error) {
      failure = errorName(error);
    }
    try { await loadCatalog(); }
    catch (error) { failure = failure || errorName(error); }
    var summary = added + ' imported, ' + skipped + ' already present, ' + rejected + ' empty or not MP3.';
    if (failure) summary = 'Import stopped (' + failure + '). Earlier saved copies were kept. ' + summary;
    progress(summary);
    record(summary);
    importing = false;
    controls();
  }
  function stopSilently() {
    generation++;
    mode = 'idle';
    queue = [];
    media.pause();
    try { media.currentTime = 0; } catch (error) { /* Not yet loaded. */ }
    id('due').textContent = '';
    controls();
  }
  function stop(reason) {
    stopSilently();
    status(reason);
    record(reason);
  }
  function play(url) {
    if (media.src !== url) media.src = url;
    else { try { media.currentTime = 0; } catch (error) { /* Not yet loaded. */ } }
    return Promise.resolve(media.play());
  }
  function armClock(seconds) {
    previousWall = Date.now(); previousElapsed = performance.now();
    deadline = previousWall + seconds * 1000;
    mode = 'waiting';
    id('due').textContent = 'Next recording at ' + new Date(deadline).toLocaleTimeString();
    status('Armed. Keep this page visible.');
    controls();
  }
  function gesture(arm) {
    if (mode !== 'idle' || !ready || loading || importing || document.hidden) return;
    var seconds = Number(id('delay').value), stamp = ++generation, promise;
    if (arm && (!Number.isInteger(seconds) || seconds < 5 || seconds > 43200)) {
      status('Enter a whole number from 5 through 43,200 seconds.'); return;
    }
    mode = 'pending'; controls();
    // This is invoked synchronously inside the operator's click.
    try { promise = play(arm ? chime : prepared[0].url); }
    catch (error) { stop('Could not start audio: ' + errorName(error)); return; }
    promise.then(function () {
      if (stamp !== generation || document.hidden) return;
      if (arm) {
        queue = prepared.slice(); position = 0;
        record('Preview chime started');
        armClock(seconds);
        record('Armed for ' + queue.length + ' recording(s). First starts in ' + seconds + ' seconds.');
      } else {
        mode = 'manual'; status('Playing ' + prepared[0].name); record('Manual playback started: ' + prepared[0].name); controls();
      }
    }).catch(function (error) {
      if (stamp === generation) stop('Could not start audio: ' + errorName(error));
    });
  }
  setInterval(function () {
    if (mode !== 'waiting') return;
    var wall = Date.now(), elapsed = performance.now(), gap = elapsed - previousElapsed;
    var drift = (wall - previousWall) - gap;
    previousWall = wall; previousElapsed = elapsed;
    if (document.hidden || gap < 0 || gap > 10000 || Math.abs(drift) > 2000 || wall > deadline + 2000) {
      stop('Page paused or clock changed. Missed playback skipped.'); return;
    }
    if (wall < deadline) return;
    var song = queue[position], stamp = generation, promise;
    mode = 'pending';
    record('Scheduled start requested: ' + song.name);
    try { promise = play(song.url); }
    catch (error) { stop('Scheduled audio could not start: ' + errorName(error)); return; }
    promise.then(function () {
      if (stamp !== generation || document.hidden) return;
      mode = 'playing'; id('due').textContent = '';
      var duration = Number.isFinite(media.duration) ? ', ' + media.duration.toFixed(1) + ' s long' : '';
      status('Browser reports playing ' + song.name);
      record('Scheduled playback started: ' + song.name + ' (' + (Date.now()-deadline) + ' ms after deadline' + duration + ')');
    }).catch(function (error) {
      if (stamp === generation) stop('Scheduled audio could not start: ' + errorName(error));
    });
  },250);
  media.addEventListener('ended',function () {
    if (mode === 'playing') {
      record('Scheduled playback ended: ' + queue[position].name);
      position++;
      if (position < queue.length) armClock(5);
      else { stopSilently(); status('Test complete. Not armed.'); }
    } else if (mode === 'manual') {
      record('Manual playback ended: ' + prepared[0].name);
      stopSilently(); status('Manual playback complete. Not armed.');
    }
  });
  media.addEventListener('error',function () {
    if (mode !== 'idle') stop('Browser reported an audio file error.');
  });
  document.addEventListener('visibilitychange',function () {
    if (document.hidden && mode !== 'idle') stop('Page hidden. Test canceled.');
  });
  window.addEventListener('pagehide',function () {
    if (mode !== 'idle') stop('Page closed. Test canceled.');
  });
  id('files').onchange = async function () { var selection = Array.from(this.files); this.value = ''; await importSelection(selection); };
  id('first').onchange = prepareSelection;
  id('second').onchange = prepareSelection;
  id('test').onclick = function () { gesture(false); };
  id('arm').onclick = function () { gesture(true); };
  id('stop').onclick = function () { stop('Stopped. Not armed.'); };
  record('Opened. Not armed.');
  openDb().then(function (opened) {
    db = opened;
    db.onversionchange = function () { db.close(); db = null; stop('Storage changed in another window. Reload to continue.'); };
    return loadCatalog();
  }).then(function () { progress('Ready to import or play local MP3s.'); }).catch(function (error) {
    progress('Cannot open this browser’s music storage: ' + errorName(error));
  });
  if ('serviceWorker' in navigator) {
    var check = function () {
      if (!navigator.serviceWorker.controller) return;
      var channel = new MessageChannel();
      channel.port1.onmessage = function (event) {
        id('offline').textContent = event.data.ready ? 'Offline cache ready. Real MP3s still need to be imported on this device.' : 'Offline cache not ready. Keep Wi-Fi on.';
        channel.port1.close();
      };
      navigator.serviceWorker.controller.postMessage('check', [channel.port2]);
    };
    navigator.serviceWorker.addEventListener('controllerchange', check);
    navigator.serviceWorker.register('pilot-sw.js', {updateViaCache:'none'}).then(check).catch(function () {
      id('offline').textContent = 'Offline mode unavailable. Keep Wi-Fi on.';
    });
    check();
  } else id('offline').textContent = 'Offline mode unavailable. Keep Wi-Fi on.';
}());
