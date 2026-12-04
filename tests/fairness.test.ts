import { expect, it } from "vitest";
import { execute } from "../src/combat";
import { newReplay, recordFrame, restoreState } from "../src/replay";
import { endTurn, score } from "../src/round";
import { hasHoldings, invalid } from "../src/rules";
import { maxRounds, newGame, priorVictoryRules, isFinished, techs, type OpponentCount } from "../src/world";

function lastArmyAtBorder(opponents: OpponentCount) {
  const s = newGame(42, opponents);
  for (const layer of s.layers) {
    for (const area of layer) {
      if (area.owner === 1) area.owner = -1;
      if (area.army?.owner === 1) area.army = null;
    }
  }
  const border = s.layers[0][1];
  border.owner = 1;
  border.army = { kind: "ranged", level: 1, hp: 2, moves: 1, owner: 1 };
  s.layers[0][2].owner = 1; // An ordinary mine remains behind the border.
  s.layers[0][0].army!.level = 4;
  return s;
}

const attack = { kind: "march", i: 0, to: 1, e: 0 };

it("keeps a rival in play with just one ordinary province", () => {
  const s = lastArmyAtBorder(1);
  expect(execute(s, attack)).toBe("");
  expect(hasHoldings(s, 1)).toBe(false);
  expect(s.layers[0][2].owner).toBe(1);
  expect(isFinished(s)).toBe(false);
});

it("an eliminated rival gets no further orders, cannot win on points, and stays eliminated on load", () => {
  const s = lastArmyAtBorder(2);
  s.layers[0][2].owner = -1;
  s.layers[1][2].army = { owner: 1, kind: "ranged", level: 1, hp: 10, moves: 1 };
  s.layers[1][1].siege = { owner: 1, from: 2, progress: 1 };
  const replay = newReplay(s);
  expect(execute(s, attack)).toBe("");
  expect(s.layers[1][2].army).toBeNull();
  expect(s.layers[1][1].siege).toBeNull();
  expect(s.winner).toBeNull();
  recordFrame(replay, s);
  const resumed = restoreState(replay);
  // An old stockpile and research are still visible but do not grant eligibility.
  resumed.factions[1].tech = [...techs];
  resumed.factions[1].stock = { food: 30, wood: 30, ore: 30, energy: 30 };
  // Faction 2 can spend no resources in this last round.
  resumed.factions[2].stock = { food: 0, wood: 0, ore: 0, energy: 0 };
  resumed.round = maxRounds;
  endTurn(resumed);
  expect(resumed.log.some(entry => entry.f === 1)).toBe(false);
  expect([0, 2]).toContain(resumed.winner);
  expect(score(resumed, 1).total).toBeGreaterThan(score(resumed, resumed.winner!).total);
});

it("keeps the previous elimination rules for a continued v0.3 duel", () => {
  const s = lastArmyAtBorder(1);
  delete s.difficulty;
  delete s.rules;
  expect(execute(s, attack)).toBe("");
  expect(s.winner).toBeNull();
  expect(s.layers[0][2].owner).toBe(1);
});

it("continues v0.4.0 neutral marches without awarding ownership", () => {
  const s = newGame(4, 1);
  s.rules = priorVictoryRules;
  s.layers[0][1].owner = -1;
  expect(execute(s, attack)).toBe("");
  expect(s.layers[0][1].owner).toBe(-1);
  expect(s.layers[0][1].army?.owner).toBe(0);
  s.active = 1;
  expect(invalid(s, { kind: "outpost", i: 1, e: 0 })).toBe("enemy");
});

it("records a personal defeat without a champion when two rivals still own land", () => {
  const s = newGame(42, 2);
  for (const layer of s.layers)
    for (const area of layer)
      if (area.owner === 0) area.owner = -1;
  s.layers[0][0].army!.hp = 1;
  s.layers[0][1].owner = 2;
  s.layers[0][1].city = 3;
  expect(execute(s, attack)).toBe("");
  expect(s.reason).toBe("playerEliminated");
  expect(s.winner).toBeNull();
  expect(isFinished(s)).toBe(true);
  const final = structuredClone(s);
  expect(execute(s, attack)).toBe("ended");
  endTurn(s);
  expect(s).toEqual(final);
});
