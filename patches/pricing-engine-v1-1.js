"use strict";

/*
 * Mood PlayStation Pricing Engine V1.1 — JavaScript port
 * Ported from the approved mood_pricing_engine_v1_1.py reference.
 *
 * Pure deterministic engine. No UI, storage, network, or browser dependencies.
 * Public entry point: solvePrice(hourlyPrice)
 */

const QUARTERS = [
  { start: 1, end: 11, window: [9, 10], quarterEnd: 15 },
  { start: 18, end: 25, window: [24, 25], quarterEnd: 30 },
  { start: 33, end: 42, window: [39, 40], quarterEnd: 45 },
  { start: 48, end: 55, window: [54, 55], quarterEnd: 60 }
];
const GRACE_MINUTES = new Set([16, 17, 31, 32, 46, 47]);

function quarterTargets(price) {
  return [1, 2, 3, 4].map(k => 5 * Math.floor((k * price + 19) / 20));
}

function lexCompare(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return a.length - b.length;
}

function amountPartitions(totalUnits, slots, allowTen) {
  const out = [];
  function visit(remaining, left, prefix) {
    if (left === 0) {
      if (remaining === 0) out.push(prefix.slice());
      return;
    }
    const choices = allowTen ? [1, 2] : [1];
    for (const value of choices) {
      if (value <= remaining) {
        const rest = remaining - value;
        if (left - 1 <= rest && rest <= 2 * (left - 1)) {
          prefix.push(value);
          visit(rest, left - 1, prefix);
          prefix.pop();
        }
      }
    }
  }
  visit(totalUnits, slots, []);
  return out;
}

function combinations(values, count) {
  const out = [];
  function visit(start, chosen) {
    if (chosen.length === count) {
      out.push(chosen.slice());
      return;
    }
    const needed = count - chosen.length;
    for (let i = start; i <= values.length - needed; i++) {
      chosen.push(values[i]);
      visit(i + 1, chosen);
      chosen.pop();
    }
  }
  visit(0, []);
  return out;
}

function generateQuarterCandidates(delta, start, window, allowTen) {
  if (delta === 0) return [[]];
  if (delta < 0 || delta % 5 !== 0) return [];

  const units = delta / 5;
  const minimumEvents = allowTen ? Math.ceil(units / 2) : units;
  const candidates = [];
  for (let eventCount = minimumEvents; eventCount <= units; eventCount++) {
    for (const partition of amountPartitions(units, eventCount, allowTen)) {
      for (let lastMinute = window[0]; lastMinute <= window[1]; lastMinute++) {
        if (eventCount - 1 > lastMinute - start) continue;
        const earlier = combinations(
          Array.from({ length: lastMinute - start }, (_, i) => start + i),
          eventCount - 1
        );
        for (const minutes of earlier) {
          const allMinutes = minutes.concat([lastMinute]);
          candidates.push(allMinutes.map((minute, i) => [minute, 5 * partition[i]]));
        }
      }
    }
  }
  return candidates;
}

function summarizeQuarter(candidate) {
  const times = candidate.map(event => event[0]);
  const amounts = candidate.map(event => event[1]);
  const gaps = times.slice(1).map((minute, i) => minute - times[i]);
  let run = 0;
  let longestShortRun = 0;
  for (const gap of gaps) {
    if (gap <= 2) {
      run++;
      longestShortRun = Math.max(longestShortRun, run);
    } else {
      run = 0;
    }
  }
  return {
    times, amounts,
    C1: gaps.filter(g => g === 1).length,
    L2: longestShortRun,
    C2: gaps.filter(g => g === 2).length,
    local_max_gap: gaps.length ? Math.max(...gaps) : 0,
    local_sum_squares: gaps.reduce((sum, gap) => sum + gap * gap, 0),
    event_count: times.length
  };
}

function interleavedTieVector(summary) {
  const vector = [];
  for (let i = 0; i < summary.times.length; i++) {
    vector.push(summary.times[i], summary.amounts[i]);
  }
  return vector;
}

function compressEquivalentCandidates(rawCandidates) {
  const representatives = new Map();
  for (const candidate of rawCandidates) {
    const summary = summarizeQuarter(candidate);
    const signature = JSON.stringify([
      summary.times.length ? summary.times[0] : null,
      summary.times.length ? summary.times[summary.times.length - 1] : null,
      summary.C1, summary.L2, summary.C2,
      summary.local_max_gap, summary.local_sum_squares, summary.event_count
    ]);
    const previous = representatives.get(signature);
    if (!previous ||
        lexCompare(interleavedTieVector(summary), interleavedTieVector(previous)) < 0) {
      representatives.set(signature, summary);
    }
  }
  return Array.from(representatives.values());
}

function pruneByFirstThreeCriteria(candidateSets) {
  const minimumC1 = candidateSets.map(group => Math.min(...group.map(c => c.C1)));
  const afterC1 = candidateSets.map((group, i) =>
    group.filter(c => c.C1 === minimumC1[i]));
  const localMinimumL2 = afterC1.map(group => Math.min(...group.map(c => c.L2)));
  const globalMinimumL2 = Math.max(...localMinimumL2);
  const afterL2 = afterC1.map(group => group.filter(c => c.L2 <= globalMinimumL2));
  const minimumC2 = afterL2.map(group => Math.min(...group.map(c => c.C2)));
  const afterC2 = afterL2.map((group, i) =>
    group.filter(c => c.C2 === minimumC2[i]));
  return {
    filtered: afterC2,
    certificate: {
      minimum_C1_by_quarter: minimumC1,
      global_minimum_L2: globalMinimumL2,
      minimum_C2_by_quarter: minimumC2
    }
  };
}

function evaluateCompleteSchedule(events, targets) {
  events = events.slice().sort((a, b) => a[0] - b[0]);
  const times = events.map(e => e[0]);
  const amounts = events.map(e => e[1]);
  const gaps = times.slice(1).map((minute, i) => minute - times[i]);
  const C1 = gaps.filter(g => g === 1).length;
  let shortRun = 0;
  let L2 = 0;
  for (const gap of gaps) {
    if (gap <= 2) {
      shortRun++;
      L2 = Math.max(L2, shortRun);
    } else {
      shortRun = 0;
    }
  }
  const C2 = gaps.filter(g => g === 2).length;

  const durations = [];
  if (times[0] > 1) durations.push(times[0] - 1);
  durations.push(...gaps, 61 - times[times.length - 1]);
  if (durations.reduce((a, b) => a + b, 0) !== 60) {
    throw new Error("Internal duration accounting invariant failed.");
  }
  const durationCount = durations.length;
  const sumSquares = durations.reduce((sum, d) => sum + d * d, 0);
  const jdNumerator = BigInt(sumSquares * durationCount - 3600);
  const jdDenominator = BigInt(durationCount);
  const maximumDuration = Math.max(...durations);

  let cumulative = 0;
  const tau = {};
  for (const [minute, amount] of events) {
    cumulative += amount;
    for (let i = 0; i < targets.length; i++) {
      const quarter = i + 1;
      if (tau[quarter] === undefined && cumulative >= targets[i]) tau[quarter] = minute;
    }
  }

  const commercialGaps = [];
  for (const quarter of [1, 2, 3]) {
    if (targets[quarter - 1] < targets[3]) {
      const nextIncrease = times.find(minute => minute > tau[quarter]);
      commercialGaps.push(nextIncrease - tau[quarter]);
    }
  }
  const maximumCommercialGap = commercialGaps.length ? Math.max(...commercialGaps) : 0;
  const sumCommercialGaps = commercialGaps.reduce((a, b) => a + b, 0);
  const tieVector = [];
  for (const [minute, amount] of events) tieVector.push(minute, amount);

  return {
    score: [C1, L2, C2, maximumDuration, jdNumerator, jdDenominator,
      maximumCommercialGap, sumCommercialGaps, tieVector],
    details: {
      durations, gaps, sum_squares: sumSquares, duration_count: durationCount,
      tau, commercial_gaps: commercialGaps, C1, L2, C2,
      maximum_duration: maximumDuration,
      J_D: { numerator: Number(jdNumerator), denominator: durationCount },
      maximum_commercial_gap: maximumCommercialGap,
      sum_commercial_gaps: sumCommercialGaps
    }
  };
}

function compareScores(a, b) {
  for (let i = 0; i < 4; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  const left = a[4] * b[5];
  const right = b[4] * a[5];
  if (left !== right) return left < right ? -1 : 1;
  for (let i = 6; i < 8; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return lexCompare(a[8], b[8]);
}

function solvePrice(hourlyPrice) {
  if (!Number.isSafeInteger(hourlyPrice) || hourlyPrice < 20 || hourlyPrice > 325 || hourlyPrice % 5 !== 0) {
    return { status: "invalid", reason: "Enter an hourly price from 20 to 325 EGP in multiples of 5." };
  }

  const targets = quarterTargets(hourlyPrice);
  if (targets[2] >= hourlyPrice) {
    return {
      status: "infeasible", price: hourlyPrice, targets,
      reason: "The Q3 target equals the full hourly price. This conflicts with the hard rule that full price is first reached in the Q4 arrival window (minutes 54-55)."
    };
  }

  const allowTen = hourlyPrice > 100;
  const maximumIncrease = allowTen ? 10 : 5;
  const rawSets = [];
  const compressedSets = [];
  let previousTarget = 0;

  for (let i = 0; i < QUARTERS.length; i++) {
    const q = QUARTERS[i];
    const target = targets[i];
    const delta = target - previousTarget;
    const availableMinutes = q.end - q.start + 1;
    if (delta > availableMinutes * maximumIncrease) {
      return {
        status: "infeasible", price: hourlyPrice, targets,
        reason: "Quarter target increment " + delta + " EGP exceeds the maximum " +
          (availableMinutes * maximumIncrease) + " EGP available in " +
          availableMinutes + " event minutes."
      };
    }
    const raw = generateQuarterCandidates(delta, q.start, q.window, allowTen);
    rawSets.push(raw);
    compressedSets.push(compressEquivalentCandidates(raw));
    previousTarget = target;
  }

  if (rawSets.some(group => group.length === 0)) {
    return {
      status: "infeasible", price: hourlyPrice, targets,
      raw_schedule_counts: rawSets.map(group => group.length),
      reason: "At least one quarter has no schedule satisfying its arrival window, increment sizes, and grace interval."
    };
  }

  const pruned = pruneByFirstThreeCriteria(compressedSets);
  const filteredSets = pruned.filtered;
  let bestScore = null;
  let bestEvents = null;
  let bestDetails = null;
  let evaluatedCombinations = 0;

  function visitQuarter(index, selected) {
    if (index === filteredSets.length) {
      const completeEvents = [];
      for (const candidate of selected) {
        for (let i = 0; i < candidate.times.length; i++) {
          completeEvents.push([candidate.times[i], candidate.amounts[i]]);
        }
      }
      const evaluated = evaluateCompleteSchedule(completeEvents, targets);
      evaluatedCombinations++;
      if (bestScore === null || compareScores(evaluated.score, bestScore) < 0) {
        bestScore = evaluated.score;
        bestEvents = completeEvents;
        bestDetails = evaluated.details;
      }
      return;
    }
    for (const candidate of filteredSets[index]) {
      selected.push(candidate);
      visitQuarter(index + 1, selected);
      selected.pop();
    }
  }
  visitQuarter(0, []);

  return {
    status: "optimal_exhaustive",
    price: hourlyPrice,
    targets,
    raw_schedule_counts: rawSets.map(group => group.length),
    compressed_summary_counts: compressedSets.map(group => group.length),
    filtered_counts: filteredSets.map(group => group.length),
    evaluated_combinations: evaluatedCombinations,
    pruning_certificate: pruned.certificate,
    events: bestEvents,
    score: [bestScore[0], bestScore[1], bestScore[2], bestScore[3],
      Number(bestScore[4]) / Number(bestScore[5]), bestScore[6], bestScore[7]],
    tie_vector: bestScore[8],
    details: bestDetails
  };
}

function bruteForceBest(price) {
  const targets = quarterTargets(price);
  const allowTen = price > 100;
  const rawSets = [];
  let previousTarget = 0;
  for (let i = 0; i < QUARTERS.length; i++) {
    const q = QUARTERS[i];
    rawSets.push(generateQuarterCandidates(
      targets[i] - previousTarget, q.start, q.window, allowTen
    ));
    previousTarget = targets[i];
  }
  if (rawSets.some(group => group.length === 0)) {
    return { count: 0, score: null, events: null };
  }

  let bestScore = null;
  let bestEvents = null;
  let count = 0;
  function visit(index, selected) {
    if (index === rawSets.length) {
      const events = selected.flat();
      const evaluated = evaluateCompleteSchedule(events, targets);
      count++;
      if (bestScore === null || compareScores(evaluated.score, bestScore) < 0) {
        bestScore = evaluated.score;
        bestEvents = events;
      }
      return;
    }
    for (const candidate of rawSets[index]) {
      selected.push(candidate);
      visit(index + 1, selected);
      selected.pop();
    }
  }
  visit(0, []);
  return { count, score: bestScore, events: bestEvents };
}

function scoreKeyFromResult(result) {
  const d = result.details;
  return [
    d.C1, d.L2, d.C2, d.maximum_duration,
    BigInt(d.J_D.numerator), BigInt(d.J_D.denominator),
    d.maximum_commercial_gap, d.sum_commercial_gaps,
    result.tie_vector
  ];
}

/* Full supported-range self-test; defined for GitHub Actions, not run at app startup. */
function runSelfTest() {
  let tested = 0;
  let totalCombinations = 0;
  let maximumCombinations = { count: 0, price: null };

  for (let price = 20; price <= 325; price += 5) {
    const result = solvePrice(price);
    const [valid, reason] = validateSolution(result);
    if (result.status !== "optimal_exhaustive" || !valid) {
      throw new Error("Self-test failed at " + price + " EGP: " + reason);
    }
    tested++;
    totalCombinations += result.evaluated_combinations;
    if (result.evaluated_combinations > maximumCombinations.count) {
      maximumCombinations = { count: result.evaluated_combinations, price };
    }
  }

  const bruteChecks = [];
  for (const price of [20, 30]) {
    const brute = bruteForceBest(price);
    const compressed = solvePrice(price);
    if (compareScores(brute.score, scoreKeyFromResult(compressed)) !== 0) {
      throw new Error("Independent brute-force mismatch at " + price + " EGP.");
    }
    bruteChecks.push({ price, combinations: brute.count });
  }

  return {
    status: "passed",
    supported_prices_checked: tested,
    total_combinations_evaluated: totalCombinations,
    maximum_remaining_combinations: maximumCombinations,
    independent_brute_force_checks: bruteChecks
  };
}

function buildMinuteTable(result) {
  if (!result || result.status !== "optimal_exhaustive") return [];
  const increases = new Map(result.events);
  let cumulative = 0;
  const rows = [];
  for (let minute = 1; minute <= 60; minute++) {
    const increase = increases.get(minute) || 0;
    cumulative += increase;
    rows.push([minute, increase, cumulative]);
  }
  return rows;
}

function validateSolution(result) {
  if (!result || result.status !== "optimal_exhaustive") {
    return [false, result ? result.reason : "No solution."];
  }
  const price = result.price;
  const targets = result.targets;
  const events = result.events;
  const allowed = price <= 100 ? new Set([5]) : new Set([5, 10]);

  if (events.some(([, amount]) => !allowed.has(amount))) {
    return [false, "An increase amount violates the allowed increment rule."];
  }
  if (events.some(([minute]) => GRACE_MINUTES.has(minute))) {
    return [false, "An increase occurs during a grace interval."];
  }
  const eventMap = new Map(events);
  if (eventMap.size !== events.length) return [false, "More than one increase is assigned to a minute."];

  let cumulative = 0;
  const minutePrices = [];
  for (let minute = 1; minute <= 60; minute++) {
    cumulative += eventMap.get(minute) || 0;
    minutePrices.push(cumulative);
  }
  if (cumulative !== price || Math.max(...minutePrices) > price) {
    return [false, "The final price or price ceiling is incorrect."];
  }

  for (let i = 0; i < QUARTERS.length; i++) {
    const q = QUARTERS[i];
    const target = targets[i];
    const arrival = minutePrices.findIndex(value => value >= target) + 1;
    if (arrival === 0 || arrival < q.window[0] || arrival > q.window[1]) {
      return [false, "Target " + target + " misses its arrival window."];
    }
    if (events.some(([minute]) => minute > arrival && minute <= q.quarterEnd)) {
      return [false, "Price does not freeze after target " + target + "."];
    }
  }

  const fullPriceArrival = minutePrices.findIndex(value => value === price) + 1;
  const q4Window = QUARTERS[3].window;
  if (fullPriceArrival < q4Window[0] || fullPriceArrival > q4Window[1]) {
    return [false, "Full hourly price is not first reached in the Q4 arrival window."];
  }
  return [true, minutePrices];
}

const scheduleCache = new Map();

function getMinuteTableForRate(hourlyRate) {
  if (!scheduleCache.has(hourlyRate)) {
    const solved = solvePrice(hourlyRate);
    if (solved.status !== "optimal_exhaustive") {
      throw new RangeError("V1.1 pricing schedule unavailable for " + hourlyRate + " EGP: " + solved.reason);
    }
    scheduleCache.set(hourlyRate, buildMinuteTable(solved));
  }
  return scheduleCache.get(hourlyRate);
}

/* Compatibility API matching the existing app's central pricing function. */
// Kept stable for integration: calculateCumulativeHourlyTarget(minutes, hourlyRate).
function calculateCumulativeHourlyTarget(minutes, hourlyRate) {
  const mins = Math.max(0, Math.floor(Number(minutes) || 0));
  if (mins <= 0) return 0;
  const rate = Number(hourlyRate);
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  if (!Number.isSafeInteger(rate) || rate < 20 || rate > 325 || rate % 5 !== 0) {
    throw new RangeError("V1.1 supports hourly prices from 20 to 325 EGP in multiples of 5.");
  }
  const fullHours = Math.floor(mins / 60);
  const minuteInHour = mins % 60;
  if (minuteInHour === 0) return fullHours * rate;
  const table = getMinuteTableForRate(rate);
  return fullHours * rate + table[minuteInHour - 1][2];
}

function calculateTimeCost(minutes, hourlyRate, options) {
  return calculateCumulativeHourlyTarget(minutes, hourlyRate);
}

const MoodPricingEngineV11 = Object.freeze({
  version: "1.1",
  supportedHourlyPriceMin: 20,
  supportedHourlyPriceMax: 325,
  quarters: QUARTERS,
  graceMinutes: GRACE_MINUTES,
  quarterTargets,
  solvePrice,
  bruteForceBest,
  runSelfTest,
  buildMinuteTable,
  calculateCumulativeHourlyTarget,
  calculateTimeCost,
  validateSolution
});

if (typeof module !== "undefined" && module.exports) {
  module.exports = MoodPricingEngineV11;
}
if (typeof globalThis !== "undefined") {
  globalThis.MoodPricingEngineV11 = MoodPricingEngineV11;
}
