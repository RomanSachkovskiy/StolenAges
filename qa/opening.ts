import { candidates, cost, income, invalid } from "../src/rules";
import { score } from "../src/round";
import { goods, type State } from "../src/world";

// Sample at the start of a turn, or after player orders if they left AP available.
// It distinguishes a genuine shortage from a round spent or a chosen pass.
export function openingPosition(state: State) {
  let paidOptions = 0, blockedByStock = 0, freeOrders = 0, legalDemolitions = 0;
  let land = 0, armies = 0;
  const paidByEra = state.layers.map(() => 0);
  for (const [e, layer] of state.layers.entries()) {
    for (const [i, area] of layer.entries()) {
      if (area.owner === 0) {
        land++;
        for (const [slot, building] of area.structures.entries())
          if (building && !invalid(state, { kind: "demolish", e, i, slot, building: building.kind }))
            legalDemolitions++;
      }
      if (area.army?.owner === 0) armies++;
      for (const action of candidates(state, e, i)) {
        const error = invalid(state, action);
        if (error === "shortage") blockedByStock++;
        if (error) continue;
        const price = cost(state, action);
        if (goods.some(g => (price[g] ?? 0) > 0)) {
          paidOptions++;
          paidByEra[e]++;
        } else freeOrders++;
      }
    }
  }
  const scores = state.factions.map((_, f) => score(state, f));
  const lead = Math.max(...scores.slice(1).filter(x => x.land > 0).map(x => x.total));
  return {
    stock: { ...state.factions[0].stock }, income: income(state, 0), land, armies,
    scoreGap: scores[0].total - lead, paidOptions, blockedByStock, freeOrders,
    paidByEra, ap: state.ap, legalDemolitions, resourceLocked: paidOptions === 0 && blockedByStock > 0,
  };
}
