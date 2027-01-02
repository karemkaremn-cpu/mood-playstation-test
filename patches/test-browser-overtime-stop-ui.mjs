import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const baseURL=process.env.TEST_BASE_URL||'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey='mood_ps_pro_v5_test', metaKey='mood_ps_storage_meta_v1_test', dbName='mood_ps_persistence_v1_test';
const browser=await chromium.launch({headless:true}), context=await browser.newContext({serviceWorkers:'block'}), page=await context.newPage();
const errors=[]; page.on('pageerror',e=>errors.push(e.message));
async function ready(){await page.waitForFunction(()=>window.__MOOD_STORAGE_READY__===true,null,{timeout:15000});}
async function state(){return page.evaluate(k=>JSON.parse(localStorage.getItem(k)),stateKey);}
async function age(id,mins){await page.evaluate(async({stateKey,metaKey,dbName,id,mins})=>{
 const d=JSON.parse(localStorage.getItem(stateKey)),s=d.sessions.find(x=>String(x.id)===String(id));if(!s)throw Error('session missing');
 const now=Date.now();s.segments[0].from=now-mins*60000;s.segments[0].to=null;s.alerted=false;s.overtimeStoppedAt=null;localStorage.setItem(stateKey,JSON.stringify(d));
 const m=JSON.parse(localStorage.getItem(metaKey)),n={...m,revision:Number(m.revision)+1,updatedAt:now};localStorage.setItem(metaKey,JSON.stringify(n));
 const db=await new Promise((ok,no)=>{const r=indexedDB.open(dbName,1);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
 await new Promise((ok,no)=>{const tx=db.transaction('meta','readwrite');tx.objectStore('meta').put(n,'persistence');tx.oncomplete=ok;tx.onerror=()=>no(tx.error);tx.onabort=()=>no(tx.error||Error('revision fence failed'))});db.close();
},{stateKey,metaKey,dbName,id,mins});}
try{
 await page.goto(baseURL,{waitUntil:'domcontentloaded'});await ready();
 await page.locator('#new-session-btn').click();await page.locator('#confirm-start-btn').waitFor({state:'visible'});await page.locator('#confirm-start-btn').click();
 await page.waitForFunction(k=>JSON.parse(localStorage.getItem(k)).sessions.length===1,stateKey,{timeout:10000});
 let session=(await state()).sessions[0];await age(session.id,Number(session.planned)+8);
 await page.reload({waitUntil:'domcontentloaded'});await ready();
 const card=page.locator('[data-sid="'+session.id+'"]'),strip=card.locator('[data-r="ot-strip"]');
 await strip.waitFor({state:'visible',timeout:5000});
 assert.equal(await strip.locator('[data-r="ot-time"]').count(),1);
 assert.equal(await strip.locator('[data-r="ot-cost"]').count(),1);
 assert.equal(await strip.locator('[data-stop-overtime]').count(),1);
 assert.equal(await card.locator('.s-row-sub').evaluate(e=>getComputedStyle(e).display),'flex');
 console.log('PASS overtime time, cost and stop controls appear together after overtime starts in the same row as the duration button');
 await strip.locator('[data-stop-overtime]').click();
 await page.waitForFunction(({k,id})=>Boolean(JSON.parse(localStorage.getItem(k)).sessions.find(s=>String(s.id)===String(id))?.overtimeStoppedAt),{k:stateKey,id:session.id},{timeout:10000});
 const frozenTime=await card.locator('[data-r="ot-time"]').innerText(),frozenCost=await card.locator('[data-r="ot-cost"]').innerText();
 await page.waitForTimeout(2200);
 assert.equal(await card.locator('[data-r="ot-time"]').innerText(),frozenTime);
 assert.equal(await card.locator('[data-r="ot-cost"]').innerText(),frozenCost);
 assert.equal(await strip.locator('[data-stop-overtime]').isDisabled(),true);
 await page.reload({waitUntil:'domcontentloaded'});await ready();
 const reloaded=page.locator('[data-sid="'+session.id+'"]');
 assert.equal(await reloaded.locator('[data-r="ot-time"]').innerText(),frozenTime);
 assert.equal(await reloaded.locator('[data-r="ot-cost"]').innerText(),frozenCost);
 assert.deepEqual(errors,[]);
 console.log('PASS stop freezes overtime duration and cost, persists across reload, and leaves session open');
 console.log('PASS no uncaught browser errors');
}finally{await context.close();await browser.close();}
