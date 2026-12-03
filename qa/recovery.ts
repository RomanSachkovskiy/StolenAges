import { attackForecast, execute } from "../src/combat";
import { decisionRandom, playerTurn } from "./playstyles";
import { endTurn, score } from "../src/round";
import { invalid } from "../src/rules";
import { difficulties, isFinished, neighbors, newGame, type Action, type Difficulty, type OpponentCount, type State } from "../src/world";

type Loss = { e: number; i: number };
type Choice = "retake" | "fortify" | "invest";
type Fork = { state: State; loss: Loss; orders: Record<Choice, Action> };

function bestLegal(state: State, orders: Action[], rank: (action: Action) => number) {
  let best: Action | undefined;
  let high = -Infinity;
  for (const action of orders) {
    if (invalid(state, action)) continue;
    const value = rank(action);
    if (value > high) {
      best = action;
      high = value;
    }
  }
  return best;
}

function gap(state: State) {
  const opponents = state.factions.slice(1).map((_, f) => score(state, f + 1));
  const live = opponents.filter(opponent => opponent.land > 0);
  return score(state, 0).total - Math.max(0, ...live.map(opponent => opponent.total));
}

function responses(state: State, loss: Loss) {
  const { e, i } = loss;
  const layer = state.layers[e];
  const adjacent = neighbors[i].filter(n => layer[n].owner === 0);
  const retake = bestLegal(state,
    adjacent.map(n => ({ kind: "march", i: n, e, to: i })),
    a => {
      const forecast = attackForecast(state, a);
      return Number(forecast.canCapture) * 10 + forecast.attack - forecast.defense;
    },
  );
  const fortify = bestLegal(state, adjacent.map(i => ({ kind: "tower", i, e })),
    a => Number(!!layer[a.i].army) + layer[a.i].city * 2,
  );
  const investments = state.layers.flatMap((layer, e) =>
    layer.flatMap((r, i) => r.owner === 0 && r.city ? [{ kind: "city", e, i }] : []),
  );
  const invest = bestLegal(state, investments, a => {
    const area = state.layers[a.e][a.i];
    const threats = neighbors[a.i].filter(n => {
      const unit = state.layers[a.e][n].army;
      return unit && unit.owner !== 0;
    }).length;
    return -threats * 4 - area.city;
  });
  return retake && fortify && invest ? { retake, fortify, invest } : undefined;
}

function ordinaryTurn(state: State) {
  // Give the decision policy the same private random stream at the start of
  // each round across all three branches, independent of engine dice.
  const random = decisionRandom(state.seed ^ Math.imul(state.round, 0x85ebca6b));
  playerTurn(state, [], "ordinary", random);
}

// Record ownership after the opening player's commands. This identifies a real
// loss during the opponents' response, including a contested newly won holding.
function findFork(seed: number, count: OpponentCount, difficulty: Difficulty): Fork | undefined {
  const s = newGame(seed, count, difficulty);
  while (s.round <= 6 && !isFinished(s)) {
    ordinaryTurn(s);
    const owned = s.layers.flatMap((layer, e) =>
      layer.flatMap((r, i) => r.owner === 0 ? [{ e, i }] : []),
    );
    endTurn(s);
    if (isFinished(s) || gap(s) >= 0) continue;
    for (const loss of owned) {
      if (s.layers[loss.e][loss.i].owner === 0) continue;
      const orders = responses(s, loss);
      if (orders) return { state: s, loss, orders };
    }
  }
}

// Each branch starts with one paid action, then the same policy handles the
// remaining budget, including its ordinary chance to pass before spending it.
function play(fork: Fork, choice: Choice) {
  const state = structuredClone(fork.state);
  const error = execute(state, fork.orders[choice]);
  if (error || fork.state.ap - state.ap !== 1) throw Error(error || "AP mismatch");
  let roundsPlayed = 0;
  let regained = state.layers[fork.loss.e][fork.loss.i].owner === 0;
  while (!isFinished(state)) {
    ordinaryTurn(state);
    endTurn(state);
    roundsPlayed++;
    if (roundsPlayed <= 2)
      regained = state.layers[fork.loss.e][fork.loss.i].owner === 0;
  }
  return { won: state.winner === 0, regained, scoreGap: gap(state) };
}

// Follow the uninterrupted ordinary policy, including when a match has no
// legal three-way tactical fork. Count only games still live after round six.
function roundSixOutcomes(seed: number, opponents: OpponentCount, difficulty: Difficulty) {
  const state = newGame(seed, opponents, difficulty);
  const random = decisionRandom(seed);
  let lostTerritory = false;
  let trailed = false;
  while (!isFinished(state)) {
    playerTurn(state, [], "ordinary", random);
    const round = state.round;
    const before = score(state, 0).land;
    endTurn(state);
    if (round <= 6 && score(state, 0).land < before) lostTerritory = true;
    if (round === 6 && !isFinished(state)) trailed = gap(state) < 0;
  }
  return { won: state.winner === 0, trailed, lostTerritory };
}

const [mode = "normal", count = "2", start = "13500", size = "100", measure = "forks"] = process.argv.slice(2);
const difficulty = difficulties.find(value => value === mode);
const opponents = Number(count) as OpponentCount;
const firstSeed = Number(start);
const sampleSize = Number(size);
if (!difficulty || !["forks", "standings"].includes(measure) || ![1, 2, 3].includes(opponents) ||
    !Number.isSafeInteger(firstSeed) || firstSeed < 0 ||
    !Number.isSafeInteger(sampleSize) || sampleSize < 1 || firstSeed + sampleSize > 2 ** 32)
  throw Error("Usage: qa/recovery.ts easy|normal|hard 1|2|3 firstSeed sampleSize [forks|standings]");
if (measure === "standings") {
  let wins = 0, trailing = 0, recovered = 0, lostAndTrailing = 0, recoveredAfterLoss = 0;
  for (let seed = firstSeed; seed < firstSeed + sampleSize; seed++) {
    const { won, trailed, lostTerritory } = roundSixOutcomes(seed, opponents, difficulty);
    wins += Number(won);
    if (!trailed) continue;
    trailing++;
    recovered += Number(won);
    if (lostTerritory) {
      lostAndTrailing++;
      recoveredAfterLoss += Number(won);
    }
  }
  console.log(JSON.stringify({ difficulty, opponents, firstSeed, sampleSize,
    wins, trailing, recovered, lostAndTrailing, recoveredAfterLoss }));
} else {
  const choices = ["retake", "fortify", "invest"] as const;
  const totals = {
    retake: { wins: 0, holdings: 0, finalGap: 0 },
    fortify: { wins: 0, holdings: 0, finalGap: 0 },
    invest: { wins: 0, holdings: 0, finalGap: 0 },
  };
  let eligible = 0, deficit = 0, outcomeDiffers = 0;
  let example: { seed: number; round: number; loss: Loss; victories: Choice[] } | undefined;
  for (let seed = firstSeed; seed < firstSeed + sampleSize; seed++) {
    const fork = findFork(seed, opponents, difficulty);
    if (!fork) continue;
    eligible++;
    deficit -= gap(fork.state);
    const victories: Choice[] = [];
    for (const choice of choices) {
      const { won, regained, scoreGap } = play(fork, choice);
      const result = totals[choice];
      result.wins += Number(won);
      result.holdings += Number(regained);
      result.finalGap += scoreGap;
      if (won) victories.push(choice);
    }
    if (victories.length > 0 && victories.length < choices.length) {
      outcomeDiffers++;
      example ??= { seed, round: fork.state.round, loss: fork.loss, victories };
    }
  }
  console.log(JSON.stringify({ difficulty, count: opponents, seeds: sampleSize, eligible,
    meanOpeningDeficit: eligible ? deficit / eligible : null, outcomeDiffers, example,
    branches: choices.map(choice => ({
      choice, wins: totals[choice].wins, regainedAfterTwoRounds: totals[choice].holdings,
      meanFinalGap: eligible ? totals[choice].finalGap / eligible : null,
    })),
  }));
}
