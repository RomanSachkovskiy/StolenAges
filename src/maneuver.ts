import { attackForecast, execute } from "./combat";
import { score } from "./victory";
import { invalid } from "./rules";
import { isFinished, maxRounds, neighbors, terrain, type Region, type State } from "./world";

type MarchOrder = { kind: "march"; e: number; i: number; to: number };

export interface Maneuver {
  round: number;
  faction: number;
  move: MarchOrder;
  attack: MarchOrder;
}

function adjacentEnemies(layer: Region[], i: number, faction: number) {
  return neighbors[i].filter(n => {
    const army = layer[n].army;
    return army && army.owner !== faction;
  }).length;
}

/** Forecast a staging move using only the currently visible board. */
export function suggestManeuver(s: State, origin?: { e: number; i: number }): Maneuver | undefined {
  if (isFinished(s) || s.ap < 1 || s.round >= maxRounds) return;
  let best: Maneuver | undefined;
  let high = -Infinity;
  for (const [e, layer] of s.layers.entries()) {
    if (origin && origin.e !== e) continue;
    for (const [i, source] of layer.entries()) {
      if (origin && origin.i !== i) continue;
      if (source.owner !== s.active || source.army?.owner !== s.active) continue;
      const exposed = adjacentEnemies(layer, i, s.active);
      for (const via of neighbors[i]) {
        if (layer[via].owner !== s.active || layer[via].army) continue;
        const move: MarchOrder = { kind: "march", e, i, to: via };
        if (invalid(s, move)) continue;
        const targets = neighbors[via].filter(to => layer[to].owner >= 0 && layer[to].owner !== s.active);
        if (!targets.length) continue;
        // The journal can contain hundreds of records. A friendly march reads
        // the board, faction and AP state, not the existing order history.
        const preview = structuredClone({ ...s, log: [] });
        if (execute(preview, move) || isFinished(preview)) continue;
        const threatened = adjacentEnemies(layer, via, s.active);
        for (const to of targets) {
          const attack: MarchOrder = { kind: "march", e, i: via, to };
          const forecast = attackForecast(preview, attack);
          if (!forecast.canCapture) continue;
          const target = layer[to];
          const beforePlayer = score(preview, s.active).total;
          const beforeDefender = score(preview, target.owner).total;
          // Estimate the visible points at stake, including historical links in other eras.
          const simulated = preview.layers[e][to];
          simulated.owner = s.active;
          const swing = score(preview, s.active).total - beforePlayer +
            beforeDefender - score(preview, target.owner).total;
          simulated.owner = target.owner;
          const exits = neighbors[to].filter(n => layer[n].owner === target.owner && !layer[n].army).length;
          const enemyAtTarget = adjacentEnemies(layer, to, s.active);
          const value = swing + 4 * Number(forecast.alwaysCapture) +
            Number(terrain[to] === "mine") + Number(!!target.army) +
            exits * Math.max(0, source.army.hp - forecast.maxLoss) / 5 -
            forecast.maxLoss / 2 - threatened - enemyAtTarget - exposed * (2 + source.city);
          if (value > high) {
            best = { round: s.round, faction: s.active, move, attack };
            high = value;
          }
        }
      }
    }
  }
  return best;
}

/** Re-evaluate the follow-up after the opponents have spent their turns. */
export function availableFollowUp(s: State, plan: Maneuver): MarchOrder | undefined {
  if (isFinished(s) || s.active !== plan.faction || s.round !== plan.round + 1) return;
  const { attack } = plan;
  const target = s.layers[attack.e][attack.to];
  if (target.owner < 0 || target.owner === s.active || invalid(s, attack)) return;
  return attackForecast(s, attack).canCapture ? attack : undefined;
}
