import { attackForecast, execute } from "../src/combat";
import { availableFollowUp, suggestManeuver, type Maneuver } from "../src/maneuver";
import { endTurn, score } from "../src/round";
import { invalid } from "../src/rules";
import { isFinished, neighbors, newGame, type State } from "../src/world";
import { decisionRandom, playerTurn } from "./playstyles";

// Both branches use precisely the ordinary policy's private decision stream at
// the fork. Recording the prefix length avoids changing the primary benchmark.
function opening(seed: number) {
  const state = newGame(seed, 1, "hard");
  const random = decisionRandom(seed);
  let draws = 0, lostLand = false;
  const counted = () => { draws++; return random(); };
  while (state.round <= 6 && !isFinished(state)) {
    playerTurn(state, [], "ordinary", counted);
    const before = score(state, 0).land;
    endTurn(state);
    lostLand ||= score(state, 0).land < before;
  }
  if (!isFinished(state) && lostLand && score(state, 0).total < score(state, 1).total)
    return { state, draws };
}

function canAttackNow(state: State) {
  return state.layers.some((layer, e) => layer.some((r, i) => {
    if (r.army?.owner !== 0) return false;
    return neighbors[i].some(to => {
      if (layer[to].owner !== 1) return false;
      const order = { kind: "march", i, e, to };
      return !invalid(state, order) && attackForecast(state, order).canCapture;
    });
  }));
}

function checkedMove(state: State, order: Maneuver["move"]) {
  const ap = state.ap;
  const error = execute(state, order);
  if (error || state.ap !== ap - 1) throw Error(error || "Unexpected AP cost");
}

function finish(initial: State, draws: number, guided: boolean) {
  const state = structuredClone(initial);
  const random = decisionRandom(state.seed);
  for (let i = 0; i < draws; i++) random();
  let plan: Maneuver | undefined;
  let stages = 0, attacks = 0, captures = 0;
  while (!isFinished(state)) {
    if (plan) {
      const attack = availableFollowUp(state, plan);
      if (attack) {
        checkedMove(state, attack);
        attacks++;
        captures += Number(state.log.at(-1)?.outcome === "captured");
      }
      plan = undefined;
    } else if (guided && score(state, 0).total < score(state, 1).total && !canAttackNow(state)) {
      plan = suggestManeuver(state);
      if (plan) {
        checkedMove(state, plan.move);
        stages++;
      }
    }
    playerTurn(state, [], "ordinary", random);
    endTurn(state);
  }
  return { won: state.winner === 0, stages, attacks, captures };
}

const [start = "61000", requested = "120", limit = "6000"] = process.argv.slice(2);
const first = Number(start), sample = Number(requested), maxStarts = Number(limit);
if (![first, sample, maxStarts].every(Number.isSafeInteger) ||
    first < 0 || sample < 1 || maxStarts < sample || first + maxStarts > 2 ** 32)
  throw Error("Expected firstSeed, eligibleSampleSize and maximumStarts");
let eligible = 0, starts = 0, controlWins = 0, guidedWins = 0, improved = 0, regressed = 0;
let stages = 0, attacks = 0, captures = 0;
const examples: number[] = [];
while (eligible < sample && starts < maxStarts) {
  const seed = first + starts++;
  const fork = opening(seed);
  if (!fork) continue;
  eligible++;
  const control = finish(fork.state, fork.draws, false);
  const guided = finish(fork.state, fork.draws, true);
  controlWins += Number(control.won);
  guidedWins += Number(guided.won);
  if (!control.won && guided.won) {
    improved++;
    if (examples.length < 5) examples.push(seed);
  }
  regressed += Number(control.won && !guided.won);
  stages += guided.stages;
  attacks += guided.attacks;
  captures += guided.captures;
}
console.log(JSON.stringify({ first, starts, eligible, controlWins, guidedWins, improved, regressed,
  stages, attacks, captures, examples }));
if (eligible !== sample) throw Error("Insufficient eligible positions");
