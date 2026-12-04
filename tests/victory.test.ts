import { expect, it } from "vitest";
import { resolveVictory } from "../src/victory";
import { execute, previewOrder } from "../src/combat";
import { endTurn, score } from "../src/round";
import { isFinished, newGame, priorVictoryRules, scoreTarget } from "../src/world";

function nearTarget() {
  const s = newGame(84, 3);
  const map = s.layers.flat();
  map.forEach((region, i) => {
    region.owner = i < 22 ? 0 : i < 25 ? i - 21 : -1;
    region.city = 0;
    region.army = null;
  });
  map[0].city = 1;
  map[1].city = 2;
  s.factions[0].stock = { food: 120, wood: 120, ore: 120, energy: 120 };
  return s;
}

it("reaches the common target immediately after a valid first-round order", () => {
  expect(([1, 2, 3] as const).map(scoreTarget)).toEqual([77, 65, 60]);
  const s = nearTarget();
  expect(score(s, 0).total).toBe(59);
  expect(execute(s, { kind: "city", e: 0, i: 0 })).toBe("");
  expect([s.round, s.winner, s.reason]).toEqual([1, 0, "scoreTarget"]);
  expect(execute(s, { kind: "city", e: 0, i: 0 })).toBe("ended");
});

it("checks points after shared income before beginning the next round", () => {
  const s = nearTarget();
  s.layers[0][0].city = 4;
  s.factions[0].stock = { food: 0, wood: 0, ore: 0, energy: 0 };
  s.factions[0].tech = ["training"];
  for (const faction of s.factions.slice(1)) faction.stock = { ...s.factions[0].stock };
  expect(score(s, 0).total).toBe(58);
  endTurn(s);
  expect(s.log).toHaveLength(0);
  expect(s.round).toBe(1);
  expect([s.winner, s.reason]).toEqual([0, "scoreTarget"]);
});

it("awards conquest ahead of a simultaneous points win for either faction", () => {
  for (const f of [0, 1]) {
    const s = newGame(5, 1);
    for (const region of s.layers.flat()) {
      region.owner = f;
      region.city = 2;
      region.army = null;
    }
    const layer = s.layers[0];
    layer[0].army = { owner: f, kind: "infantry", hp: 10, level: 4, moves: 1 };
    layer[1].city = 0;
    layer[1].owner = 1 - f;
    s.active = f;
    expect(execute(s, { kind: "march", i: 0, to: 1, e: 0 })).toBe("");
    expect(score(s, f).total).toBeGreaterThan(scoreTarget(1));
    expect([s.winner, s.reason]).toEqual([f, "conquest"]);
  }
});

it("26 regions alone do not end a new match", () => {
  const s = nearTarget();
  const map = s.layers.flat();
  for (const area of map) area.city = 0;
  for (const i of [25, 26, 27, 28]) map[i].owner = 0;
  for (const faction of s.factions)
    faction.stock = { food: 0, wood: 0, ore: 0, energy: 0 };
  endTurn(s);
  expect(score(s, 0).land).toBe(26);
  expect(isFinished(s)).toBe(false);
});

it("previews a score-winning order without spending resources or advancing the match", () => {
  const s = nearTarget();
  const before = structuredClone(s);
  const projected = previewOrder(s, { kind: "city", e: 0, i: 0 });
  expect(projected?.reason).toBe("scoreTarget");
  expect(previewOrder(s, { kind: "march", e: 0, i: 0, to: 1 })).toBeNull();
  expect(s).toEqual(before);
});

it("awards an AI its immediate win without letting subsequent rivals act", () => {
  const s = nearTarget();
  // Exchange player and first rival seats without changing geography or ownership totals.
  for (const layer of s.layers) for (const area of layer) {
    if (area.owner === 0) area.owner = 1;
    else if (area.owner === 1) area.owner = 0;
  }
  [s.factions[0], s.factions[1]] = [s.factions[1], s.factions[0]];
  s.active = 1;
  expect(execute(s, { kind: "city", e: 0, i: 0 })).toBe("");
  expect([s.winner, s.reason]).toEqual([1, "scoreTarget"]);
  s.active = 0;
  endTurn(s);
  expect(s.log).toHaveLength(1);
});

it("resolves simultaneous income targets by score, then strategic terrain and cities", () => {
  const s = newGame(57, 2);
  for (const region of s.layers.flat()) {
    region.owner = -1;
    region.city = 0;
    region.army = null;
  }
  // Region 5 is a crossing. Equal lands, total points and city counts.
  for (const layer of s.layers) {
    for (const i of [0, 1, 2]) {
      layer[i].owner = 0;
      layer[i].city = 4;
    }
    for (const i of [3, 4, 5]) {
      layer[i].owner = 1;
      layer[i].city = 4;
    }
    layer[8].owner = 2;
  }
  expect(score(s, 1).total).toBe(score(s, 0).total);
  expect(score(s, 1).passes).toBeGreaterThan(score(s, 0).passes);
  expect(resolveVictory(s, true)).toBe(true);
  expect([s.winner, s.reason]).toEqual([1, "scoreTarget"]);
});

it("replays the 0.4.0 conquest from an unmodified starting map", () => {
  const match = newGame(11, 1, "easy");
  match.rules = priorVictoryRules;
  const order = (kind: string, e: number, i: number) => ({ kind, e, i });
  const march = (e: number, i: number, to: number) => ({ kind: "march", e, i, to });
  // Open a second front in the Present, then use Logistics to reach all three capitals.
  const turns = [
    [order("barracks", 1, 1), order("infantry", 1, 1), march(1, 1, 2)],
    [order("training", 0, 0), order("infantry", 2, 0), march(0, 0, 1)],
    [march(0, 1, 2), order("infantry", 1, 1), march(2, 0, 1)],
    [march(2, 1, 2), order("logistics", 0, 0), order("train", 1, 1)],
    [march(1, 1, 2), march(1, 2, 3), order("infantry", 0, 0)],
    [march(2, 2, 6), march(2, 6, 7), march(0, 0, 1)],
    [march(2, 7, 3), order("train", 0, 1), march(0, 1, 2)],
    [order("train", 0, 2), march(0, 2, 3), order("barracks", 2, 6)],
    [order("infantry", 2, 6), march(2, 6, 5), march(2, 5, 1)],
    [march(2, 1, 2), order("train", 2, 2), march(2, 2, 1)],
    [march(2, 1, 0)],
  ];
  for (const [index, actions] of turns.entries()) {
    expect(match.round).toBe(index + 1);
    for (const action of actions) {
      expect(execute(match, action)).toBe("");
      expect(score(match, 0).total).toBeLessThan(scoreTarget(1));
    }
    if (index < turns.length - 1) endTurn(match);
  }
  expect([match.winner, match.reason, score(match, 1).land]).toEqual([0, "conquest", 0]);
});
