import { expect, it } from "vitest";
import { execute } from "../src/combat";
import {
  newReplay,
  parseReplay,
  recordFrame,
  restoreState,
} from "../src/replay";
import { ai, endTurn, resolveTurn, score } from "../src/round";
import { maxRounds, newGame } from "../src/world";

it("restores game state and the full journal before and after the opponent display", () => {
  const match = newGame(12, 3);
  const replay = newReplay(match);
  execute(match, { kind: "tower", e: 0, i: 0 });
  recordFrame(replay, match);
  expect(restoreState(replay)).toEqual(match);
  expect(restoreState(replay, 0)).toEqual(newGame(12, 3));
  const resolution = resolveTurn(match);
  for (const { state, entry } of resolution.orders)
    recordFrame(replay, state, entry);
  recordFrame(replay, resolution.result, null);
  expect(restoreState(replay)).toEqual(resolution.result);
});

it("accepts a finished match and rejects corrupted, unfinished and unsupported replays", () => {
  const initial = newGame(7, 1);
  const replay = newReplay(initial);
  expect(() => parseReplay(JSON.stringify(replay))).toThrow();
  initial.round = maxRounds;
  // A shortened fixture still includes every round transition.
  for (let round = 2; round <= maxRounds; round++) {
    initial.round = round;
    recordFrame(replay, initial, null);
  }
  const { orders, result } = resolveTurn(initial);
  for (const { state, entry } of orders) recordFrame(replay, state, entry);
  recordFrame(replay, result, null);
  const text = JSON.stringify(replay);
  expect(parseReplay(text)).toEqual(replay);
  expect(restoreState(parseReplay(text))).toEqual(result);
  expect(() => parseReplay("{broken")).toThrow();
  expect(() =>
    parseReplay(text.replace('"version":1', '"version":9')),
  ).toThrow();
  for (const difficulty of ["easy", "unsupported", null, undefined]) {
    const changed = JSON.parse(text);
    changed.frames.at(-1).state.difficulty = difficulty;
    expect(() => parseReplay(JSON.stringify(changed))).toThrow();
  }
  const changed = structuredClone(replay);
  changed.frames.at(-1)!.state.layers[0][0].structures[0] = {
    kind: "unknown",
    level: -5,
    pending: null,
  };
  expect(() => parseReplay(JSON.stringify(changed))).toThrow();
});

it.each([
  { opponents: 1, rng: 2384045538, scores: [54, 66] },
  { opponents: 2, rng: 2229205143, scores: [41, 44, 44] },
  { opponents: 3, rng: 1413775423, scores: [28, 83, 12, 14] },
] as const)("continues v0.3.0 saves with $opponents opponents", ({ opponents, rng, scores }) => {
  // Seed 71 reference outcomes from the v0.3.0 release (2dbf19a).
  const start = newGame(71, opponents);
  delete start.difficulty;
  delete start.rules;
  const state = restoreState(newReplay(start));
  while (state.winner === null) {
    ai(state);
    if (state.winner === null) endTurn(state);
  }
  expect(state.rng).toBe(rng);
  expect(state.factions.map((_, f) => score(state, f).total)).toEqual(scores);
});

it.each([
  { opponents: 1, difficulty: "easy", rng: 3846856548, scores: [57, 45] },
  { opponents: 2, difficulty: "normal", rng: 916906007, scores: [32, 56, 26] },
  { opponents: 3, difficulty: "hard", rng: 3440293797, scores: [26, 62, 36, 41] },
] as const)("continues the earlier 0.4 draft at $difficulty", ({ opponents, difficulty, rng, scores }) => {
  const match = newGame(71, opponents, difficulty);
  delete match.rules;
  const state = restoreState(newReplay(match));
  while (state.winner === null) {
    ai(state);
    if (state.winner === null) endTurn(state);
  }
  expect(state.rng).toBe(rng);
  expect(state.factions.map((_, f) => score(state, f).total)).toEqual(scores);
});

it("imports a player elimination without declaring a winner and rejects changes after the result", () => {
  const state = newGame(85, 2);
  const replay = newReplay(state);
  state.round++;
  state.reason = "playerEliminated";
  recordFrame(replay, state, null);
  const text = JSON.stringify(replay);
  expect(restoreState(parseReplay(text))).toEqual(state);
  for (const change of [
    { winner: 1 }, { reason: "" }, { rules: "unknown" }, { rules: undefined },
    { difficulty: undefined }, { opponents: 1 },
  ]) {
    const changed = JSON.parse(text);
    Object.assign(changed.frames.at(-1).state, change);
    expect(() => parseReplay(JSON.stringify(changed))).toThrow();
  }
  state.reason = "conquest";
  state.winner = 2;
  recordFrame(replay, state, null);
  expect(() => parseReplay(JSON.stringify(replay))).toThrow();
});

it("validates the victory reason against the recorded rules", () => {
  const match = newGame(120, 2);
  const replay = newReplay(match);
  match.round++;
  match.winner = 0;
  recordFrame(replay, match, null);
  const terminal = replay.frames.at(-1)!.state;
  for (const reason of ["conquest", "scoreTarget", "points"]) {
    terminal.reason = reason;
    expect(parseReplay(JSON.stringify(replay))).toEqual(replay);
  }
  terminal.reason = "domination";
  expect(() => parseReplay(JSON.stringify(replay))).toThrow();
  for (const { state } of replay.frames) delete state.rules;
  expect(parseReplay(JSON.stringify(replay))).toEqual(replay);
  terminal.reason = "scoreTarget";
  expect(() => parseReplay(JSON.stringify(replay))).toThrow();
});
