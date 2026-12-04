import { expect, it } from "vitest";
import { execute } from "../src/combat";
import { economy, finishConstruction, income, invalid } from "../src/rules";
import { factionCapitals, isCapital, newGame, priorVictoryRules } from "../src/world";

function priorGame() {
  const state = newGame(81, 3);
  state.rules = priorVictoryRules;
  return state;
}

it("recovers every faction from zero ore, one unit per round up to three", () => {
  const state = priorGame();
  for (const faction of state.factions) faction.stock.ore = 0;
  for (let round = 1; round <= 5; round++) {
    for (const f of state.factions.keys())
      expect(income(state, f).ore).toBe(round <= 3 ? 1 : 0);
    economy(state);
    expect(state.factions.map(f => f.stock.ore)).toEqual(Array(4).fill(Math.min(3, round)));
  }
  expect(execute(state, { kind: "tower", e: 0, i: 0 })).toBe("");
  expect(state.factions[0].stock.ore).toBe(2);
  expect(income(state, 0).ore).toBe(1);
});

it.each([0, 1, 2])("accepts a single captured capital in era %i", era => {
  const state = priorGame();
  for (const layer of state.layers)
    for (const [i, region] of layer.entries())
      if (isCapital(state, i)) region.owner = -1;
  state.factions[0].stock.ore = 0;
  expect(income(state, 0).ore).toBe(0);
  state.layers[era][factionCapitals[3]].owner = 0;
  expect(income(state, 0).ore).toBe(1);
});

it("uses regular mine production as soon as the mine is completed", () => {
  const state = priorGame();
  state.active = 1;
  state.factions[1].stock.ore = 0;
  expect(income(state, 1).ore).toBe(1);
  const mine = { kind: "mine", e: 2, i: 2 };
  expect(execute(state, mine)).toBe("");
  const projected = structuredClone(state);
  finishConstruction(projected.layers[2][2]);
  expect(income(projected, 1).ore).toBe(2);
  economy(state);
  expect(income(state, 1).ore).toBe(2);
  expect(state.factions[1].stock.ore).toBe(2);
  economy(state);
  expect(state.factions[1].stock.ore).toBe(4);
});

it("restores a legal training action after two rounds of reserve income", () => {
  const state = priorGame();
  state.factions[0].stock.ore = 0;
  const train = { kind: "train", e: 0, i: 0 };
  expect(invalid(state, train)).toBe("shortage");
  economy(state);
  expect(invalid(state, train)).toBe("shortage");
  economy(state);
  expect(execute(state, train)).toBe("");
  expect(state.factions[0].stock.ore).toBe(0);
});

it("keeps the original economy for legacy snapshots", () => {
  const state = priorGame();
  delete state.difficulty;
  state.factions[0].stock.ore = 0;
  expect(income(state, 0).ore).toBe(0);
  economy(state);
  expect(state.factions[0].stock.ore).toBe(0);
});
