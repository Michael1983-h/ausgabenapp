'use strict';
const KEY='jfpswn9vt1qpqox', REDIRECT='https://michael1983-h.github.io/ausgabenapp/', ROOT='/Ausgabenapp';
const $=id=>document.getElementById(id);
let token='', busy=false;
const status=t=>{$('status').textContent=t;};
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Vienna',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const euro=n=>new Intl.NumberFormat('de-AT',{style:'currency',currency:'EUR'}).format(n/100);
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function login(){
 const verifier=b64(crypto.getRandomValues(new Uint8Array(32))), state=b64(crypto.getRandomValues(new Uint8Array(24)));
 sessionStorage.setItem('db_pkce',JSON.stringify({verifier,state}));
 const challenge=b64(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier)));
 location.href='https://www.dropbox.com/oauth2/authorize?'+new URLSearchParams({client_id:KEY,response_type:'code',redirect_uri:REDIRECT,code_challenge:challenge,code_challenge_method:'S256',state,token_access_type:'online',scope:'files.metadata.read files.content.read'});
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
 if(busy||!token)return;busy=true;$('gesamt').textContent='— €';$('ausgabenliste').replaceChildren();$('kategorien').replaceChildren();status('Dropbox wird gelesen …');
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
 for(const [k,v] of sums){const b=document.createElement('button');b.textContent=k;b.disabled=true;$('kategorien').append(b);const line=document.createElement('div');line.className='ausgabenzeile';const name=document.createElement('span'),value=document.createElement('strong');name.textContent=k;value.textContent=euro(v);line.append(name,value);$('ausgabenliste').append(line);}
 $('gesamt').textContent=euro([...sums.values()].reduce((a,b)=>a+b,0));status('Dropbox verbunden – nur Lesen');
 }catch(e){status('Lesefehler: '+e.message);$('gesamt').textContent='— €';$('ausgabenliste').replaceChildren();$('kategorien').replaceChildren();}finally{busy=false;}
}
$('monat').textContent=new Intl.DateTimeFormat('de-AT',{month:'long',year:'numeric',timeZone:'Europe/Vienna'}).format(new Date());
$('dropboxLogin').onclick=()=>login().catch(e=>status(e.message));$('dropboxRefresh').onclick=refresh;$('dropboxLogout').onclick=()=>{token='';location.replace(REDIRECT);};
$('buchungsformular').addEventListener('submit',e=>e.preventDefault());
(async()=>{try{const p=new URLSearchParams(location.search);if(p.has('error'))throw Error('Dropbox-Anmeldung abgebrochen oder fehlgeschlagen');if(!p.has('code'))return;const saved=JSON.parse(sessionStorage.getItem('db_pkce')||'null');sessionStorage.removeItem('db_pkce');history.replaceState(null,'',REDIRECT);if(!saved||saved.state!==p.get('state'))throw Error('Anmeldung ungültig. Bitte erneut verbinden.');const r=await fetch('https://api.dropboxapi.com/oauth2/token',{method:'POST',body:new URLSearchParams({code:p.get('code'),grant_type:'authorization_code',client_id:KEY,redirect_uri:REDIRECT,code_verifier:saved.verifier})});if(!r.ok)throw Error('Anmeldung: HTTP '+r.status);token=(await r.json()).access_token;if(!token)throw Error('Kein Zugriffstoken');$('dropboxLogin').hidden=true;$('dropboxRefresh').hidden=false;$('dropboxLogout').hidden=false;await refresh();}catch(e){status(e.message);}})();
