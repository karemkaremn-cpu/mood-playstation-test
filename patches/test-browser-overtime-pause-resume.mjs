import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const baseURL=process.env.TEST_BASE_URL||'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey='mood_ps_pro_v5_test',metaKey='mood_ps_storage_meta_v1_test',dbName='mood_ps_persistence_v1_test';
const browser=await chromium.launch({headless:true}),context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));
async function ready(){await page.waitForFunction(()=>window.__MOOD_STORAGE_READY__===true,null,{timeout:15000});}
async function state(){return page.evaluate(k=>JSON.parse(localStorage.getItem(k)),stateKey);}
async function age(id,mins){await page.evaluate(async({stateKey,metaKey,dbName,id,mins})=>{
 const d=JSON.parse(localStorage.getItem(stateKey)),s=d.sessions.find(x=>String(x.id)===String(id));if(!s)throw Error('session missing');
 const now=Date.now();s.segments[0].from=now-mins*60000;s.segments[0].to=null;s.alerted=false;s.overtimePausedAt=null;s.overtimePausedTotalMs=0;s.overtimeStoppedAt=null;localStorage.setItem(stateKey,JSON.stringify(d));
 const m=JSON.parse(localStorage.getItem(metaKey)),n={...m,revision:Number(m.revision)+1,updatedAt:now};localStorage.setItem(metaKey,JSON.stringify(n));
 const db=await new Promise((ok,no)=>{const r=indexedDB.open(dbName,1);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
 await new Promise((ok,no)=>{const tx=db.transaction('meta','readwrite');tx.objectStore('meta').put(n,'persistence');tx.oncomplete=ok;tx.onerror=()=>no(tx.error);tx.onabort=()=>no(tx.error||Error('revision fence failed'))});db.close();
},{stateKey,metaKey,dbName,id,mins});}
try{
 await page.goto(baseURL,{waitUntil:'domcontentloaded'});await ready();
 await page.locator('#new-session-btn').click();await page.locator('#confirm-start-btn').waitFor({state:'visible'});await page.locator('#confirm-start-btn').click();
 await page.waitForFunction(k=>JSON.parse(localStorage.getItem(k)).sessions.length===1,stateKey,{timeout:10000});
 let s=(await state()).sessions[0];await age(s.id,Number(s.planned)+8);await page.reload({waitUntil:'domcontentloaded'});await ready();
 let card=page.locator('[data-sid="'+s.id+'"]'),strip=card.locator('[data-r="ot-strip"]'),toggle=strip.locator('[data-toggle-overtime-pause]');
 await toggle.waitFor({state:'visible',timeout:5000});
 assert.equal(await toggle.innerText(),'إيقاف مؤقت');
 const before=await strip.locator('[data-r="ot-time"]').innerText();
 await toggle.click();await page.waitForFunction(({k,id})=>Boolean(JSON.parse(localStorage.getItem(k)).sessions.find(x=>String(x.id)===String(id))?.overtimePausedAt),{k:stateKey,id:s.id});
 assert.equal(await toggle.innerText(),'استكمال');
 const frozenTime=await strip.locator('[data-r="ot-time"]').innerText(),frozenCost=await strip.locator('[data-r="ot-cost"]').innerText();
 await page.waitForTimeout(1800);
 assert.equal(await strip.locator('[data-r="ot-time"]').innerText(),frozenTime);
 assert.equal(await strip.locator('[data-r="ot-cost"]').innerText(),frozenCost);
 await page.reload({waitUntil:'domcontentloaded'});await ready();
 card=page.locator('[data-sid="'+s.id+'"]');strip=card.locator('[data-r="ot-strip"]');toggle=strip.locator('[data-toggle-overtime-pause]');
 assert.equal(await toggle.innerText(),'استكمال');
 assert.equal(await strip.locator('[data-r="ot-time"]').innerText(),frozenTime);
 await toggle.click();await page.waitForFunction(({k,id})=>{const x=JSON.parse(localStorage.getItem(k)).sessions.find(x=>String(x.id)===String(id));return x&&!x.overtimePausedAt&&!x.overtimeStoppedAt&&Number(x.overtimePausedTotalMs)>0;},{k:stateKey,id:s.id});
 assert.equal(await toggle.innerText(),'إيقاف مؤقت');
 const resumedTime=await strip.locator('[data-r="ot-time"]').innerText();
 await page.waitForTimeout(1800);
 const after=await strip.locator('[data-r="ot-time"]').innerText();
 assert.notEqual(after,resumedTime,'overtime should continue after resume');
 assert.deepEqual(errors,[]);
 console.log('PASS overtime pause freezes duration and cost, survives reload, and resumes counting on second press');
 console.log('PASS no uncaught browser errors');
}finally{await context.close();await browser.close();}
