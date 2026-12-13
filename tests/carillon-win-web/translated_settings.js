'use strict';
// Synthetic French/German translation wrappers; no translation service or live email.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require('playwright'),root=path.resolve(__dirname,'../..'),evidence=process.env.TRANSLATED_SETTINGS_SCREENSHOTS;
const words={
  'Clock':["Horloge et affichage de l'heure",'Anzeige der aktuellen Uhrzeit'],
  'Help':["Aide et instructions d'utilisation",'Hilfe und Bedienungsanleitung'],
  'Background playback on Windows':['Lecture en arrière-plan sur cet ordinateur','Wiedergabe im Hintergrund auf diesem Computer'],
  'Browser settings':['Paramètres du navigateur utilisé','Einstellungen des verwendeten Webbrowsers'],
  'Keep the computer awake':["Empêcher la mise en veille de l'ordinateur",'Automatischen Ruhezustand des Computers verhindern'],
  'Playing and scheduling songs':['Lire les enregistrements et programmer leurs horaires','Musikaufnahmen wiedergeben und Wiedergabezeiten planen'],
  'Save':['Enregistrer les modifications','Ausgewählte Änderungen speichern'],
  'Close':['Fermer cette fenêtre','Dieses Einstellungsfenster schließen'],
  'Cancel changes':['Annuler les modifications en attente','Ausstehende Änderungen verwerfen'],
  'Change recipients':['Modifier les destinataires des notifications','Empfänger der Benachrichtigungen ändern'],
  'Change sending account':["Modifier le compte d'envoi des messages",'Verwendetes E-Mail-Absenderkonto ändern'],
  'Send test email':['Envoyer un message électronique de vérification','E-Mail-Versand mit einer Testnachricht überprüfen'],
  'Save connection':['Enregistrer la connexion au service','Verbindung zum E-Mail-Dienst speichern'],
  'Save recipients':['Enregistrer les listes de destinataires','Vollständige Empfängerlisten speichern'],
  'Save email settings':['Enregistrer les paramètres de messagerie','Einstellungen für automatische E-Mails speichern'],
  'Save sending account':["Enregistrer les paramètres du compte d'envoi",'Einstellungen des Absenderkontos speichern'],
  'Read sending account settings':["Lire les paramètres actuels du compte d'envoi",'Aktuelle Einstellungen des E-Mail-Absenderkontos einlesen'],
  'Owner management key':['Clé de gestion du propriétaire du service','Verwaltungsschlüssel des Dienstinhabers'],
  'Account username':["Nom d'utilisateur du fournisseur de messagerie",'Benutzername des E-Mail-Dienstanbieters'],
  'Sending email address':["Adresse électronique utilisée pour l'envoi",'Für den Nachrichtenversand verwendete E-Mail-Adresse'],
  'Sender name shown on messages': ["Nom de l'expéditeur affiché dans les messages",'Name des Absenders, der in Nachrichten angezeigt wird'],
  'Replace the saved password':['Remplacer le mot de passe actuellement enregistré','Aktuell gespeichertes Kennwort ersetzen'],
  'New app password or provider credential':["Nouveau mot de passe d'application ou identifiant du fournisseur",'Neues Anwendungspasswort oder Zugangsdaten des Dienstanbieters'],
  'Connection security':['Sécurité de la connexion au serveur','Sicherheit der Verbindung zum E-Mail-Server'],
  'Authentication method':["Méthode d'authentification du compte",'Authentifizierungsmethode des Absenderkontos'],
  'Retry pending email':['Réessayer les messages en attente de livraison','Versand ausstehender E-Mail-Nachrichten erneut versuchen'],
  'Review test email…':["Vérifier le message de test avant de l'envoyer…",'Empfänger und Inhalt der Testnachricht vor dem Versand überprüfen…'],
  'Replace the list with':['Remplacer par la liste complète suivante','Durch die folgende vollständige Empfängerliste ersetzen'],
  'Recipients for this test':['Liste complète des destinataires de ce test','Vollständige Empfängerliste für diese Testnachricht'],
  'Another test recipient':['Autre destinataire pour le message de test','Andere Empfängeradresse für die Testnachricht'],
  'Enable this silence window':['Activer cette période de silence','Dieses ausgewählte Ruhezeitfenster aktivieren'],
  'Clear window':['Effacer les paramètres de cette période','Einstellungen dieses Ruhezeitfensters zurücksetzen'],
  'Silence Days':['Jours de début de la période de silence','Wochentage für den Beginn des Ruhezeitfensters'],
  'Mon':['Lundi','Montag'],'Tue':['Mardi','Dienstag'],'Wed':['Mercredi','Mittwoch'],'Thu':['Jeudi','Donnerstag'],'Fri':['Vendredi','Freitag'],'Sat':['Samedi','Samstag'],'Sun':['Dimanche','Sonntag'],
  'Slot':['Emplacement','Speicherplatz'],'Collection / folder':['Collection musicale / dossier','Musiksammlung / Aufnahmeverzeichnis'],
  'Add recordings':['Ajouter des enregistrements musicaux','Musikaufnahmen zur Sammlung hinzufügen'],
  'From (month/day)':['Début de la période (mois/jour)','Beginn des Zeitraums (Monat/Tag)'],
  'Until (month/day)':['Fin de la période (mois/jour)','Ende des Zeitraums (Monat/Tag)'],
  'Browse…':['Parcourir les enregistrements…','Musikaufnahmen durchsuchen…'],
  'Add Random Music Generator to playlist':['Ajouter le générateur de musique aléatoire à la liste','Zufallsmusikgenerator zur Wiedergabeliste hinzufügen'],
  'Choose folders to relink…':['Choisir les dossiers à associer de nouveau…','Musikverzeichnisse zur erneuten Zuordnung auswählen…'],
  'Choose MP3 files instead':['Choisir plutôt des fichiers MP3 individuels','Stattdessen einzelne MP3-Musikdateien auswählen'],
  'Choose and import a database copy':['Choisir et importer une copie de la base de données','Eine Kopie der Datenbank auswählen und importieren'],
  'Analyze source database':["Analyser la base de données d'origine",'Ausgewählte Quelldatenbank analysieren'],
  'Create new database':['Créer une nouvelle base de données','Neue Datenbank für die Organisation erstellen'],
  'Open selected database':['Ouvrir la base de données sélectionnée','Ausgewählte Organisationsdatenbank öffnen'],
  'Save schedule copy (.db)':['Enregistrer une copie du programme (.db)','Eine Kopie des Wiedergabeplans speichern (.db)'],
  'Saved databases on this device':['Bases de données enregistrées sur cet appareil','Auf diesem Computer gespeicherte Organisationsdatenbanken']
};
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try{for(const language of ['fr','de'])for(const [width,height,size]of [[1590,900,14],[1280,800,14],[1024,680,20],[768,920,20]]){
  const context=await browser.newContext({viewport:{width,height},screen:{width,height},serviceWorkers:'block'}),errors=[],outbound=[];
  await context.addInitScript(()=>{const interval=setInterval;window.setInterval=(fn,ms,...args)=>ms===250?0:interval(fn,ms,...args);});
  await context.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin==='https://translated-gateway.example.org'&&u.pathname==='/sender-config')return route.fulfill({json:{revision:1,provider:'smtp',username:'example-account',fromAddress:'sender@example.org',displayName:'Example organization',host:'mail.example.org',port:465,authType:'login',passwordSaved:true}});if(u.href==='https://cdn.gtranslate.net/widgets/latest/float.js')return route.fulfill({body:'',contentType:'application/javascript'});if(u.origin!=='https://translated-settings.test'){outbound.push(u.href);return route.abort();}try{const file=path.join(root,u.pathname);return route.fulfill({body:await fs.readFile(file),contentType:({'.html':'text/html','.js':'application/javascript','.css':'text/css','.mp3':'audio/mpeg'})[path.extname(file)]||'application/octet-stream'});}catch{return route.fulfill({status:404,body:''});}});
  const p=await context.newPage();p.on('pageerror',e=>errors.push(String(e)));await p.goto('https://translated-settings.test/carillon-win-web/index.html');await p.waitForFunction(()=>!document.getElementById('blackout').disabled);
  await p.evaluate(async size=>{const db=await ChurchStore.open(ChurchStore.original),old=await ChurchStore.get(db,'profile','current')||{revision:0,plan:{songs:[],groups:[],rules:[],windows:[]}};await ChurchStore.write(db,['profile'],tx=>tx.objectStore('profile').put({revision:old.revision+1,plan:{...old.plan,name:'Translated layout sample',font:{family:'Arial',size},mail:{email_enabled:0,morning_time:''}}},'current'));db.close();const catalog=await ChurchStore.open('carillon-win-web-directory-v1',true);await ChurchStore.write(catalog,['settings'],tx=>tx.objectStore('settings').put({gateway_url:'https://translated-gateway.example.org',gateway_key:'synthetic-layout-connection-key-0123456789'},'emailConnection'));catalog.close();},size);
  await p.reload();await p.waitForFunction(()=>document.getElementById('heading').textContent==='Translated layout sample');
  for(const mode of size===14?['normal','fullscreen']:['normal']){
    if(mode==='fullscreen'){await p.locator('#pageHeader h1').click();await p.evaluate(()=>document.documentElement.requestFullscreen());}
    for(const scene of ['email-home','email-setup','email-recipients','email-sender','email-test','silencePanel','randomPanel','clockPanel','databasePanel','helpPanel']){
      const email=scene.startsWith('email-'),name=email?scene.slice(6):scene,panel=email?'reportsPanel':scene;
      await p.locator('nav [data-panel="'+panel+'"]').click();
      if(email&&name!=='home')await p.locator('[data-email-open="'+name+'"]').click();
      if(name==='sender'){await p.locator('#sender_owner_key').fill('synthetic-owner-key-for-layout-0123456789');await p.locator('#loadSenderConfig').click();await p.waitForFunction(()=>document.getElementById('sender_user').value==='example-account');}
      await p.evaluate(({panel,words,language})=>{
        document.documentElement.lang=language;const walker=document.createTreeWalker(document.querySelector('.dialog'),NodeFilter.SHOW_TEXT),nodes=[];
        while(walker.nextNode())nodes.push(walker.currentNode);
        for(const node of nodes){const parent=node.parentElement,original=node.textContent.trim();if(!original||parent.closest('font[data-layout-translation],.notranslate,[translate="no"],input,textarea,select,canvas,pre,script,style'))continue;const font=document.createElement('font');font.dataset.layoutTranslation=language;font.textContent=words[original]?.[language==='fr'?0:1]||node.textContent;node.replaceWith(font);}
      },{panel,words,language});
      const result=await p.locator('#'+panel).evaluate(e=>{
        const clipped=[...e.querySelectorAll('button,label,legend,summary,h3,h4,th')].filter(n=>n.getBoundingClientRect().width>0&&(n.scrollWidth>n.clientWidth+3||n.scrollHeight>n.clientHeight+3)).map(n=>n.id||n.textContent.trim());
        const font=document.querySelector('#reportsPanel')?.querySelector('label')||e;return {horizontal:e.scrollWidth-e.clientWidth,clipped,fontSize:parseFloat(getComputedStyle(font).fontSize)};
      });
      // Random music deliberately retains its internal table scroller on narrow windows.
      assert(result.horizontal<=3,language+' '+width+' '+scene+' panel overflow '+JSON.stringify(result));
      assert.deepEqual(result.clipped,[],language+' '+width+' '+scene+' text clipped');assert(result.fontSize>=size-0.1);
      await p.locator('#closePanel').click({trial:true});
      if(email){const action=name==='sender'?'#saveSenderConfig':name==='test'?'#testEmail':name==='setup'?'[data-email-save="setup"]':name==='recipients'?'[data-email-save="recipients"]':'#retryEmail';await p.locator(action).scrollIntoViewIfNeeded();await p.locator(action).click({trial:true});}
      if(evidence&&width===1280&&mode==='normal'){await fs.mkdir(evidence,{recursive:true});await p.locator('#'+panel).evaluate(e=>e.scrollTop=0);await p.locator('.dialog').screenshot({path:path.join(evidence,language+'-'+scene+'.png')});}
      await p.locator('#closePanel').click();
    }
    if(mode==='fullscreen')await p.evaluate(()=>document.exitFullscreen());
  }
  assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);await context.close();console.log('PASS translated settings '+language+' '+width+'x'+height+' font'+size+': all email pages and five settings panels, wrapping text and reachable actions'+(size===14?' normal/fullscreen.':'.'));
}}finally{await browser.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
