import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const baseURL=process.env.TEST_BASE_URL||'http://127.0.0.1:4173/mood-playstation-test/', key='mood_ps_pro_v5_test', metaKey='mood_ps_storage_meta_v1_test', dbName='mood_ps_persistence_v1_test';
const browser=await chromium.launch({headless:true}),context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const ready=()=>page.waitForFunction(()=>window.__MOOD_STORAGE_READY__===true,null,{timeout:15000});
const state=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
async function seed(){
 await page.evaluate(async ({key,metaKey,dbName})=>{
  const s=JSON.parse(localStorage.getItem(key)),m=JSON.parse(localStorage.getItem(metaKey)),d=s.workDate,now=Date.now();
  s.history=[
   {id:101,kind:'session',sessionNo:1,workDate:d,unitName:'P1',device:'PS4',startedAt:now-7200000,endedAt:now-3600000,totalMin:60,playTotal:100,drinksTotal:50,grand:150,paid:120,cashReceived:120,remaining:30,refunded:0,segments:[]},
   {id:102,kind:'session',sessionNo:2,workDate:d,unitName:'P2',device:'PS5',startedAt:now-3600000,endedAt:now,totalMin:60,playTotal:80,drinksTotal:0,grand:80,paid:80,cashReceived:80,remaining:0,refunded:0,segments:[]}
  ];
  s.dailyClosures=[{id:'closure-history-test',workDate:d,closedAt:now,summary:{invoices:2,sessionsRev:230,playRev:180,drinksRev:50,grossReceived:200,refundsTotal:0,collected:200,remaining:30,expensesTotal:0,net:200}}];
  localStorage.setItem(key,JSON.stringify(s));const next={...m,revision:Number(m.revision)+1,updatedAt:Date.now()};localStorage.setItem(metaKey,JSON.stringify(next));
  const db=await new Promise((ok,no)=>{const r=indexedDB.open(dbName,1);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
  await new Promise((ok,no)=>{const tx=db.transaction('meta','readwrite');tx.objectStore('meta').put(next,'persistence');tx.oncomplete=ok;tx.onerror=()=>no(tx.error);tx.onabort=()=>no(tx.error)});db.close();
 },{key,metaKey,dbName});
}
try{
 await page.goto(baseURL,{waitUntil:'domcontentloaded'});await ready();await seed();await page.reload({waitUntil:'domcontentloaded'});await ready();
 const first=page.locator('[data-hid="101"]');
 await first.waitFor({state:'visible'});
 assert.ok((await first.locator('.hc-date').innerText()).trim().length>0,'ended session must display its date');
 await first.locator('[data-toggle-hist="101"]').click();
 await first.locator('[data-delete-history="101"]').waitFor({state:'visible'});
 await first.locator('[data-delete-history="101"]').click();
 await first.locator('[data-confirm-delete-history="101"]').waitFor({state:'visible'});
 const before=await state();
 await page.evaluate(k=>{window.__origSet=Storage.prototype.setItem;Storage.prototype.setItem=function(n,v){if(n===k)throw new DOMException('quota','QuotaExceededError');return window.__origSet.call(this,n,v)}},key);
 await first.locator('[data-confirm-delete-history="101"]').click();
 await page.waitForFunction(()=>document.getElementById('toast-msg')?.textContent.includes('تعذر حفظ حذف الجلسة'));
 let after=await state();assert.equal(after.history.length,2);assert.equal(after.dailyClosures[0].summary.sessionsRev,230);
 await page.evaluate(()=>{Storage.prototype.setItem=window.__origSet;delete window.__origSet});
 await page.locator('[data-delete-history="101"]').click();
 await page.locator('[data-confirm-delete-history="101"]').click();
 await page.waitForFunction(k=>{try{return JSON.parse(localStorage.getItem(k)).history.length===1}catch{return false}},key,{timeout:10000});
 after=await state();assert.equal(after.history[0].id,102);assert.equal(after.dailyClosures.length,1);assert.equal(after.dailyClosures[0].id,'closure-history-test');assert.equal(after.dailyClosures[0].summary.sessionsRev,80);assert.equal(after.dailyClosures[0].summary.invoices,1);
 console.log('PASS history shows the ended-session date; deleting one record updates only its matching closed-day snapshot');
 await page.locator('#undo-btn').click();
 await page.waitForFunction(k=>{try{return JSON.parse(localStorage.getItem(k)).history.length===2}catch{return false}},key,{timeout:10000});
 after=await state();assert.deepEqual(after.history.map(x=>x.id).sort(),[101,102]);assert.equal(after.dailyClosures[0].summary.sessionsRev,230);
 console.log('PASS deletion is undoable and restores the original history and closure totals');
 assert.deepEqual(errors,[]);console.log('PASS no uncaught browser errors');
}finally{await context.close();await browser.close();}
