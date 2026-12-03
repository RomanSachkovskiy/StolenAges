import { decisionRandom, playerTurn, playstyles, type Playstyle } from "./playstyles";
import { endTurn, score } from "../src/round";
import {
  currentRules, difficulties, isFinished, maxRounds, newGame, scoreTarget,
  type OpponentCount, type State,
} from "../src/world";

const [mode, count, first, size, requestedStyle, format = "csv", ...extra] = process.argv.slice(2);
const style = (requestedStyle ?? (mode === "passive" ? "passive" : "control")) as Playstyle;
if (!playstyles.includes(style)) throw new Error("Unknown playstyle: " + style);
if (extra.length || !["csv", "--matches", "--summary"].includes(format))
  throw new Error("Expected csv, --matches (JSON lines) or --summary (JSON)");
const difficulty = mode === "legacy" || mode === "passive"
  ? "hard"
  : difficulties.find(value => value === mode);
if (!difficulty) throw new Error("Unknown difficulty: " + mode);
const opponents = Number(count) as OpponentCount;
const firstSeed = Number(first);
const matchCount = Number(size);
if (![1, 2, 3].includes(opponents) || !Number.isSafeInteger(firstSeed) || firstSeed < 0 ||
    !Number.isSafeInteger(matchCount) || matchCount < 1 || firstSeed + matchCount > 2 ** 32) {
  throw new Error("Expected 1–3 opponents and a nonempty uint32 seed range");
}

// Audit every checkpoint in detailed runs; a later valid winner must not mask a missed earlier win.
function verifyCheckpoint(state: State) {
  if (state.rules !== currentRules) return;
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
const winners = Array<number>(opponents + 1).fill(0);
const durations = Array<number>(maxRounds + 1).fill(0);
let wins = 0, captures = 0, held = 0, points = 0, noWinner = 0;
let enemyAttacks = 0, againstPlayer = 0;
for (let seed = firstSeed; seed < firstSeed + matchCount; seed++) {
  const state = newGame(seed, opponents, difficulty);
  if (mode === "legacy") {
    delete state.difficulty;
    delete state.rules;
  }
  const random = decisionRandom(seed);
  let phase: keyof typeof phases = "income";
  let retained = 0, takenCount = 0, attacks = 0, targeted = 0;
  while (!isFinished(state)) {
    const round = state.round;
    const taken: [number, number][] = [];
    playerTurn(state, taken, style, random, observe);
    if (isFinished(state)) phase = "playerOrder";
    const owners = state.layers.map(layer => layer.map(area => area.owner));
    endTurn(state, ({ action, f, outcome }, snapshot) => {
      observe?.(snapshot);
      if (isFinished(snapshot)) phase = "enemyOrder";
      if (action.kind === "march" && action.to !== undefined && outcome !== "moved") {
        attacks++;
        if (owners[action.e][action.to] === 0) targeted++;
        if (outcome === "captured") owners[action.e][action.to] = f;
      }
      if (action.kind === "outpost") owners[action.e][action.i] = f;
    });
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
  if (format === "--matches") {
    console.log(JSON.stringify({ mode, opponents, style, seed, winner: state.winner, reason: state.reason,
      round: state.round, phase, captures: takenCount, held: retained, enemyAttacks: attacks, againstPlayer: targeted }));
  }
}
if (format === "csv") {
  const columns = [mode, count, first, size, wins, points, held, captures, againstPlayer, enemyAttacks];
  if (requestedStyle) columns.push(style);
  console.log(columns.join(","));
} else if (format === "--summary") {
  console.log(JSON.stringify({ mode, opponents, style, firstSeed, matchCount, wins, endings, winners,
    noWinner, early: matchCount - durations[maxRounds], durations, phases, held, captures, againstPlayer, enemyAttacks }));
}
