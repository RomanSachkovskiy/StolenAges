import { execute } from "../src/combat";
import { endTurn, score } from "../src/round";
import { isFinished, newGame, type Action } from "../src/world";

// Compare opening responses at a threatened border, followed by passing.
const decisions: Record<string, Action[]> = {
  wait: [],
  tower: [{ kind: "tower", e: 0, i: 1 }],
  reinforce: [{ kind: "march", e: 0, i: 0, to: 1 }],
  defend: [{ kind: "tower", e: 0, i: 1 }, { kind: "march", e: 0, i: 0, to: 1 }],
  train: [{ kind: "march", e: 0, i: 0, to: 1 }, { kind: "train", e: 0, i: 1 }],
  city: [{ kind: "city", e: 0, i: 0 }],
};
for (const [name, orders] of Object.entries(decisions)) {
  let retained = 0;
  let points = 0;
  for (let seed = 0; seed < 100; seed++) {
    const s = newGame(seed, 3);
    const layer = s.layers[0];
    layer[2].army = layer[3].army;
    layer[3].army = null;
    for (const order of orders) {
      const error = execute(s, order);
      if (error) throw Error(error);
    }
    endTurn(s);
    endTurn(s);
    retained += Number(layer[1].owner === 0);
    while (!isFinished(s)) endTurn(s);
    points += score(s, 0).total;
  }
  console.log(name, retained, points / 100);
}


// Same deployed armies for each alternative. Only the player's first decision varies.
for (const kind of ["wait", "counterattack", "tower", "city"] as const) {
  let retained = 0, points = 0;
  for (let seed = 0; seed < 100; seed++) {
    const s = newGame(seed, 3);
    const layer = s.layers[0];
    for (const [from, to] of [[0, 1], [3, 2]]) {
      layer[to].army = layer[from].army;
      layer[from].army = null;
    }
    const order = kind === "counterattack"
      ? { kind: "march", e: 0, i: 1, to: 2 }
      : { kind, e: 0, i: kind === "city" ? 0 : 1 };
    if (kind !== "wait") {
      const error = execute(s, order);
      if (error) throw Error(error);
    }
    endTurn(s);
    endTurn(s);
    retained += Number(layer[1].owner === 0);
    while (!isFinished(s)) endTurn(s);
    points += score(s, 0).total;
  }
  console.log("deployed", kind, retained, points / 100);
}
