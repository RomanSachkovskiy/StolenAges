import { attackForecast, hostile } from "./combat";
import { canCross, invalid, route } from "./rules";
import { currentRules, isFinished, neighbors, type Action, type State } from "./world";

export interface OperationPlan {
  origin: number;
  goal: number;
  /** Full route including origin; only order is executable this turn. */
  path: number[];
  order?: Action;
  reason?: string;
  forecast?: ReturnType<typeof attackForecast>;
}

// Mark blocked cells as reachable endpoints, but never expand through them.
function predecessors(s: State, e: number, origin: number, limit: number) {
  const layer = s.layers[e];
  const previous = Array<number>(layer.length).fill(-1);
  previous[origin] = origin;
  let frontier = [origin];
  for (let distance = 1; distance <= limit && frontier.length; distance++) {
    const next: number[] = [];
    for (const i of frontier) {
      for (const n of neighbors[i]) {
        if (previous[n] >= 0 || layer[n].army?.owner === s.active) continue;
        previous[n] = i;
        if (canCross(s, e, n)) next.push(n);
      }
    }
    frontier = next;
  }
  return previous;
}

function reconstruct(previous: number[], origin: number, goal: number) {
  if (previous[goal] < 0 || goal === origin) return [];
  const path = [goal];
  for (let i = goal; i !== origin;) {
    i = previous[i];
    path.push(i);
  }
  return path.reverse();
}

function movement(e: number, path: number[]): Action {
  const i = path[0], to = path[path.length - 1];
  return path.length === 2 ? { kind: "march", e, i, to }
    : { kind: "breakthrough", e, i, to, path: path.slice(1) };
}

export function breakthroughOrders(s: State, e: number, i: number): Action[] {
  const army = s.layers[e]?.[i]?.army;
  if (s.rules !== currentRules || isFinished(s) || s.ap < 2 || !army || army.owner !== s.active) return [];
  const previous = predecessors(s, e, i, Math.min(3, s.ap));
  const result: Action[] = [];
  for (let goal = 0; goal < previous.length; goal++) {
    if (goal === i || previous[goal] < 0 || previous[goal] === i) continue;
    const order = movement(e, reconstruct(previous, i, goal));
    if (!invalid(s, order)) result.push(order);
  }
  return result;
}

export function planOperation(s: State, e: number, origin: number, goal: number): OperationPlan {
  const layer = s.layers[e];
  const plan: OperationPlan = { origin, goal, path: [] };
  if (!layer?.[goal] || !layer[origin]?.army || layer[origin].army?.owner !== s.active)
    return { ...plan, reason: "noArmy" };
  if (origin === goal || layer[goal].army?.owner === s.active)
    return { ...plan, reason: "occupied" };
  const forward = s.rules === currentRules ? predecessors(s, e, origin, layer.length) : undefined;
  plan.path = forward ? reconstruct(forward, origin, goal) : route(s, e, origin, goal);
  if (!plan.path.length) return { ...plan, reason: "noRoute" };
  // Keep the intended full route visible even when the unit has run out of AP.
  let length = Math.min(plan.path.length - 1, forward ? 3 : 1, Math.max(1, s.ap));
  if (forward && length < plan.path.length - 1) {
    // When stopping en route, prefer a surviving landing on an equally short route.
    const reverse = predecessors(s, e, goal, layer.length);
    let bestSafety = -1;
    let bestProgress = 0;
    for (let stop = 0; stop < layer.length; stop++) {
      if (!canCross(s, e, stop)) continue;
      const outbound = reconstruct(forward, origin, stop);
      const onward = reconstruct(reverse, goal, stop);
      const progress = outbound.length - 1;
      if (progress < 1 || progress > Math.min(3, Math.max(1, s.ap)) ||
          !onward.length || outbound.length + onward.length - 1 !== plan.path.length) continue;
      const action = movement(e, outbound);
      const forecast = hostile(s, action) ? attackForecast(s, action) : undefined;
      const safety = !forecast ? 3 : forecast.alwaysCapture ? 2 : forecast.canCapture ? 1 : 0;
      if (safety < bestSafety || (safety === bestSafety && progress <= bestProgress)) continue;
      plan.path = outbound.concat(onward.reverse().slice(1));
      length = progress;
      bestSafety = safety;
      bestProgress = progress;
    }
  }
  const order = movement(e, plan.path.slice(0, length + 1));
  plan.order = order;
  plan.reason = invalid(s, order) || undefined;
  if (hostile(s, order)) plan.forecast = attackForecast(s, order);
  return plan;
}

function captureRank(plan: OperationPlan) {
  if (plan.reason || !plan.order) return 3;
  if (plan.order.to === plan.goal) {
    if (!plan.forecast || plan.forecast.alwaysCapture) return 0;
    if (plan.forecast.canCapture) return 1;
  }
  return 2;
}

export function targetOperations(s: State, e: number, goal: number): OperationPlan[] {
  const plans = s.layers[e].flatMap((area, i) =>
    area.army?.owner === s.active && i !== goal ? [planOperation(s, e, i, goal)] : [],
  );
  return plans.sort((a, b) => captureRank(a) - captureRank(b) ||
    (a.forecast?.maxLoss ?? 0) - (b.forecast?.maxLoss ?? 0) ||
    (a.path.length || Infinity) - (b.path.length || Infinity) || a.origin - b.origin);
}
