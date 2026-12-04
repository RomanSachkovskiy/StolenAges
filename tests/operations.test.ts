import { expect, it } from "vitest";
import { execute } from "../src/combat";
import { breakthroughOrders, planOperation, targetOperations } from "../src/operations";
import { actionPoints, invalid } from "../src/rules";
import { newGame, priorVictoryRules } from "../src/world";

it("recommends a unit from the target without consuming rolls, AP or movement", () => {
  const match = newGame(42, 1);
  match.layers[0][6].army = { ...match.layers[0][0].army!, hp: 1 };
  const initial = structuredClone(match);
  const plans = targetOperations(match, 0, 2);
  expect(plans.map(plan => plan.origin)).toEqual([0, 6]);
  expect(plans[0].forecast?.alwaysCapture).toBe(true);
  expect(plans[1].forecast?.canCapture).toBe(false);
  expect(targetOperations(match, 1, 2)).toEqual([]);
  expect(match).toEqual(initial);
});

it("prefers safe progress over an adjacent attack that would destroy the unit", () => {
  const match = newGame(42, 1);
  match.ap = 1;
  match.layers[0][6].army = { ...match.layers[0][0].army!, hp: 1 };
  const [recommended, other] = targetOperations(match, 0, 2);
  expect(recommended.origin).toBe(0);
  expect(recommended.order?.to).toBe(1);
  expect(other.order?.to).toBe(2);
  expect(other.forecast?.canCapture).toBe(false);
});

it("uses the same legal two-edge order from both panels and claims only its endpoint", () => {
  const match = newGame(42, 1);
  match.layers[0][1].owner = -1;
  const plan = planOperation(match, 0, 0, 5);
  expect(targetOperations(match, 0, 5)[0]).toEqual(plan);
  expect(plan.path).toEqual([0, 1, 5]);
  expect(plan.order).toEqual({ kind: "breakthrough", e: 0, i: 0, to: 5, path: [1, 5] });
  expect(breakthroughOrders(match, 0, 0)).toContainEqual(plan.order);
  expect(breakthroughOrders(match, 0, 0).every(order => !invalid(match, order))).toBe(true);
  expect(execute(match, plan.order!)).toBe("");
  expect(match.ap).toBe(1);
  expect(match.layers[0][5].army?.moves).toBe(0);
  expect(match.layers[0][5].owner).toBe(0);
  expect(match.layers[0][1].owner).toBe(-1);
});

it("stages a distant order at a safe intermediate region and recomputes when blocked", () => {
  const match = newGame(42, 1);
  match.ap = 1;
  match.layers[0][0].army!.hp = 1;
  match.layers[0][1].owner = 1;
  const route = planOperation(match, 0, 0, 5);
  expect(route.path).toEqual([0, 4, 5]);
  expect(route.order).toEqual({ kind: "march", e: 0, i: 0, to: 4 });
  match.layers[0][4].army = { ...match.layers[0][3].army! };
  expect(planOperation(match, 0, 0, 5).order?.to).toBe(1);
  match.layers[0][1].structures[0] = { kind: "wall", level: 0, pending: "build" };
  expect(planOperation(match, 0, 0, 5).reason).toBe("noRoute");
  expect(planOperation(match, 0, 0, 1).order?.to).toBe(1);
});

it("bounds the executable segment by AP and the three-edge limit, and preserves legacy marches", () => {
  const match = newGame(42, 1);
  for (const budget of [1, 2, 3, 5]) {
    match.ap = budget;
    const plan = planOperation(match, 0, 0, 11);
    expect(plan.path.at(-1)).toBe(11);
    expect(plan.order?.to).not.toBe(11);
    expect(actionPoints(plan.order!.kind, plan.order!.path)).toBe(Math.min(3, budget));
  }
  match.rules = priorVictoryRules;
  expect(breakthroughOrders(match, 0, 0)).toEqual([]);
  const old = planOperation(match, 0, 0, 5);
  expect(old.order?.kind).toBe("march");
  expect(old.order?.to).not.toBe(5);
  const adjacent = planOperation(match, 0, 0, 4);
  expect(execute(match, adjacent.order!)).toBe("");
  expect(match.layers[0][4].owner).toBe(-1);
});
