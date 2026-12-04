import { expect, it } from "vitest";
import { execute } from "../src/combat";
import { endTurn, openingAllowsOrder } from "../src/round";
import { economy, income, invalid, reserveIncome } from "../src/rules";
import { newGame, type Difficulty } from "../src/world";

const empty = () => ({ food: 0, wood: 0, ore: 0, energy: 0 });

it.each([
  ["easy", 4, 3, 2], ["normal", 3, 2, 1], ["hard", 3, 2, 0],
] as const)("replenishes a surviving %s faction after regular income and upkeep", (mode, food, wood, ore) => {
  const s = newGame(8, 1, mode);
  for (const layer of s.layers) {
    for (const area of layer) {
      area.owner = -1;
      area.army = null;
    }
  }
  s.layers[0][1].owner = 1;
  s.layers[0][1].army = { owner: 1, hp: 10, level: 1, moves: 1, kind: "infantry" };
  s.factions[0].stock = empty();
  s.factions[1].stock = empty();
  const gains = income(s, 1);
  expect(gains).toEqual({ ...empty(), food: -1 });
  expect(reserveIncome(s, 1, gains)).toEqual({ food, wood, ore, energy: 0 });
  economy(s);
  expect(s.factions[1].stock).toEqual({ food, wood, ore, energy: 0 });
  expect(s.factions[0].stock).toEqual(empty());
  s.factions[1].stock.wood = 11;
  expect(reserveIncome(s, 1, income(s, 1)).wood).toBe(0);
});

it("tops up only actual shortages and applies easy relief after a net loss of land", () => {
  const s = newGame(8, 2, "easy");
  s.factions[0].stock = { ...empty(), food: 1 };
  s.layers[0][1].owner = 2;
  const preview = { ...empty(), wood: 2, ore: 2 };
  expect(reserveIncome(s, 0, preview)).toEqual({ food: 4, wood: 2, ore: 0, energy: 0 });
  s.layers[0][4].owner = 0;
  expect(reserveIncome(s, 0, preview)).toEqual({ food: 3, wood: 1, ore: 0, energy: 0 });
});

it("can pay for an emergency infantry order after a single hard-mode income", () => {
  const s = newGame(8, 2, "hard");
  for (const layer of s.layers) {
    for (const area of layer) {
      if (area.owner === 0) area.owner = -1;
      if (area.army?.owner === 0) area.army = null;
    }
  }
  s.layers[0][1].owner = 0;
  s.factions[0].stock = empty();
  const order = { kind: "infantry", e: 0, i: 1 };
  expect(invalid(s, order)).toBe("shortage");
  economy(s);
  expect(execute(s, order)).toBe("");
  expect(s.layers[0][1].army?.owner).toBe(0);
});

function border(mode: Difficulty) {
  const s = newGame(8, 3, mode);
  s.active = 1;
  s.layers[0][2].army = { owner: 1, kind: "infantry", hp: 10, level: 4, moves: 1 };
  return s;
}

it("allows only recapture of the active rival's starting holdings on early easy turns", () => {
  const s = border("easy");
  const area = { kind: "march", i: 2, e: 0, to: 1 };
  expect(openingAllowsOrder(s, area)).toBe(false);
  s.layers[0][3].owner = 0;
  s.layers[0][3].army = null;
  expect(openingAllowsOrder(s, { ...area, to: 3 })).toBe(true);
  s.layers[0][1].owner = 2;
  expect(openingAllowsOrder(s, area)).toBe(true);
});

it.each([["easy", 4, 1], ["normal", 3, 2]] as const)(
  "shares the %s limit across rivals and resets it for the next turn", (mode, round, limit) => {
    const s = border(mode);
    s.round = round;
    s.playerCapturesThisRound = limit - 1;
    const target = { kind: "march", i: 2, e: 0, to: 1 };
    expect(openingAllowsOrder(s, target)).toBe(true);
    expect(execute(s, target)).toBe("");
    expect(s.playerCapturesThisRound).toBe(limit);
    s.active = 2;
    s.layers[1][2].army = { owner: 2, kind: "infantry", hp: 10, level: 4, moves: 1 };
    expect(openingAllowsOrder(s, { ...target, e: 1 })).toBe(false);
    s.active = 0;
    endTurn(s);
    expect(s.playerCapturesThisRound).toBe(0);
    expect(s.playerTurnStartLand).toBe(s.layers.flat().filter(r => r.owner === 0).length);
  },
);
