import { expect, it } from "vitest";
import { execute, powers, attackForecast } from "../src/combat";
import { actionPoints } from "../src/rules";
import { ai, endTurn, score } from "../src/round";
import { newReplay, restoreState } from "../src/replay";
import { actionsPerTurn, difficulties, isFinished, newGame } from "../src/world";

for (const difficulty of difficulties) {
  it.each([1, 2, 3] as const)(difficulty + " gives all factions the same budget with %i opponents", (opponents) => {
    const state = restoreState(newReplay(newGame(21, opponents, difficulty)));
    const budget = actionsPerTurn(opponents);
    expect(state.difficulty).toBe(difficulty);
    while (!isFinished(state)) {
      expect(state.ap).toBe(budget);
      const remaining = state.factions.map(() => budget);
      const check: NonNullable<Parameters<typeof ai>[1]> = (entry, snapshot) => {
        remaining[entry.f] -= actionPoints(entry.action.kind, entry.action.path);
        expect(snapshot.ap).toBe(remaining[entry.f]);
      };
      ai(state, check);
      endTurn(state, check);
    }
  });
}

it("lets a garrison and a tower hold a border against a basic attack", () => {
  const match = newGame(10);
  expect(match.difficulty).toBe("normal");
  const area = match.layers[0][1];
  area.owner = 1;
  area.city = 0;
  const order = { kind: "march", i: 0, to: 1, e: 0 };
  const exposed = structuredClone(match);
  execute(exposed, order);
  expect(exposed.layers[0][1].owner).toBe(0);
  const base = powers(match, order).defense;
  area.army = { kind: "ranged", owner: 1, hp: 10, level: 1, moves: 1 };
  expect(powers(match, order).defense).toBe(base + 2);
  area.structures[0] = { kind: "tower", level: 1, pending: null };
  execute(match, order);
  expect(area.owner).toBe(1);
});

it("preserves legacy city scoring and shows diminishing returns in new matches", () => {
  const s = newGame(1);
  const before = score(s, 0).total;
  s.layers[0][0].city = 4;
  expect(score(s, 0).total - before).toBe(7);
  delete s.difficulty;
  delete s.rules;
  expect(score(s, 0).total - before).toBe(10);
});

it("warns before a fatal attack even when the attacker overpowers the target", () => {
  const s = newGame(1);
  const army = s.layers[0][0].army!;
  army.hp = 1;
  army.level = 4;
  s.layers[0][1].owner = 1;
  const order = { kind: "march", i: 0, to: 1, e: 0 };
  const prediction = attackForecast(s, order);
  expect(prediction.canCapture).toBe(false);
  expect(prediction.minLoss).toBeGreaterThanOrEqual(army.hp);
  execute(s, order);
  expect(s.log.at(-1)?.outcome).toBe("destroyed");
});
