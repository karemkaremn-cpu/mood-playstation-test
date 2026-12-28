import assert from 'node:assert/strict';
import './pricing-engine-v1-1.js';
const Engine = globalThis.MoodPricingEngineV11;

const summary = Engine.runSelfTest();
assert.equal(summary.status, 'passed');
assert.equal(summary.supported_prices_checked, 62);
assert.deepEqual(summary.independent_brute_force_checks.map(x => x.price), [20, 30]);

let assertions = 3;
for (let rate = 20; rate <= 325; rate += 5) {
  const solved = Engine.solvePrice(rate);
  assert.equal(solved.status, 'optimal_exhaustive', `rate ${rate} must have an exhaustive solution`);
  const [valid, reason] = Engine.validateSolution(solved);
  assert.equal(valid, true, `rate ${rate}: ${reason}`);
  const rows = Engine.buildMinuteTable(solved);
  assert.equal(rows.length, 60);
  let previous = 0;
  for (let i = 0; i < rows.length; i++) {
    const [minute, increase, cumulative] = rows[i];
    assert.equal(minute, i + 1);
    assert.ok([0, 5, 10].includes(increase), `rate ${rate}, minute ${minute}: illegal increase ${increase}`);
    assert.ok(cumulative >= previous, `rate ${rate}, minute ${minute}: cumulative price decreased`);
    assert.equal(cumulative % 5, 0);
    previous = cumulative;
    const cost = Engine.calculateCumulativeHourlyTarget(minute, rate);
    assert.equal(cost, cumulative, `central API mismatch at rate ${rate}, minute ${minute}`);
    assert.equal(Engine.calculateTimeCost(minute, rate), cumulative);
    assertions += 7;
  }
  assert.equal(rows[59][2], rate);
  assert.equal(Engine.calculateCumulativeHourlyTarget(60, rate), rate);
  assert.equal(Engine.calculateCumulativeHourlyTarget(120, rate), rate * 2);
  assertions += 3;
}
assert.equal(Engine.calculateCumulativeHourlyTarget(-1, 100), 0);
assert.equal(Engine.calculateCumulativeHourlyTarget(15, 0), 0);
assert.equal(Engine.solvePrice(330).status, 'invalid');
assert.equal(Engine.solvePrice(19).status, 'invalid');
assert.equal(Engine.solvePrice(22).status, 'invalid');
assert.throws(() => Engine.calculateCumulativeHourlyTarget(15, 330), RangeError);
assertions += 5;

console.log('PASS V1.1 exhaustive supported-range self-test:', JSON.stringify(summary));
console.log(`PASS ${assertions} additional V1.1 schedule, monotonicity, API, and range assertions.`);
