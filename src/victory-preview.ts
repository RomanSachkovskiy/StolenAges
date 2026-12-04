import { attackForecast, hostile, previewOrder } from "./combat";
import { candidates, invalid, isImmediate } from "./rules";
import { breakthroughOrders } from "./operations";
import { openingAllowsOrder } from "./round";
import { cityPoints, score } from "./victory";
import { actionsPerTurn, buildings, currentRules, usesScoreVictory, isMovement, eraCount, isFinished, scoreTarget, techs, type Action, type State } from "./world";

export interface VictoryThreat {
  faction: number;
  score: number;
  action: Action;
  reason: string;
}

/** One visible, legal winning opportunity per rival, if the position holds until its turn. */
export function victoryThreats(s: State): VictoryThreat[] {
  if (!usesScoreVictory(s.rules) || isFinished(s)) return [];
  const threats: VictoryThreat[] = [];
  const playerLand = score(s, 0).land;
  // A capture can add one holding, its city, and the links between eras at this site.
  const captureGain = 2 + cityPoints(s, 4) + eraCount * (eraCount - 1) / 2;
  for (let faction = 1; faction < s.factions.length; faction++) {
    const standing = score(s, faction);
    const gap = scoreTarget(s.opponents) - standing.total;
    if (!standing.land || (playerLand > 1 && gap > captureGain)) continue;
    const turn = { ...s, log: [], active: faction, ap: actionsPerTurn(s.opponents) };
    let found = false;
    for (const [e, layer] of turn.layers.entries()) {
      if (found) break;
      for (const [i, region] of layer.entries()) {
        const orders = candidates(turn, e, i);
        if (region.army?.owner === faction) orders.push(...breakthroughOrders(turn, e, i));
        if (region.owner === faction)
          for (const [slot, building] of region.structures.entries())
            if (building)
              orders.push({ kind: "demolish", e, i, slot, building: building.kind });
        for (const action of orders) {
          const kind = action.kind;
          if (isMovement(action)) {
            if (gap > captureGain && layer[action.to!].owner !== 0) continue;
          } else {
            // Pending buildings and upgrades cannot add points on this order. Purchases
            // also spend stock, so these are upper bounds before the exact preview.
            if (gap > captureGain || kind === "train" || kind === "infantry" || kind === "ranged" || kind === "upgrade") continue;
            if (buildings.includes(kind) && !isImmediate(kind)) continue;
            if (kind === "city" && (region.city >= 4 || cityPoints(s, region.city + 1) - cityPoints(s, region.city) < gap)) continue;
            if (techs.includes(kind) && gap > 2) continue;
            if (buildings.includes(kind) && gap > 5) continue;
          }
          if (invalid(turn, action) || !openingAllowsOrder(turn, action)) continue;
          if (isMovement(action)) {
            if (hostile(turn, action)) {
              if (!attackForecast(turn, action).canCapture) continue;
            } else if (turn.rules !== currentRules || layer[action.to!].owner >= 0) continue;
          }
          const after = previewOrder(turn, action);
          if (after && (after.winner === faction || after.reason === "playerEliminated")) {
            threats.push({ faction, action, score: standing.total, reason: after.reason });
            found = true;
            break;
          }
        }
        if (found) break;
      }
    }
  }
  return threats;
}
