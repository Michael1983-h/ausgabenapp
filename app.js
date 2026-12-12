'use strict';
const KEY='jfpswn9vt1qpqox', REDIRECT='https://michael1983-h.github.io/ausgabenapp/', ROOT='/Ausgabenapp';
const $=id=>document.getElementById(id);
let token='', busy=false, saving=false, ready=false, selected='';
const icons=['🩺','📚','👕','🏪','🏋️','🎁','💇','🛒','🪴','💊','🧹','📦','🚗','✈️'];
const pendingKey='ausgaben_pending_v3';
const refreshKey='ausgaben_refresh_v3';
const status=t=>{$('status').textContent=t;};
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Vienna',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const euro=n=>new Intl.NumberFormat('de-AT',{style:'currency',currency:'EUR'}).format(n/100);
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function login(){
 const verifier=b64(crypto.getRandomValues(new Uint8Array(32))), state=b64(crypto.getRandomValues(new Uint8Array(24)));
 sessionStorage.setItem('db_pkce',JSON.stringify({verifier,state}));
 const challenge=b64(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier)));
 location.href='https://www.dropbox.com/oauth2/authorize?'+new URLSearchParams({client_id:KEY,response_type:'code',redirect_uri:REDIRECT,code_challenge:challenge,code_challenge_method:'S256',state,token_access_type:'offline',scope:'files.metadata.read files.content.read files.content.write'});
}
async function api(endpoint,args){
 const r=await fetch('https://api.dropboxapi.com/2/'+endpoint,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(args)});
 if(!r.ok)throw Error('Dropbox '+endpoint+': HTTP '+r.status);return r.json();
}
async function download(path){
 const r=await fetch('https://content.dropboxapi.com/2/files/download',{method:'POST',headers:{Authorization:'Bearer '+token,'Dropbox-API-Arg':JSON.stringify({path}).replace(/[\u007f-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))}});
 if(!r.ok)throw Error('Datei '+path+': HTTP '+r.status);return r.text();
}
function csv(s){
 s=s.replace(/^\uFEFF/,'');let rows=[],row=[],field='',quoted=false;
 for(let i=0;i<s.length;i++){let c=s[i];if(c==='"'){if(quoted&&s[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}else if(!quoted&&c===';'){row.push(field);field='';}else if(!quoted&&(c==='\n'||c==='\r')){if(c==='\r'&&s[i+1]==='\n')i++;row.push(field);if(row.some(Boolean))rows.push(row);row=[];field='';}else field+=c;}
 if(quoted)throw Error('Ungültige CSV');row.push(field);if(row.some(Boolean))rows.push(row);const h=rows.shift();if(!h)throw Error('Leere CSV');
 for(const k of ['ID','Datum','Kategorie','Betrag_EUR'])if(!h.includes(k))throw Error('CSV-Spalte fehlt: '+k);
 return rows.map(r=>{if(r.length!==h.length)throw Error('Ungültige CSV-Zeile');return Object.fromEntries(h.map((k,i)=>[k,r[i]]));});
}
async function refresh(){
 if(busy||saving||!token)return;busy=true;ready=false;$('gesamt').textContent='— €';$('ausgabenliste').replaceChildren();$('kategorien').replaceChildren();status('Dropbox wird gelesen …');
 try{
 const month=today().slice(0,7), year=month.slice(0,4);
 const cfg=JSON.parse(await download(ROOT+'/Ausgabenapp_Konfiguration.json'));
 if(!Array.isArray(cfg.kategorien)||cfg.kategorien.length!==14||new Set(cfg.kategorien).size!==14)throw Error('Konfiguration: 14 Kategorien erwartet');
 let rows=csv(await download(ROOT+'/Ausgaben_'+year+'.csv'));
 let page=await api('files/list_folder',{path:ROOT+'/Buchungen',recursive:false});
 for(;;){for(const f of page.entries)if(f['.tag']==='file'&&/\.csv$/i.test(f.name))rows.push(...csv(await download(f.path_lower)));if(!page.has_more)break;page=await api('files/list_folder/continue',{cursor:page.cursor});}
 const seen=new Map(), sums=new Map(cfg.kategorien.map(k=>[k,0]));
 for(const r of rows){if(!r.ID||!/^\d{4}-\d{2}-\d{2}$/.test(r.Datum))throw Error('Ungültige Buchungs-ID oder Datum');const sig=JSON.stringify([r.Datum,r.Kategorie,r.Betrag_EUR]);if(seen.has(r.ID)){if(seen.get(r.ID)!==sig)throw Error('Widersprüchliche Buchungs-ID');continue;}seen.set(r.ID,sig);if(!r.Datum.startsWith(month+'-'))continue;
 const amount=r.Betrag_EUR.trim().replace(',','.');if(!/^-?\d+(\.\d{1,2})?$/.test(amount)||!sums.has(r.Kategorie))throw Error('Ungültiger Betrag oder Kategorie');const cents=Math.round(Number(amount)*100);if(!Number.isSafeInteger(cents))throw Error('Ungültiger Betrag');sums.set(r.Kategorie,sums.get(r.Kategorie)+cents);}
 for(const [k,v] of sums){const b=document.createElement('button');const icon=document.createElement('span');icon.className='symbol';icon.textContent=icons[cfg.kategorien.indexOf(k)];b.append(icon,k);b.onclick=()=>openBooking(k);$('kategorien').append(b);const line=document.createElement('div');line.className='ausgabenzeile';const name=document.createElement('span'),value=document.createElement('strong');name.textContent=k;value.textContent=euro(v);line.append(name,value);$('ausgabenliste').append(line);}
 $('gesamt').textContent=euro([...sums.values()].reduce((a,b)=>a+b,0));ready=true;status('Dropbox verbunden');
 }catch(e){status('Lesefehler: '+e.message);$('gesamt').textContent='— €';$('ausgabenliste').replaceChildren();$('kategorien').replaceChildren();}finally{busy=false;}
}
$('gesamt').textContent='— €';$('monat').textContent=new Intl.DateTimeFormat('de-AT',{month:'long',year:'numeric',timeZone:'Europe/Vienna'}).format(new Date());
async function exchange(params){
 const r=await fetch('https://api.dropboxapi.com/oauth2/token',{method:'POST',body:new URLSearchParams({...params,client_id:KEY})});
 if(!r.ok)throw Error('Dropbox-Anmeldung: HTTP '+r.status);const data=await r.json();if(!data.access_token)throw Error('Kein Zugriffstoken');token=data.access_token;
 if(data.refresh_token && remember) localStorage.setItem(refreshKey,data.refresh_token);
 if(data.refresh_token) sessionStorage.setItem(refreshKey,data.refresh_token);
}
let remember=false;
const rememberBox=document.createElement('label');const check=document.createElement('input');check.type='checkbox';rememberBox.append(check,' Auf diesem privaten Gerät angemeldet bleiben');$('dropboxLogin').after(rememberBox);
function connected(){ $('dropboxLogin').hidden=true;rememberBox.hidden=true;$('dropboxRefresh').hidden=false;$('dropboxLogout').hidden=false; }
async function renew(){const rt=sessionStorage.getItem(refreshKey)||localStorage.getItem(refreshKey);if(rt)await exchange({grant_type:'refresh_token',refresh_token:rt});else if(!token)throw Error('Bitte erneut anmelden');}
async function reload(){if(busy||saving)return;try{await renew();await refresh();}catch(e){ready=false;$('gesamt').textContent='— €';$('kategorien').replaceChildren();$('ausgabenliste').replaceChildren();status(e.message);$('dropboxLogin').hidden=false;rememberBox.hidden=false;}}
function openBooking(k){if(busy||saving)return;if(localStorage.getItem(pendingKey)){recover();return;}if(!ready)return;selected=k;$('buchungsformular').reset();$('kategorie').textContent=k;$('datum').value=today();$('buchungsdialog').showModal();$('betrag').focus();}
const quote=v=>'"'+String(v).replace(/"/g,'""')+'"';
async function uploadPending(p){
 const r=await fetch('https://content.dropboxapi.com/2/files/upload',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/octet-stream','Dropbox-API-Arg':JSON.stringify({path:p.path,mode:'add',autorename:false,mute:true,strict_conflict:true})},body:new TextEncoder().encode(p.csv)});
 if(r.ok){const m=await r.json();if(m.path_lower!==p.path.toLowerCase())throw Error('Unerwarteter Speicherpfad');return;}
 if(r.status===409){if(await download(p.path)===p.csv)return;throw Error('Dateikonflikt – nicht überschrieben');}
 throw Error('Speichern: HTTP '+r.status);
}
async function recover(){if(saving||busy)return;const raw=localStorage.getItem(pendingKey);if(!raw)return;const p=JSON.parse(raw);if(!confirm('Offene Buchung '+p.id+' prüfen und gegebenenfalls erneut speichern?'))return;await save(p);}
async function save(p){if(saving||busy)return;saving=true;status('Buchung wird gespeichert …');try{await renew();await uploadPending(p);localStorage.removeItem(pendingKey);if($('buchungsdialog').open)$('buchungsdialog').close();alert('Buchung gespeichert: '+p.id);}catch(e){ready=false;status('Speicherung nicht bestätigt: '+e.message);alert('Speicherung nicht bestätigt. Bitte dieselbe offene Buchung erneut prüfen, keine neue anlegen.');}finally{saving=false;}if(!localStorage.getItem(pendingKey))await refresh();}
$('abbrechen').onclick=()=>$('buchungsdialog').close();
$('buchungsformular').addEventListener('submit',async e=>{e.preventDefault();if(saving||busy||!ready)return;if(localStorage.getItem(pendingKey)){await recover();return;}const a=$('betrag').value.trim().replace(',','.');const cents=Math.round(Number(a)*100), date=$('datum').value, note=$('beschreibung').value;if(!/^\d+(\.\d{1,2})?$/.test(a)||!Number.isSafeInteger(cents)||cents<=0||!/^\d{4}-\d{2}-\d{2}$/.test(date)){alert('Bitte Betrag und Datum prüfen.');return;}if(/^[\s]*[=+@-]/.test(note)){alert('Notiz darf nicht mit =, +, @ oder - beginnen.');return;}const id=crypto.randomUUID();const p={id,path:ROOT+'/Buchungen/Buchung_'+date+'_'+id+'.csv',csv:'ID;Datum;Person;Kategorie;Betrag_EUR;Typ;Notiz\r\n'+[id,date,'Nicht zugeordnet',selected,(cents/100).toFixed(2).replace('.',','),'Ausgabe',note].map(quote).join(';')+'\r\n'};try{localStorage.setItem(pendingKey,JSON.stringify(p));}catch(e){alert('Lokaler Buchungsschutz nicht verfügbar. Nichts gespeichert.');return;}await save(p);});
$('dropboxLogin').onclick=()=>{sessionStorage.setItem('ausgaben_remember',check.checked?'1':'0');login().catch(e=>status(e.message));};
$('dropboxRefresh').onclick=()=>localStorage.getItem(pendingKey)?recover():reload();
$('dropboxLogout').onclick=async()=>{if(saving||busy)return;try{if(token)await api('auth/token/revoke',null);}catch(e){alert('Dropbox-Widerruf nicht bestätigt. Lokale Anmeldung wird entfernt.');}sessionStorage.removeItem(refreshKey);localStorage.removeItem(refreshKey);token='';location.replace(REDIRECT);};
let lastVisible=Date.now();document.addEventListener('visibilitychange',()=>{if(!document.hidden&&token&&Date.now()-lastVisible>30000){lastVisible=Date.now();reload();}});
(async()=>{try{const p=new URLSearchParams(location.search);if(p.has('error')||p.has('code')){history.replaceState(null,'',REDIRECT);const saved=JSON.parse(sessionStorage.getItem('db_pkce')||'null');sessionStorage.removeItem('db_pkce');remember=sessionStorage.getItem('ausgaben_remember')==='1';sessionStorage.removeItem('ausgaben_remember');if(p.has('error')||!saved||saved.state!==p.get('state'))throw Error('Anmeldung fehlgeschlagen. Bitte erneut verbinden.');await exchange({code:p.get('code'),grant_type:'authorization_code',redirect_uri:REDIRECT,code_verifier:saved.verifier});}else{if(!sessionStorage.getItem(refreshKey)&&!localStorage.getItem(refreshKey))return;await renew();}connected();await refresh();if(localStorage.getItem(pendingKey))await recover();}catch(e){status(e.message);}})();
