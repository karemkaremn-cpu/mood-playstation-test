import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test', metaKey = 'mood_ps_storage_meta_v1_test', dbName = 'mood_ps_persistence_v1_test';
const browser = await chromium.launch({headless:true}), context = await browser.newContext({serviceWorkers:'block'}), page = await context.newPage();
const errors=[]; page.on('pageerror',e=>errors.push(e.message));
const ready=()=>page.waitForFunction(()=>window.__MOOD_STORAGE_READY__===true,null,{timeout:15000});
const state=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),stateKey);
try {
 await page.goto(baseURL,{waitUntil:'domcontentloaded'}); await ready();
 const before=await state();
 await page.evaluate(async ({stateKey,metaKey,dbName})=>{
  const s=JSON.parse(localStorage.getItem(stateKey)), meta=JSON.parse(localStorage.getItem(metaKey)), d=s.workDate;
  s.history=[{id:'hist-refresh-1',kind:'session',workDate:d,startedAt:Date.now()-3600000,endedAt:Date.now(),totalMin:60,playTotal:100,drinksTotal:50,grand:150,paid:120,remaining:30,cashReceived:120,refunded:0,unitName:'P1',device:'PS4',segments:[]}];
  s.dailyClosures=[{id:'closure-stable-id',workDate:d,closedAt:Date.now()-1000,summary:{invoices:1,sessionsRev:100,playRev:100,drinksRev:0,grossReceived:80,refundsTotal:0,collected:80,remaining:20,expensesTotal:0,net:80}}];
  localStorage.setItem(stateKey,JSON.stringify(s));
  const m={...meta,revision:Number(meta.revision)+1,updatedAt:Date.now()}; localStorage.setItem(metaKey,JSON.stringify(m));
  const db=await new Promise((ok,no)=>{const r=indexedDB.open(dbName,1);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
  await new Promise((ok,no)=>{const tx=db.transaction('meta','readwrite');tx.objectStore('meta').put(m,'persistence');tx.oncomplete=ok;tx.onerror=()=>no(tx.error);tx.onabort=()=>no(tx.error)}); db.close();
 },{stateKey,metaKey,dbName});
 await page.reload({waitUntil:'domcontentloaded'}); await ready();
 await page.locator('#close-day-btn').click(); await page.locator('#cd-archive-btn').click(); await page.locator('#cd-confirm-go').click();
 await page.waitForFunction(({k,d})=>{try{const s=JSON.parse(localStorage.getItem(k));return s.workDate!==d&&s.dailyClosures?.length===1&&s.dailyClosures[0].summary.sessionsRev===150}catch{return false}},{k:stateKey,d:before.workDate},{timeout:10000});
 const after=await state(), c=after.dailyClosures[0];
 assert.equal(after.dailyClosures.length,1); assert.equal(c.id,'closure-stable-id');
 assert.deepEqual(c.summary,{invoices:1,sessionsRev:150,playRev:100,drinksRev:50,grossReceived:120,refundsTotal:0,collected:120,remaining:30,expensesTotal:0,net:120});
 console.log('PASS re-close refreshes the full daily snapshot without duplicating or replacing its identity');
 assert.deepEqual(errors,[]); console.log('PASS no uncaught browser errors');
} finally {await context.close();await browser.close();}
