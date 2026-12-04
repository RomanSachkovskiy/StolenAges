import { expect, it } from "vitest";
import { execute } from "../src/combat";
import { availableFollowUp, suggestManeuver } from "../src/maneuver";
import { endTurn } from "../src/round";
import { maxRounds, newGame } from "../src/world";

it("previews a two-turn maneuver without spending resources, actions or random rolls", () => {
  const match = newGame(42, 1);
  // Keep the staging route clear while the rival makes genuine orders in another era.
  match.layers[2][3].army = match.layers[0][3].army;
  match.layers[0][3].army = null;
  const original = structuredClone(match);
  const plan = suggestManeuver(match, { e: 0, i: 0 })!;
  expect(match).toEqual(original);
  expect(plan.move).toEqual({ kind: "march", e: 0, i: 0, to: 1 });
  expect(plan.attack).toEqual({ kind: "march", e: 0, i: 1, to: 2 });
  expect(execute(match, plan.move)).toBe("");
  expect(match.ap).toBe(original.ap - 1);
  expect(match.layers[0][1].army?.moves).toBe(0);
  expect(availableFollowUp(match, plan)).toBeUndefined();
  // Rival cannot afford new construction/recruitment. Its existing army still plays.
  match.factions[1].stock = { food: 0, wood: 0, ore: 0, energy: 0 };
  endTurn(match);
  expect(availableFollowUp(match, plan)).toEqual(plan.attack);
  const ap = match.ap;
  expect(execute(match, plan.attack)).toBe("");
  expect(match.ap).toBe(ap - 1);
  expect(match.log.some(order => order.f === 1)).toBe(true);
});

it("rechecks enemy ownership, survival odds and the staging unit on the next turn", () => {
  const match = newGame(8, 1);
  const plan = suggestManeuver(match, { e: 0, i: 0 })!;
  execute(match, plan.move);
  match.round++;
  const stage = match.layers[0][plan.attack.i];
  const target = match.layers[0][plan.attack.to];
  stage.army!.moves = 1;
  expect(availableFollowUp(match, plan)).toEqual(plan.attack);
  target.owner = 0;
  expect(availableFollowUp(match, plan)).toBeUndefined();
  target.owner = -1;
  expect(availableFollowUp(match, plan)).toBeUndefined();
  target.owner = 1;
  stage.army!.hp = 1;
  expect(availableFollowUp(match, plan)).toBeUndefined();
  stage.army = null;
  expect(availableFollowUp(match, plan)).toBeUndefined();
});

it("omits plans when the first move is illegal or no future turn exists", () => {
  const match = newGame(8, 1);
  const origin = { e: 0, i: 0 };
  match.reason = "playerEliminated";
  expect(suggestManeuver(match, origin)).toBeUndefined();
  match.reason = "";
  match.ap = 0;
  expect(suggestManeuver(match, origin)).toBeUndefined();
  match.ap = 1;
  match.layers[0][0].army!.moves = 0;
  expect(suggestManeuver(match, origin)).toBeUndefined();
  match.layers[0][0].army!.moves = 1;
  match.round = maxRounds;
  expect(suggestManeuver(match, origin)).toBeUndefined();
});
