import { expect, it } from "vitest";
import { previewOrder } from "../src/combat";
import { score } from "../src/victory";
import { victoryThreats } from "../src/victory-preview";
import { newGame, priorVictoryRules, scoreTarget } from "../src/world";

it("identifies a legal scoring order using its net score after paying the cost", () => {
  const match = newGame(7, 3);
  match.layers.flat().forEach((area, i) => {
    area.owner = i < 24 ? 1 : 0;
    area.city = 0;
    area.army = null;
  });
  match.layers[0][0].city = 1;
  match.layers[0][3].city = 3;
  match.factions[1].stock = { food: 3, wood: 5, ore: 2, energy: 0 };
  const before = structuredClone(match);
  const [threat] = victoryThreats(match);
  expect(threat.faction).toBe(1);
  expect(threat.reason).toBe("scoreTarget");
  expect(score(match, 1).total).toBeLessThan(scoreTarget(3));
  const result = previewOrder({ ...match, active: 1 }, threat.action)!;
  expect(result.winner).toBe(1);
  expect(match).toEqual(before);
  match.factions[1].stock = { food: 0, wood: 0, ore: 0, energy: 0 };
  expect(victoryThreats(match)).toEqual([]);
});

it("warns about the last holding even when rivals are far from the score target", () => {
  const s = newGame(1, 2);
  for (const area of s.layers.flat()) {
    if (area.owner === 0) area.owner = -1;
    area.army = null;
  }
  s.layers[0][1].owner = 0;
  s.layers[0][2].army = { owner: 1, kind: "infantry", level: 4, hp: 10, moves: 1 };
  const [threat] = victoryThreats(s);
  expect(threat).toMatchObject({
    faction: 1, action: { kind: "march", e: 0, i: 2, to: 1 }, reason: "playerEliminated",
  });
  s.layers[0][2].army.hp = 1;
  expect(victoryThreats(s)).toEqual([]);
  delete s.rules;
  expect(victoryThreats(s)).toEqual([]);
});

it("shows a real breakthrough threat and suppresses a capture the opening policy forbids", () => {
  const match = newGame(23, 2, "easy");
  for (const layer of match.layers) {
    for (const region of layer) {
      if (region.owner === 0) region.owner = -1;
      region.army = null;
    }
  }
  match.layers[0][1].owner = 0;
  match.layers[0][3].army = { owner: 1, kind: "ranged", hp: 10, level: 4, moves: 1 };
  expect(victoryThreats(match)).toEqual([]);
  match.round = 6;
  expect(victoryThreats(match)[0]).toMatchObject({
    faction: 1, action: { e: 0, i: 3, kind: "breakthrough", path: [2, 1], to: 1 },
    reason: "playerEliminated",
  });
  match.rules = priorVictoryRules;
  expect(victoryThreats(match)).toEqual([]);
});
