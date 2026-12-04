import { expect, it } from "vitest";
import { attackForecast, execute, powers, previewOrder } from "../src/combat";
import { invalid } from "../src/rules";
import { newGame, priorVictoryRules, type Action } from "../src/world";

const march = { kind: "march", i: 0, e: 0, to: 1 };
const breakthrough: Action = { kind: "breakthrough", e: 0, i: 0, path: [1, 2, 6], to: 6 };

it("spends AP per crossed edge, leaves the interior alone and occupies the landing", () => {
  const s = newGame(9, 1);
  s.layers[0][1].owner = -1;
  expect(execute(s, breakthrough)).toBe("");
  expect(s.ap).toBe(0);
  expect([1, 2, 6].map(i => s.layers[0][i].owner)).toEqual([-1, 1, 0]);
  expect(s.layers[0][6].army?.moves).toBe(0);
  expect(s.log[0].outcome).toBe("captured");
  expect(s.log[0].action.path).not.toBe(breakthrough.path);
});

it.each(["tower", "wall", "fortifiedBridge"])("blocks passage through an enemy %s even during construction", kind => {
  const s = newGame(9, 1);
  s.layers[0][2].structures[0] = { kind, level: 1, pending: "build" };
  const before = structuredClone(s);
  expect(execute(s, breakthrough)).toBe("blockedPath");
  expect(s).toEqual(before);
});

it("rejects loops, missing landmarks, malformed terrain and insufficient AP", () => {
  const s = newGame(9, 1);
  for (const path of [[1, 0, 4], [2, 6], [1, 2, 3, 7], [], [4, 12]]) {
    expect(invalid(s, { ...breakthrough, path, to: path.at(-1) })).toBe("invalidPath");
  }
  expect(invalid(s, { ...breakthrough, to: 1 })).toBe("invalidPath");
  s.layers[0][2].army = { ...s.layers[0][0].army! };
  expect(invalid(s, breakthrough)).toBe("blockedPath");
  s.layers[0][2].army = null;
  s.layers[0][2].city = 1;
  expect(invalid(s, breakthrough)).toBe("blockedPath");
  s.ap = 2;
  expect(invalid(s, breakthrough)).toBe("noAP");
});

it("uses the current army and Logistics once even if two or three edges were crossed", () => {
  const s = newGame(9, 2);
  s.layers[0][0].army!.moves = 0;
  expect(invalid(s, breakthrough)).toBe("spent");
  s.factions[0].tech.push("logistics");
  expect(execute(s, breakthrough)).toBe("");
  expect(s.ap).toBe(2);
  expect(s.factions[0].extraMarch).toBe(false);
  expect(invalid(s, { kind: "march", e: 0, i: 6, to: 2 })).toBe("spent");
});

it("retreats to the origin and cannot initiate a remote siege", () => {
  const s = newGame(46, 1);
  s.layers[0][6].owner = 1;
  s.layers[0][6].city = 3;
  s.layers[0][6].structures[0] = { kind: "wall", level: 1, pending: null };
  const before = structuredClone(s);
  const pred = attackForecast(s, breakthrough);
  const after = previewOrder(s, breakthrough)!;
  expect(s).toEqual(before);
  expect(pred.canCapture).toBe(false);
  expect(after.log[0].outcome).toBe("retreated");
  expect(execute(s, breakthrough)).toBe("");
  expect(s.log[0].outcome).toBe("retreated");
  expect(s.layers[0][0].army?.moves).toBe(0);
  expect(s.layers[0][6].siege).toBeNull();
  expect(s.layers[0][6].owner).toBe(1);
});

it("only 0.4.1 adds neutral occupation, breakthroughs and updated class bonuses", () => {
  const old = newGame(10, 1);
  old.rules = priorVictoryRules;
  old.layers[0][1].owner = -1;
  const fresh = newGame(10, 1);
  fresh.layers[0][1].owner = -1;
  expect(invalid(old, breakthrough)).toBe("unknown");
  expect(execute(old, march)).toBe("");
  expect(execute(fresh, march)).toBe("");
  expect(old.layers[0][1].owner).toBe(-1);
  expect(fresh.layers[0][1].owner).toBe(0);
  for (const state of [old, fresh]) {
    const layer = state.layers[0];
    layer[1].army!.kind = "ranged";
    for (const i of [4, 5]) {
      layer[i].owner = 1;
      layer[i].army = { owner: 1, hp: 10, level: 1, moves: 1, kind: "infantry" };
    }
  }
  const plains = { kind: "march", e: 0, i: 1, to: 4 };
  expect(powers(fresh, plains).attack - powers(old, plains).attack).toBe(1);
  expect(powers(fresh, plains).defense - powers(old, plains).defense).toBe(2);
  for (const state of [old, fresh])
    state.layers[0][1].army = { owner: 1, hp: 10, moves: 1, level: 1, kind: "infantry" };
  expect(powers(fresh, { ...plains, i: 4, to: 1 }).defense - powers(old, { ...plains, i: 4, to: 1 }).defense).toBe(1);
});

it("recruits one standard-cost infantry on remaining land only with no units or usable base", () => {
  const s = newGame(1, 2);
  for (const layer of s.layers) {
    for (const area of layer) {
      if (area.owner === 0) area.owner = -1;
      if (area.army?.owner === 0) area.army = null;
    }
  }
  const layer = s.layers[0];
  layer[1].owner = 0;
  layer[5].owner = 0;
  const order = { kind: "infantry", e: 0, i: 1 };
  const legacy = structuredClone(s);
  legacy.rules = priorVictoryRules;
  expect(invalid(legacy, order)).toBe("needBarracks");
  layer[5].structures[0] = { kind: "barracks", pending: null, level: 1 };
  expect(invalid(s, order)).toBe("needBarracks");
  layer[5].structures[0] = null;
  expect(invalid(s, { ...order, kind: "ranged" })).toBe("needBarracks");
  const stock = { ...s.factions[0].stock };
  expect(execute(s, order)).toBe("");
  expect(s.factions[0].stock).toEqual({ ...stock, wood: stock.wood - 2, food: stock.food - 3 });
  expect(layer[1].army?.owner).toBe(0);
  expect(invalid(s, { ...order, i: 5 })).toBe("needBarracks");
});

it("counts a rival breakthrough only when the landing actually belonged to the player", () => {
  for (const owner of [-1, 0]) {
    const s = newGame(88, 2);
    s.active = 1;
    s.layers[0][1].owner = owner;
    const raid: Action = { kind: "breakthrough", e: 0, i: 3, path: [2, 1], to: 1 };
    const seen = previewOrder(s, raid)!;
    expect(s.playerCapturesThisRound).toBe(0);
    expect(execute(s, raid)).toBe("");
    expect(s.layers[0][1].owner).toBe(1);
    expect(s.playerCapturesThisRound).toBe(Number(owner === 0));
    expect(seen.playerCapturesThisRound).toBe(s.playerCapturesThisRound);
  }
});
