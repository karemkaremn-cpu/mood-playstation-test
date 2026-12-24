import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const baseURL=process.env.TEST_BASE_URL||'http://127.0.0.1:4173/mood-playstation-test/', stateKey='mood_ps_pro_v5_test', seqKey='mood_ps_session_seq_v1_test';
const browser=await chromium.launch({headless:true}), context=await browser.newContext({serviceWorkers:'block'}), page=await context.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const ready=()=>page.waitForFunction(()=>window.__MOOD_STORAGE_READY__===true,null,{timeout:15000});
const state=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),stateKey);
try{
 await page.goto(baseURL,{waitUntil:'domcontentloaded'});await ready();
 const before=await state(), seqBefore=await page.evaluate(k=>localStorage.getItem(k),seqKey);
 await page.locator('#new-session-btn').click();await page.locator('#confirm-start-btn').waitFor({state:'visible'});
 await page.evaluate(k=>{
  window.__originalSetItem=Storage.prototype.setItem;
  Storage.prototype.setItem=function(name,value){if(name===k)throw new DOMException('Simulated quota failure','QuotaExceededError');return window.__originalSetItem.call(this,name,value)};
 },stateKey);
 await page.locator('#confirm-start-btn').click();
 await page.waitForFunction(()=>document.getElementById('toast-msg')?.textContent.includes('لم يتم بدء الجلسة'));
 let after=await state();
 assert.equal(after.sessions.length,0,'failed save must not leave a visible or persisted session');
 assert.equal(after.nextSessionNumber,before.nextSessionNumber,'failed save must not consume a session number');
 assert.equal(await page.evaluate(k=>localStorage.getItem(k),seqKey),seqBefore,'failed save must roll back the sequence high-water mark');
 assert.equal(await page.locator('#confirm-start-btn').count(),1,'the draft must remain available for retry');
 console.log('PASS failed session save rolls back session data and serial number while preserving the draft');
 await page.evaluate(()=>{Storage.prototype.setItem=window.__originalSetItem;delete window.__originalSetItem});
 await page.locator('#confirm-start-btn').click();
 await page.waitForFunction(k=>{try{return JSON.parse(localStorage.getItem(k)).sessions.length===1}catch{return false}},stateKey,{timeout:10000});
 after=await state();
 assert.equal(after.sessions.length,1);
 assert.equal(after.sessions[0].sessionNo,before.nextSessionNumber);
 console.log('PASS retry after storage recovery commits exactly one session with the original next serial');
 assert.deepEqual(errors,[]);console.log('PASS no uncaught browser errors');
}finally{await context.close();await browser.close();}
