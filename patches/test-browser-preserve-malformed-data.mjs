import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const baseURL=process.env.TEST_BASE_URL||'http://127.0.0.1:4173/mood-playstation-test/', stateKey='mood_ps_pro_v5_test', invKey='mood_ps_inv_v1_test', offersKey='mood_ps_offers_v1_test', metaKey='mood_ps_storage_meta_v1_test', dbName='mood_ps_persistence_v1_test';
const browser=await chromium.launch({headless:true}),context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const ready=()=>page.waitForFunction(()=>window.__MOOD_STORAGE_READY__===true,null,{timeout:15000});
const state=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),stateKey);
async function attemptSaveAndCheckUnchanged(rawKey,rawValue){
 await page.reload({waitUntil:'domcontentloaded'});await ready();
 await page.locator('#new-session-btn').click();await page.locator('#confirm-start-btn').waitFor({state:'visible'});
 await page.locator('#confirm-start-btn').click();
 await page.waitForFunction(()=>document.getElementById('toast-msg')?.textContent.includes('لم يتم بدء الجلسة'),null,{timeout:10000});
 assert.equal(await page.evaluate(k=>localStorage.getItem(k),rawKey),rawValue,'malformed original payload must remain untouched');
 assert.equal((await state()).sessions.length,0,'business save must be blocked while recovery is required');
 assert.ok(await page.evaluate(k=>localStorage.getItem(k+'_recovery_backup')!==null,rawKey),'a recovery copy must be preserved');
}
async function updateStateAndFence(){
 await page.evaluate(async ({stateKey,metaKey,dbName})=>{
  const raw=localStorage.getItem(stateKey),s=JSON.parse(raw),m=JSON.parse(localStorage.getItem(metaKey));
  s.dailyClosures=[{id:'broken-closure',workDate:'2026-02-30',closedAt:1,summary:{net:5}}];
  localStorage.setItem(stateKey,JSON.stringify(s));const n={...m,revision:Number(m.revision)+1,updatedAt:Date.now()};localStorage.setItem(metaKey,JSON.stringify(n));
  const db=await new Promise((ok,no)=>{const r=indexedDB.open(dbName,1);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
  await new Promise((ok,no)=>{const tx=db.transaction('meta','readwrite');tx.objectStore('meta').put(n,'persistence');tx.oncomplete=ok;tx.onerror=()=>no(tx.error);tx.onabort=()=>no(tx.error)});db.close();
 },{stateKey,metaKey,dbName});
}
try{
 await page.goto(baseURL,{waitUntil:'domcontentloaded'});await ready();
 const badInventory=JSON.stringify([{name:'water',qty:2,unitCost:5},{name:'broken',qty:-4,unitCost:5}]);
 await page.evaluate(({k,v})=>localStorage.setItem(k,v),{k:invKey,v:badInventory});
 await attemptSaveAndCheckUnchanged(invKey,badInventory);
 console.log('PASS malformed inventory is preserved and blocks all new business saves');
 await page.evaluate(k=>{localStorage.removeItem(k);localStorage.removeItem(k+'_recovery_backup')},invKey);
 const badOffers=JSON.stringify([{title:'valid offer'},{name:'broken offer'}]);
 await page.evaluate(({k,v})=>localStorage.setItem(k,v),{k:offersKey,v:badOffers});
 await attemptSaveAndCheckUnchanged(offersKey,badOffers);
 console.log('PASS malformed offers are preserved and block all new business saves');
 await page.evaluate(k=>{localStorage.removeItem(k);localStorage.removeItem(k+'_recovery_backup')},offersKey);
 await updateStateAndFence();
 const rawState=await page.evaluate(k=>localStorage.getItem(k),stateKey);
 await attemptSaveAndCheckUnchanged(stateKey,rawState);
 console.log('PASS malformed daily-closure record is not silently filtered and overwritten');
 assert.deepEqual(errors,[]);console.log('PASS no uncaught browser errors');
}finally{await context.close();await browser.close();}
