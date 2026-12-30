'use strict';

const KEY = 'jfpswn9vt1qpqox';
const REDIRECT = 'https://michael1983-h.github.io/ausgabenapp/';
const ROOT = '/Ausgabenapp';
const refreshKey = 'ausgaben_refresh_v3'; // Bestehende Anmeldung beibehalten.
const pendingKey = 'ausgaben_pending_v3'; // Offene Buchung aus V3 beibehalten.
const cacheKey = 'ausgaben_summary_v4';
const SYNC_MS = 60_000;
const $ = id => document.getElementById(id);
const symbols = new Map([
    ['Ärzte', '🩺'], ['Ausbildung/Bücher', '📚'], ['Bekleidung', '👕'],
    ['EbbeundMut', '🏪'], ['Entertainment & Sport', '🏋️'], ['Geschenke', '🎁'],
    ['Kosmetik/Friseur', '💇'], ['Lebensmittel/…', '🛒'], ['Möbel/Garten/…', '🪴'],
    ['Nahrungsergänzung', '💊'], ['Reinigungskraft', '🧹'], ['Sonstiges', '📦'],
    ['Transport', '🚗'], ['Urlaub', '✈️']
]);
let token = '', expiresAt = 0, snapshot = null, selected = '', syncPromise = null;
let saving = false, recovering = false, signingIn = false, signingOut = false;
let remember = false, started = false, lastAttempt = 0, authContext = '';
const status = text => { $('status').textContent = text; };
$('status').setAttribute('role', 'status');
const today = () => new Intl.DateTimeFormat('sv-SE', {
    timeZone:'Europe/Vienna', year:'numeric', month:'2-digit', day:'2-digit'
}).format(new Date());
const monthNow = () => today().slice(0,7);
const euro = n => new Intl.NumberFormat('de-AT', {
    style:'currency', currency:'EUR'
}).format(n/100);
const stamp = t => new Intl.DateTimeFormat('de-AT', {
    timeZone:'Europe/Vienna', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'
}).format(new Date(t));
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)))
    .replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const digest = async text => b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const getRefresh = () => sessionStorage.getItem(refreshKey) || localStorage.getItem(refreshKey);
const persistent = () => !!getRefresh() && getRefresh() === localStorage.getItem(refreshKey);
const clearCache = () => {
    sessionStorage.removeItem(cacheKey);
    localStorage.removeItem(cacheKey);
};
function showMonth() {
    const m = monthNow();
    $('monat').textContent = new Intl.DateTimeFormat('de-AT', {
        month:'long', year:'numeric', timeZone:'Europe/Vienna'
    }).format(new Date(m+'-15T12:00:00Z'));
}
function validSnapshot(s) {
    return s && s.month === monthNow() && s.context === authContext &&
        Number.isFinite(s.at) && s.at > 0 && s.at <= Date.now() + 120000 &&
        Array.isArray(s.sums) && s.sums.length === 14 &&
        s.sums.every(p => Array.isArray(p) && p.length === 2 &&
            typeof p[0] === 'string' && p[0].length > 0 && Number.isSafeInteger(p[1])) &&
        new Set(s.sums.map(p => p[0])).size === 14 &&
        Number.isSafeInteger(s.sums.reduce((a,p)=>a+p[1],0));
}
function render() {
    showMonth();
    const grid = $('kategorien'), list = $('ausgabenliste');
    grid.replaceChildren();
    list.replaceChildren();
    if (!validSnapshot(snapshot)) {
        snapshot = null;
        $('gesamt').textContent = '— €';
        return;
    }
    $('gesamt').textContent = euro(snapshot.sums.reduce((a,p)=>a+p[1],0))+(snapshot.partial?' *':'');
    for (const [name,value] of snapshot.sums) {
        const button = document.createElement('button');
        button.type = 'button';
        const icon = document.createElement('span');
        icon.className = 'symbol';
        icon.textContent = symbols.get(name) || '•';
        button.append(icon,name);
        button.onclick = () => openBooking(name);
        grid.append(button);
        const line = document.createElement('div');
        line.className = 'ausgabenzeile';
        const label = document.createElement('span'), amount = document.createElement('strong');
        label.textContent = name;
        amount.textContent = euro(value);
        line.append(label,amount);
        list.append(line);
    }
}
function lastStand() {
    if(!validSnapshot(snapshot))return '';
    const note=snapshot.partial?' · * Nur Einzelbuchungen (Jahresdatei fehlt; Anfangsbestand nicht bestätigt)':'';
    return note+' · Letzter bestätigter Abruf: '+stamp(snapshot.at);
}
function setSyncStatus(message) {
    status(message+lastStand());
}
async function loadCache() {
    const rt = getRefresh();
    if (!rt) return;
    authContext = await digest(rt);
    try {
        const source = persistent() ? localStorage : sessionStorage;
        const s = JSON.parse(source.getItem(cacheKey) || 'null');
        if (validSnapshot(s)) snapshot = s;
    } catch { /* Kein brauchbarer Zwischenspeicher; Dropbox erneut lesen. */ }
    render();
    setSyncStatus('Synchronisierung startet …');
}
function storeCache(s) {
    try {
        (persistent() ? localStorage : sessionStorage).setItem(cacheKey,JSON.stringify(s));
    } catch { /* Live-Synchronisierung funktioniert auch ohne Cache. */ }
}

async function login() {
    if (signingIn || signingOut || saving || syncPromise) return;
    signingIn = true;
    try {
        sessionStorage.setItem('ausgaben_remember', check.checked ? '1' : '0');
        const verifier = b64(crypto.getRandomValues(new Uint8Array(32)));
        const state = b64(crypto.getRandomValues(new Uint8Array(24)));
        sessionStorage.setItem('db_pkce', JSON.stringify({verifier,state}));
        const challenge = await digest(verifier);
        location.href = 'https://www.dropbox.com/oauth2/authorize?'+new URLSearchParams({
            client_id:KEY, response_type:'code', redirect_uri:REDIRECT,
            code_challenge:challenge, code_challenge_method:'S256', state,
            token_access_type:'offline',
            scope:'files.metadata.read files.content.read files.content.write'
        });
    } catch(e) {
        signingIn = false;
        setSyncStatus('Anmeldung fehlgeschlagen: '+e.message);
    }
}
async function exchange(params) {
    const r = await request('https://api.dropboxapi.com/oauth2/token', {
        method:'POST', body:new URLSearchParams({...params,client_id:KEY})
    });
    if (!r.ok) {
        const error = Error('Dropbox-Anmeldung: HTTP '+r.status);
        error.auth = r.status === 400 || r.status === 401;
        throw error;
    }
    const data = await r.json();
    if (!data.access_token) throw Error('Kein Zugriffstoken');
    token = data.access_token;
    expiresAt = Date.now() + (Number(data.expires_in) || 300)*1000;
    if (data.refresh_token) {
        sessionStorage.setItem(refreshKey,data.refresh_token);
        if (remember) localStorage.setItem(refreshKey,data.refresh_token);
        else localStorage.removeItem(refreshKey);
        authContext = await digest(data.refresh_token);
    }
}
async function renew(force=false) {
    if (!force && token && Date.now()+60000 < expiresAt) return;
    const rt = getRefresh();
    if (rt) await exchange({grant_type:'refresh_token',refresh_token:rt});
    else if (!token || force || Date.now() >= expiresAt) {
        const e = Error('Bitte erneut anmelden'); e.auth = true; throw e;
    }
}
async function request(url, options) {
    const controller = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),30000);
    try { return await fetch(url,{...options,signal:controller.signal,cache:'no-store'}); }
    finally { clearTimeout(timeout); }
}
async function responseError(r, context) {
    const e = Error(context+': HTTP '+r.status);
    e.http = r.status;
    e.auth = r.status===401;
    try { e.details = await r.json(); } catch {}
    return e;
}
async function api(endpoint,args) {
    const r = await request('https://api.dropboxapi.com/2/'+endpoint,{
        method:'POST', headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body: JSON.stringify(args)
    });
    if (!r.ok) throw await responseError(r,'Dropbox '+endpoint);
    return endpoint==='auth/token/revoke' ? null : r.json();
}
const asciiArg = obj => JSON.stringify(obj).replace(/[\u007f-\uffff]/g,c=>
    '\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
async function download(path) {
    const r = await request('https://content.dropboxapi.com/2/files/download',{
        method:'POST',headers:{Authorization:'Bearer '+token,'Dropbox-API-Arg':asciiArg({path})}
    });
    if (!r.ok) throw await responseError(r,'Datei '+path);
    return r.text();
}
async function listFolder(path) {
    let page = await api('files/list_folder',{path,recursive:false});
    const files = [...page.entries];
    while (page.has_more) {
        page = await api('files/list_folder/continue',{cursor:page.cursor});
        files.push(...page.entries);
    }
    return files;
}
function csv(s) {
    s=s.replace(/^\uFEFF/,''); let rows=[],row=[],field='',quoted=false;
    for(let i=0;i<s.length;i++){
        const c=s[i];
        if(c==='"'){
            if(quoted && s[i+1]==='"'){field+='"';i++;}else quoted=!quoted;
        }else if(!quoted && c===';'){row.push(field);field='';}
        else if(!quoted && (c==='\n'||c==='\r')){
            if(c==='\r'&&s[i+1]==='\n')i++;
            row.push(field);if(row.some(Boolean))rows.push(row);row=[];field='';
        }else field+=c;
    }
    if(quoted)throw Error('Ungültige CSV');
    row.push(field);if(row.some(Boolean))rows.push(row);
    const h=rows.shift();if(!h)throw Error('Leere CSV');
    for(const k of ['ID','Datum','Kategorie','Betrag_EUR'])if(!h.includes(k))throw Error('CSV-Spalte fehlt: '+k);
    return rows.map(r=>{
        if(r.length!==h.length)throw Error('Ungültige CSV-Zeile');
        return Object.fromEntries(h.map((k,i)=>[k,r[i]]));
    });
}
function amountCents(text) {
    const a=String(text).trim().replace(',','.');
    if(!/^-?\d+(\.\d{1,2})?$/.test(a))throw Error('Ungültiger Betrag');
    const n=Math.round(Number(a)*100);
    if(!Number.isSafeInteger(n))throw Error('Ungültiger Betrag');
    return n;
}
function summarize(rows,categories,month) {
    const seen=new Map(), sums=new Map(categories.map(k=>[k,0]));
    for(const r of rows){
        if(!r.ID || !/^\d{4}-\d{2}-\d{2}$/.test(r.Datum))throw Error('Ungültige Buchungs-ID oder Datum');
        const cents=amountCents(r.Betrag_EUR);
        const sig=JSON.stringify([r.Datum,r.Kategorie,cents]);
        if(seen.has(r.ID)){
            if(seen.get(r.ID)!==sig)throw Error('Widersprüchliche Buchungs-ID');
            continue;
        }
        seen.set(r.ID,sig);
        if(!r.Datum.startsWith(month+'-'))continue;
        if(!sums.has(r.Kategorie))throw Error('Unbekannte Kategorie: '+r.Kategorie);
        const sum=sums.get(r.Kategorie)+cents;
        if(!Number.isSafeInteger(sum))throw Error('Ungültige Kategoriesumme');
        sums.set(r.Kategorie,sum);
    }
    return [...sums];
}
async function readSnapshot() {
    const month=monthNow(), year=month.slice(0,4);
    // Parallel statt nacheinander; jede relevante Datei weiterhin live lesen.
    const [raw, annual, listing] = await Promise.all([
        download(ROOT+'/Ausgabenapp_Konfiguration.json'),
        download(ROOT+'/Ausgaben_'+year+'.csv').then(text=>({text,partial:false})).catch(e=>{
            if(notFound(e))return {text:null,partial:true};throw e;
        }),
        listFolder(ROOT+'/Buchungen')
    ]);
    const cfg=JSON.parse(raw);
    if(!Array.isArray(cfg.kategorien)||cfg.kategorien.length!==14||
       new Set(cfg.kategorien).size!==14||cfg.kategorien.some(k=>typeof k!=='string'||!k))
        throw Error('Konfiguration: 14 eindeutige Kategorien erwartet');
    let rows=annual.partial?[]:csv(annual.text);
    const files=listing.filter(f=>f['.tag']==='file'&&/\.csv$/i.test(f.name));
    for(let i=0;i<files.length;i+=5) {
        const batch=await Promise.all(files.slice(i,i+5).map(f=>download(f.path_lower).then(csv)));
        for(const entries of batch) rows.push(...entries);
    }
    if(month!==monthNow())throw Error('Monatswechsel – bitte erneut synchronisieren');
    const result={month,context:authContext,at:Date.now(),partial:annual.partial,sums:summarize(rows,cfg.kategorien,month)};
    // Ohne Refresh-Token ist nur eine Sitzung möglich; kein persistenter Cache.
    if(!validSnapshot(result))throw Error('Ungültige Monatsübersicht');
    return result;
}
function connected() {
    $('dropboxLogin').hidden=true;rememberBox.hidden=true;
    $('dropboxRefresh').hidden=false;$('dropboxLogout').hidden=false;
}
function offerLogin() {
    $('dropboxLogin').hidden=false;rememberBox.hidden=false;
}
function sync() {
    if(syncPromise)return syncPromise;
    if(saving||signingOut||signingIn||!started)return Promise.resolve(false);
    if(!getRefresh()&&!token)return Promise.resolve(false);
    lastAttempt=Date.now();
    // Bei Monatswechsel niemals die Summe des Vormonats anzeigen.
    if(!validSnapshot(snapshot))render();
    setSyncStatus('Synchronisiere mit Dropbox …');
    syncPromise=(async()=>{
        try {
            await renew();
            let next;
            try { next=await readSnapshot(); }
            catch(e){if(!e.auth)throw e;await renew(true);next=await readSnapshot();}
            snapshot=next;connected();render();storeCache(next);
            setSyncStatus('Dropbox synchronisiert'+(pending()?' · Offene Buchung prüfen':''));
            return true;
        } catch(e) {
            if(e.auth){token='';expiresAt=0;offerLogin();}
            setSyncStatus('Synchronisierung fehlgeschlagen: '+(e.name==='AbortError'?'Zeitüberschreitung':e.message));
            return false;
        } finally {syncPromise=null;}
    })();
    return syncPromise;
}

const rememberBox=document.createElement('label');
const check=document.createElement('input');check.type='checkbox';
rememberBox.append(check,' Auf diesem privaten Gerät angemeldet bleiben');
$('dropboxLogin').after(rememberBox);
$('gesamt').textContent='— €';showMonth();
$('dropboxLogin').onclick=login;
$('betrag').setAttribute('inputmode','text');
const quote=v=>'"'+String(v).replace(/"/g,'""')+'"';
function pending() { return JSON.parse(localStorage.getItem(pendingKey)||'null'); }
function openBooking(k) {
    if(saving||recovering||signingOut||signingIn)return;
    if(pending()){recover();return;}
    if(!validSnapshot(snapshot))return;
    if(!getRefresh()&&!token){alert('Bitte zuerst Dropbox verbinden.');return;}
    selected=k;$('buchungsformular').reset();$('kategorie').textContent=k;
    $('datum').value=today();$('buchungsdialog').showModal();$('betrag').focus();
}
function setFormBusy(value) {
    const btn=$('buchungsformular').querySelector('button[type="submit"]');
    if(btn){btn.disabled=value;btn.textContent=value?'Speichert …':'Speichern';}
    $('abbrechen').disabled=value;
}
function notFound(e) {
    return e.http===409 && e.details?.error?.['.tag']==='path' &&
        e.details?.error?.path?.['.tag']==='not_found';
}
async function checkExisting(p) {
    try {
        if(await download(p.path)===p.csv)return true;
        throw Error('Dateikonflikt – nicht überschrieben');
    }catch(e){if(notFound(e))return false;throw e;}
}
async function uploadPending(p) {
    const r=await request('https://content.dropboxapi.com/2/files/upload',{
        method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/octet-stream',
            'Dropbox-API-Arg':asciiArg({path:p.path,mode:'add',autorename:false,mute:true,strict_conflict:true})},
        body:new TextEncoder().encode(p.csv)
    });
    if(r.ok){
        const m=await r.json();
        if(m.path_lower!==p.path.toLowerCase())throw Error('Unerwarteter Speicherpfad');
        return;
    }
    if(r.status===409 && await checkExisting(p))return;
    throw await responseError(r,'Speichern');
}
async function save(p,isRecovery=false) {
    if(saving||signingOut)return;
    saving=true;setFormBusy(true);
    let confirmed=false;
    try{
        // Synchronisierung darf beim Eingeben laufen; vor dem Upload warten.
        if(syncPromise)await syncPromise;
        setSyncStatus('Buchung wird gespeichert …');
        await renew();
        if(!isRecovery||!(await checkExisting(p)))await uploadPending(p);
        confirmed=true;
        localStorage.removeItem(pendingKey);
        if($('buchungsdialog').open)$('buchungsdialog').close();
        setSyncStatus('Buchung in Dropbox gespeichert; aktualisiere …');
    }catch(e){
        setSyncStatus('Speicherung nicht bestätigt: '+e.message);
        alert('Speicherung nicht bestätigt. Bitte über Aktualisieren dieselbe offene Buchung prüfen; nicht erneut erfassen.');
    }finally{saving=false;setFormBusy(false);}
    if(confirmed){await sync();status('Buchung in Dropbox gespeichert · '+$('status').textContent);}
}
async function recover() {
    if(saving||recovering||signingOut)return;
    const p=pending();if(!p)return;
    // Eine offene Datei immer zuerst in Dropbox prüfen.
    if(!confirm('Offene Buchung prüfen und, falls noch nicht vorhanden, mit gleicher ID speichern?'))return;
    recovering=true;
    try{await save(p,true);}finally{recovering=false;}
}
$('abbrechen').onclick=()=>$('buchungsdialog').close();
$('buchungsdialog').addEventListener('cancel',e=>{if(saving)e.preventDefault();});
$('buchungsformular').addEventListener('submit',async e=>{
    e.preventDefault();
    if(saving||recovering||signingOut)return;
    if(pending()){await recover();return;}
    if(!validSnapshot(snapshot)||!snapshot.sums.some(p=>p[0]===selected)){
        alert('Bitte die Kategorie nach der nächsten Synchronisierung erneut auswählen.');return;
    }
    let cents;
    try{cents=amountCents($('betrag').value);}catch{alert('Bitte einen gültigen Betrag eingeben.');return;}
    const date=$('datum').value,note=$('beschreibung').value;
    if(cents===0||!/^\d{4}-\d{2}-\d{2}$/.test(date)){alert('Bitte Betrag und Datum prüfen.');return;}
    if(/^\s*[=+@-]/.test(note)){alert('Notiz darf nicht mit =, +, @ oder - beginnen.');return;}
    const id=crypto.randomUUID();
    const p={id,path:ROOT+'/Buchungen/Buchung_'+date+'_'+id+'.csv',
        csv:'ID;Datum;Person;Kategorie;Betrag_EUR;Typ;Notiz\r\n'+
            [id,date,'Nicht zugeordnet',selected,(cents/100).toFixed(2).replace('.',','),'Ausgabe',note].map(quote).join(';')+'\r\n'};
    try{localStorage.setItem(pendingKey,JSON.stringify(p));}
    catch{alert('Lokaler Buchungsschutz nicht verfügbar. Nichts gespeichert.');return;}
    await save(p);
});
$('dropboxRefresh').onclick=()=>pending()?recover():sync();
$('dropboxLogout').onclick=async()=>{
    if(saving||recovering||signingOut)return;
    if(pending()){alert('Bitte zuerst die offene Buchung prüfen.');return;}
    signingOut=true;
    if(syncPromise)await syncPromise;
    try{if(token)await api('auth/token/revoke',null);}catch{}
    sessionStorage.removeItem(refreshKey);localStorage.removeItem(refreshKey);
    clearCache();token='';expiresAt=0;snapshot=null;authContext='';render();
    location.replace(REDIRECT);
};
function foreground() {
    if(!started||document.hidden||signingIn||signingOut||(!getRefresh()&&!token))return;
    if(!validSnapshot(snapshot))render();
    sync();
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)foreground();});
window.addEventListener('pageshow',e=>{if(e.persisted)foreground();});
window.addEventListener('online',foreground);
window.addEventListener('offline',()=>{setSyncStatus('Offline – kein aktueller Dropbox-Abruf');});
setInterval(()=>{
    if(!document.hidden && Date.now()-lastAttempt>=SYNC_MS-1000)foreground();
},5000);
window.addEventListener('storage',e=>{
    if(e.key===refreshKey && e.oldValue!==e.newValue){
        // Bei einer Kontoänderung in einem anderen Tab keine alten Zahlen anzeigen.
        sessionStorage.removeItem(refreshKey);sessionStorage.removeItem(cacheKey);
        token='';expiresAt=0;snapshot=null;authContext='';
        location.replace(REDIRECT);
    }
});
(async()=>{
    try{
        const p=new URLSearchParams(location.search);
        if(p.has('error')||p.has('code')){
            history.replaceState(null,'',REDIRECT);
            const saved=JSON.parse(sessionStorage.getItem('db_pkce')||'null');
            sessionStorage.removeItem('db_pkce');
            remember=sessionStorage.getItem('ausgaben_remember')==='1';
            sessionStorage.removeItem('ausgaben_remember');
            if(p.has('error')||!saved||saved.state!==p.get('state'))throw Error('Anmeldung fehlgeschlagen. Bitte erneut verbinden.');
            clearCache();
            sessionStorage.removeItem(refreshKey);localStorage.removeItem(refreshKey);
            setSyncStatus('Dropbox-Anmeldung …');
            await exchange({code:p.get('code'),grant_type:'authorization_code',
                redirect_uri:REDIRECT,code_verifier:saved.verifier});
        }else{
            if(!getRefresh()) {clearCache();return;}
            await loadCache();
        }
        connected();started=true;
        await sync();
        if(pending())await recover();
    }catch(e){offerLogin();setSyncStatus('Dropbox: '+e.message);}
})();
