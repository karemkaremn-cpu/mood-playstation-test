import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const baseURL=process.env.TEST_BASE_URL||'http://127.0.0.1:4173/mood-playstation-test/', key='mood_ps_pro_v5_test';
const browser=await chromium.launch({headless:true}), context=await browser.newContext({serviceWorkers:'block'}), page=await context.newPage();
const errors=[]; page.on('pageerror',e=>errors.push(e.message));
const ready=()=>page.waitForFunction(()=>window.__MOOD_STORAGE_READY__===true,null,{timeout:15000});
const state=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
try{
 await page.goto(baseURL,{waitUntil:'domcontentloaded'}); await ready();
 await page.locator('#close-day-btn').click(); await page.locator('#cd-archive-btn').click(); await page.locator('#cd-confirm-go').click();
 await page.waitForFunction(k=>{try{return JSON.parse(localStorage.getItem(k)).dailyClosures.length===1}catch{return false}},key,{timeout:10000});
 const closed=await state(), closedDate=closed.dailyClosures[0].workDate, nextDate=closed.workDate;
 await page.locator('#work-date-btn').click();
 await page.locator('#wd-d-dec').click();
 await page.locator('#wd-apply-btn').click();
 await page.locator('#wd-reopen-confirm').waitFor({state:'visible'});
 assert.equal((await state()).workDate,nextDate,'date must not change before explicit confirmation');
 await page.locator('#wd-reopen-cancel').click();
 assert.equal((await state()).workDate,nextDate,'cancel must leave workDate unchanged');
 await page.locator('#wd-apply-btn').click();
 await page.locator('#wd-reopen-confirm').waitFor({state:'visible'});
 await page.evaluate(k=>{
  window.__originalSetItem=Storage.prototype.setItem;
  Storage.prototype.setItem=function(name,value){if(name===k)throw new DOMException('Simulated quota failure','QuotaExceededError');return window.__originalSetItem.call(this,name,value)};
 },key);
 await page.locator('#wd-reopen-confirm').click();
 await page.waitForFunction(()=>document.getElementById('toast-msg')?.textContent.includes('تعذر حفظ تاريخ يوم العمل'));
 assert.equal((await state()).workDate,nextDate,'failed save must roll back workDate');
 await page.evaluate(()=>{Storage.prototype.setItem=window.__originalSetItem;delete window.__originalSetItem});
 await page.locator('#wd-reopen-confirm').click();
 await page.waitForFunction(({k,d})=>{try{return JSON.parse(localStorage.getItem(k)).workDate===d}catch{return false}},{k:key,d:closedDate},{timeout:10000});
 assert.equal((await state()).dailyClosures.length,1,'reopening must preserve the prior closure snapshot');
 console.log('PASS reopening a closed day requires explicit confirmation; cancel and failed-save paths leave the active date unchanged');
 console.log('PASS confirmed reopen persists the selected closed date and preserves its prior closure record');
 assert.deepEqual(errors,[]); console.log('PASS no uncaught browser errors');
}finally{await context.close();await browser.close();}
