import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile('_site/index.html', 'utf8');
function extractFunction(name) {
  const pattern = new RegExp('function ' + name + '\\([^]*?\\) \\{[^]*?\\n      \\}');
  const match = html.match(pattern);
  if (!match) throw new Error('Could not extract deployed function: ' + name);
  return match[0];
}
const source = [
  extractFunction('floorTo5'),
  extractFunction('ceilTo5'),
  extractFunction('calculateCumulativeHourlyTarget'),
  extractFunction('calculateTimeCost'),
  extractFunction('getCollectionCapForRate')
].join('\n');
const toNum = value => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const engine = new Function('toNum', source + '\nreturn { floorTo5, ceilTo5, calculateCumulativeHourlyTarget, calculateTimeCost, getCollectionCapForRate };')(toNum);

let assertions = 0;
function check(condition, message) {
  assert.ok(condition, message);
  assertions++;
}
function floor5(value) { return Math.floor(Math.round(value * 1000) / 1000 / 5) * 5; }
function ceil5(value) { return Math.ceil(Math.round(value * 1000) / 1000 / 5) * 5; }
function referenceCost(minutes, rate) {
  const whole = Math.max(0, Math.floor(minutes));
  const fullHours = Math.floor(whole / 60);
  const minute = whole % 60;
  if (minute === 0) return fullHours * rate;
  const quarter = rate / 4;
  let target = 0;
  for (let q = 0; q < 4; q++) {
    const local = minute - q * 15;
    if (local >= 5) target = Math.max(target, floor5((q + 0.5) * quarter));
    if (local >= 8) target = Math.max(target, ceil5((q + 0.5) * quarter));
    if (local >= 9) target = Math.max(target, floor5((q + 1) * quarter));
    if (local >= 10) target = Math.max(target, ceil5((q + 1) * quarter));
  }
  return fullHours * rate + Math.min(rate, target);
}

const rates = Array.from({ length: 40 }, (_, i) => 5 + i * 5);
for (const rate of rates) {
  let previous = 0;
  for (let minute = 0; minute <= 600; minute++) {
    const actual = engine.calculateCumulativeHourlyTarget(minute, rate);
    const expected = referenceCost(minute, rate);
    check(actual === expected, `rate ${rate}, minute ${minute}: expected ${expected}, got ${actual}`);
    check(Number.isFinite(actual) && actual >= 0 && actual % 5 === 0, `rate ${rate}, minute ${minute}: invalid amount ${actual}`);
    check(actual >= previous, `rate ${rate}, minute ${minute}: cost must never decrease`);
    check(actual <= Math.ceil(minute / 60) * rate, `rate ${rate}, minute ${minute}: hourly cap exceeded`);
    previous = actual;
    if (minute > 0 && minute % 60 === 0) {
      check(actual === minute / 60 * rate, `rate ${rate}, minute ${minute}: full-hour total mismatch`);
    }
  }
  for (let duration = 15; duration <= 600; duration += 15) {
    const expected = referenceCost(duration, rate);
    check(engine.calculateTimeCost(duration, rate) === expected, `duration wrapper mismatch: rate ${rate}, duration ${duration}`);
  }
}
for (let rate = 5; rate <= 200; rate += 5) {
  const expected = rate < 100 ? 5 : 10;
  check(engine.getCollectionCapForRate(rate) === expected, `collection cap mismatch for hourly rate ${rate}`);
}
for (const rate of [-5, 0, 1, 1000]) {
  check(engine.getCollectionCapForRate(rate) === (rate < 100 ? 5 : 10), `collection cap edge rate ${rate}`);
}
check(engine.calculateCumulativeHourlyTarget(-1, 100) === 0, 'negative duration must cost zero');
check(engine.calculateCumulativeHourlyTarget(15, -5) === 0, 'negative rate must cost zero');


for (const rate of [5, 10, 15]) {
  const at8 = engine.calculateCumulativeHourlyTarget(8, rate);
  const at9 = engine.calculateCumulativeHourlyTarget(9, rate);
  const at10 = engine.calculateCumulativeHourlyTarget(10, rate);
  check(at9 >= at8, `low-rate monotonicity at rate ${rate}: minute 9 must not fall below minute 8`);
  check(at10 >= at9, `low-rate monotonicity at rate ${rate}: minute 10 must not fall below minute 9`);
}
for (const [minute, expected] of [[5,0],[6,0],[7,0],[8,5],[9,5],[10,10]]) {
  check(engine.calculateCumulativeHourlyTarget(minute, 30) === expected, `30 EGP/hour minute ${minute}: expected ${expected}`);
}

console.log(`PASS ${assertions} exhaustive pricing and collection-cap assertions across rates 5–200, minutes 0–600, and durations 15–600`);
