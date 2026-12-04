import { openingPosition } from "./opening";
import { decisionRandom, playerTurn, playstyles, type Playstyle } from "./playstyles";
import { endTurn, score } from "../src/round";
import {
  difficulties, isFinished, isMovement, maxRounds, newGame, priorVictoryRules, scoreTarget, usesScoreVictory,
  type OpponentCount, type State,
} from "../src/world";

const [mode, count, first, size, requestedStyle, format = "csv", ...flags] = process.argv.slice(2);
const style = (requestedStyle ?? (mode === "passive" ? "passive" : "control")) as Playstyle;
if (!playstyles.includes(style)) throw new Error("Unknown playstyle: " + style);
const rulesFlag = flags.includes("--rules=0.4.0");
const delayedPlay = flags.includes("--pass-first-three");
if (flags.length !== Number(rulesFlag) + Number(delayedPlay))
  throw new Error("Expected optional --rules=0.4.0 or --pass-first-three flags");
if (!["csv", "--matches", "--summary"].includes(format))
  throw new Error("Expected csv, --matches (JSON lines) or --summary (JSON)");
const difficulty = mode === "legacy" || mode === "passive"
  ? "hard"
  : difficulties.find(value => value === mode);
if (!difficulty) throw new Error("Unknown difficulty: " + mode);
if (rulesFlag && mode === "legacy")
  throw new Error("Historical comparison expects --rules=0.4.0 with a named difficulty");
const opponents = Number(count) as OpponentCount;
const firstSeed = Number(first);
const matchCount = Number(size);
if (![1, 2, 3].includes(opponents) || !Number.isSafeInteger(firstSeed) || firstSeed < 0 ||
    !Number.isSafeInteger(matchCount) || matchCount < 1 || firstSeed + matchCount > 2 ** 32) {
  throw new Error("Expected 1–3 opponents and a nonempty uint32 seed range");
}

// Audit every checkpoint in detailed runs; a later valid winner must not mask a missed earlier win.
function verifyCheckpoint(state: State) {
  if (!usesScoreVictory(state.rules)) return;
  const standings = state.factions.map((_, f) => ({ f, ...score(state, f) }))
    .filter(x => x.land > 0)
    .sort((a, b) => b.total - a.total || b.passes - a.passes || b.cities - a.cities);
  const target = scoreTarget(state.opponents);
  const top = standings[0];
  const winner = standings.find(x => x.f === state.winner);
  const correctRank = winner && top && winner.total === top.total &&
    winner.passes === top.passes && winner.cities === top.cities;
  if (!isFinished(state)) {
    if (standings.length > 1 && standings.some(x => x.f === 0) && top.total < target) return;
    throw new Error("Unresolved victory or defeat at seed " + state.seed + ", round " + state.round);
  }
  switch (state.reason) {
    case "conquest":
      if (standings.length === 1 && correctRank) return;
      break;
    case "scoreTarget":
      if (standings.length > 1 && correctRank && winner.total >= target) return;
      break;
    case "points":
      if (state.round === maxRounds && standings.length > 1 && correctRank && top.total < target) return;
      break;
    case "playerEliminated":
      if (state.winner === null && standings.length > 1 && top.total < target &&
          standings.every(x => x.f !== 0)) return;
      break;
  }
  throw new Error("Invalid terminal result at seed " + state.seed + ", round " + state.round +
    ": " + state.reason + ", winner " + state.winner);
}

const observe = format === "csv" ? undefined : verifyCheckpoint;
const endings: Record<string, number> = {};
const phases = { playerOrder: 0, enemyOrder: 0, income: 0 };
const opening = {
  reachedRound4: 0, playerOutByRound4: 0, lostByRound4: 0,
  lockedAtRound4: 0, retainedApRound4: 0, lockedWithSpareAp: 0,
  behindAfterLoss: 0, comebackWins: 0,
};
const winners = Array<number>(opponents + 1).fill(0);
const durations = Array<number>(maxRounds + 1).fill(0);
let wins = 0, captures = 0, held = 0, points = 0, noWinner = 0;
let enemyAttacks = 0, againstPlayer = 0;
for (let seed = firstSeed; seed < firstSeed + matchCount; seed++) {
  const state = newGame(seed, opponents, difficulty);
  if (rulesFlag) {
    state.rules = priorVictoryRules;
    delete state.playerTurnStartLand;
    delete state.playerCapturesThisRound;
  }
  if (mode === "legacy") {
    delete state.playerTurnStartLand;
    delete state.playerCapturesThisRound;
    delete state.difficulty;
    delete state.rules;
  }
  const random = decisionRandom(seed);
  const lossesBeforeRound4 = new Set<number>();
  let round4: ReturnType<typeof openingPosition> | null = null;
  let round5: ReturnType<typeof openingPosition> | null = null;
  let round4AfterOrders: ReturnType<typeof openingPosition> | null = null;
  let regainedByRound6 = false;
  let phase: keyof typeof phases = "income";
  let retained = 0, takenCount = 0, attacks = 0, targeted = 0;
  while (!isFinished(state)) {
    const round = state.round;
    if (observe && round === 4) round4 = openingPosition(state);
    if (observe && round === 5) round5 = openingPosition(state);
    const taken: [number, number][] = [];
    playerTurn(state, taken, delayedPlay && round <= 3 ? "passive" : style, random, observe);
    if (observe && round === 4 && state.ap > 0 && !isFinished(state))
      round4AfterOrders = openingPosition(state);
    if (isFinished(state)) phase = "playerOrder";
    const owners = state.layers.map(layer => layer.map(area => area.owner));
    const armies = state.layers.map(layer => layer.map(area => area.army?.owner));
    endTurn(state, ({ action, f, outcome }, snapshot) => {
      observe?.(snapshot);
      if (isFinished(snapshot)) phase = "enemyOrder";
      if (isMovement(action) && action.to !== undefined) {
        const owner = owners[action.e][action.to];
        const army = armies[action.e][action.to];
        if ((owner >= 0 && owner !== f) || (army !== undefined && army !== f)) {
          attacks++;
          if (owner === 0) targeted++;
        }
        if (outcome === "captured") {
          if (round < 4 && owners[action.e][action.to] === 0)
            lossesBeforeRound4.add(action.e * state.layers[0].length + action.to);
          owners[action.e][action.to] = f;
        }
      }
      armies[action.e][action.i] = snapshot.layers[action.e][action.i].army?.owner;
      if (action.to !== undefined) armies[action.e][action.to] = snapshot.layers[action.e][action.to].army?.owner;
      if (action.kind === "outpost") owners[action.e][action.i] = f;
    });
    if (round >= 4 && round <= 6 && lossesBeforeRound4.size) {
      const owned = state.layers.flat();
      if ([...lossesBeforeRound4].some(i => owned[i].owner === 0)) regainedByRound6 = true;
    }
    observe?.(state);
    if (!isFinished(state) && (state.round !== round + 1 || state.round > maxRounds))
      throw new Error("Match failed to advance at seed " + seed);
    takenCount += taken.length;
    retained += taken.filter(([e, i]) => state.layers[e][i].owner === 0).length;
  }
  verifyCheckpoint(state);
  if (state.winner === null) noWinner++;
  else winners[state.winner]++;
  wins += Number(state.winner === 0);
  points += Number(state.winner === 0 && state.reason === "points");
  durations[state.round]++;
  phases[phase]++;
  endings[state.reason] = (endings[state.reason] ?? 0) + 1;
  captures += takenCount;
  held += retained;
  enemyAttacks += attacks;
  againstPlayer += targeted;
  const playerOutByRound4 = state.round <= 4 && state.layers.every(layer => layer.every(area => area.owner !== 0));
  opening.playerOutByRound4 += Number(playerOutByRound4);
  opening.lostByRound4 += Number(state.round <= 4 && state.winner !== 0);
  if (round4) {
    opening.reachedRound4++;
    opening.lockedAtRound4 += Number(round4.resourceLocked);
    if (round4.scoreGap < 0 && lossesBeforeRound4.size) {
      opening.behindAfterLoss++;
      opening.comebackWins += Number(state.winner === 0);
    }
  }
  if (round4AfterOrders) {
    opening.retainedApRound4++;
    opening.lockedWithSpareAp += Number(round4AfterOrders.resourceLocked);
  }
  if (format === "--matches") {
    console.log(JSON.stringify({ mode, opponents, style, seed, rules: state.rules, winner: state.winner, reason: state.reason,
      round: state.round, phase, captures: takenCount, held: retained, enemyAttacks: attacks, againstPlayer: targeted,
      round4, round4AfterOrders, round5, lostBeforeRound4: lossesBeforeRound4.size, regainedByRound6,
      playerOutByRound4 }));
  }
}
if (format === "csv") {
  const columns = [mode, count, first, size, wins, points, held, captures, againstPlayer, enemyAttacks];
  if (requestedStyle) columns.push(style);
  console.log(columns.join(","));
} else if (format === "--summary") {
  console.log(JSON.stringify({ mode, opponents, style, firstSeed, matchCount, wins, endings, winners,
    noWinner, opening, early: matchCount - durations[maxRounds], durations, phases, held, captures, againstPlayer, enemyAttacks }));
}
