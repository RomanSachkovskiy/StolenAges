import {
  actionsPerTurn,
  dominationTarget,
  currentRules,
  isFinished,
  maxRounds,
  neighbors,
  roll,
  techs,
  terrain,
  type State,
  type Action,
  type Entry,
  type Difficulty,
} from "./world";
import { candidates, echo, economy, hasHoldings, invalid, product } from "./rules";
import { attackForecast, execute, hostile, powers } from "./combat";
import { score, resolveVictory, standings, rankFactions } from "./victory";
export { cityPoints, score } from "./victory";

function utility(s: State, a: Action) {
  const f = s.active,
    k = a.kind === "upgrade" ? a.building! : a.kind,
    r = s.layers[a.e][a.i],
    aggressive = f === 1 || f === 0;
  const threats = (i: number) =>
    neighbors[i].filter((n) => {
      const x = s.layers[a.e][n];
      return x.owner >= 0 && x.owner !== f;
    }).length;
  if (k === "outpost" && r.owner < 0)
    return (
      (aggressive ? 12 : 8) +
      r.city * 2 +
      Number(["pass", "crossing"].includes(terrain[a.i])) +
      echo(s, a.e, a.i)
    );
  if (k === "march") {
    if (hostile(s, a)) {
      const p = powers(s, a);
      let exposure = 0;
      if (f !== 0 && s.difficulty && s.difficulty !== "easy") {
        const enemyArmies = (i: number) => neighbors[i].filter((n) => {
          const army = s.layers[a.e][n].army;
          return army && army.owner !== f;
        }).length;
        exposure = 2 * enemyArmies(a.to!);
        if (s.difficulty === "hard")
          exposure += enemyArmies(a.i) * (1 + r.city);
      }
      return 10 - exposure + (p.attack - p.defense) * 2 + (aggressive ? 2 : 0);
    }
    return 3 + threats(a.to!) * 3;
  }
  if (k === "city") return aggressive ? 6 : 10;
  if (a.kind === "upgrade") {
    if (product[k]) return 5 + (f === 3 ? 3 : 0);
    if (["tower", "wall", "fortifiedBridge"].includes(k))
      return 3 + threats(a.i) * (f === 2 ? 3 : 2);
    return k === "outpost" ? 5 : 4;
  }
  if (k === "train") return 7 + threats(a.i);
  if (k === "infantry" || k === "ranged")
    return (aggressive ? 6 : 4) + threats(a.i);
  if (techs.includes(k)) return f === 3 ? 9 : aggressive ? 4 : 7;
  if (["tower", "wall", "fortifiedBridge"].includes(k))
    return threats(a.i) * 2 + (aggressive ? 1 : 3);
  if (product[k]) return 3 + 8 / (1 + s.factions[f].stock[product[k]] / 5);
  return 2;
}
type RecordOrder = (entry: Entry, state: State) => void;

function priorities(difficulty: Difficulty, opponents: number) {
  // On the four-faction map, each rival starts on a short, exposed border.
  const crowded = opponents === 3;
  switch (difficulty) {
    case "easy":
      return { caution: crowded ? 10 : 5, noise: crowded ? 9 : 6,
        past: crowded ? 12 : 0, tactics: 0, rivalry: 0, city: 0 };
    case "normal":
      return { caution: crowded ? 8 : 4, noise: crowded ? 7 : 5,
        past: crowded ? 8 : 0, tactics: 3, rivalry: 5, city: 0 };
    case "hard":
      return { caution: opponents === 1 ? 3 : 2, noise: 4,
        past: crowded ? 3 : 0, tactics: 6, rivalry: 12, city: opponents === 1 ? 1 : 5 };
  }
}

// Instant score victories shorten campaigns. Leave the earlier profiles intact for saved games.
function racePriorities(difficulty: Difficulty, opponents: number) {
  const policy = priorities(difficulty, opponents);
  if (opponents === 1) {
    policy.caution = { easy: 4.75, normal: 4.25, hard: 3.25 }[difficulty];
  } else if (opponents === 2 && difficulty === "normal") {
    policy.rivalry = 2;
  } else if (opponents === 3) {
    if (difficulty === "normal") policy.past = 9.5;
    if (difficulty === "hard") policy.past = 4.75;
  }
  return policy;
}

function strategicValue(
  s: State, a: Action, policy: ReturnType<typeof priorities>, targetPenalty: number[],
) {
  let value = a.e === 0 ? policy.past : 0;
  if (a.kind === "march" && hostile(s, a)) {
    const target = s.layers[a.e][a.to!];
    value -= policy.caution + (targetPenalty[target.owner] ?? 0);
    if (policy.tactics) {
      const forecast = attackForecast(s, a);
      // Rivals value pressure on settlements, even when immediate capture is unlikely.
      if (!forecast.canCapture && !target.city) value -= policy.tactics;
      else if (forecast.alwaysCapture) value += policy.tactics / 2;
    }
  } else if (a.kind === "outpost" && s.layers[a.e][a.i].owner < 0) {
    value -= policy.caution / 2;
  } else if (a.kind === "farm" || a.kind === "mill") {
    value += policy.caution / 2;
  } else if (a.kind === "infantry" || a.kind === "train") {
    value += policy.caution;
  } else if (a.kind === "city") {
    value += policy.city - policy.caution / 2;
  }
  return value;
}

export function ai(s: State, record?: RecordOrder) {
  const choosePriorities = s.rules === currentRules ? racePriorities : priorities;
  const policy = s.active !== 0 && s.difficulty
    ? choosePriorities(s.difficulty, s.opponents)
    : undefined;
  let targetPenalty: number[] = [];
  if (policy?.rivalry && s.opponents > 1) {
    // Use the public standings at the beginning of this turn for all rival factions.
    const standings = s.factions.map((_, f) => score(s, f));
    const rivals = standings.filter((entry, f) =>
      f !== s.active && (s.rules === currentRules ? entry.land > 0 : hasHoldings(s, f))
    );
    const leader = Math.max(...rivals.map(entry => entry.total));
    targetPenalty = standings.map(entry =>
      Math.min(1, Math.max(0, leader - entry.total) / 12) * policy.rivalry
    );
  }
  while (s.ap > 0 && !isFinished(s)) {
    let best: Action | undefined,
      high = -Infinity;
    for (let e = 0; e < s.layers.length; e++)
      for (let i = 0; i < terrain.length; i++)
        for (const a of candidates(s, e, i)) {
          if (invalid(s, a)) continue;
          let value = utility(s, a) + roll(s) * (policy?.noise ?? 0.2);
          if (policy) value += strategicValue(s, a, policy, targetPenalty);
          if (value > high) {
            high = value;
            best = a;
          }
        }
    if (!best) break;
    execute(s, best);
    record?.(s.log[s.log.length - 1], s);
  }
}
export function endTurn(s: State, record?: RecordOrder) {
  if (isFinished(s) || s.active !== 0) return;
  for (let f = 1; f < s.factions.length; f++) {
    s.active = f;
    s.ap = actionsPerTurn(s.opponents);
    ai(s, record);
    if (isFinished(s)) return;
  }
  economy(s);
  for (const r of s.layers.flat()) {
    if (r.army) r.army.moves = 1;
    if (r.siege) r.siege.progress = Math.min(2, r.siege.progress + 1);
  }
  const entries = standings(s);
  if (s.rules === currentRules && resolveVictory(s, true, entries)) {
    s.active = 0;
    s.ap = actionsPerTurn(s.opponents);
    return;
  }
  const ranking = rankFactions(s, entries).filter(x =>
    s.rules === currentRules ? x.land > 0 : !s.difficulty || hasHoldings(s, x.f),
  );
  const dominant = s.rules !== currentRules && ranking.find((x) => x.land >= dominationTarget);
  if (dominant || s.round === maxRounds) {
    s.winner = (dominant || ranking[0]).f;
    s.reason = dominant ? "domination" : "points";
  } else {
    for (const x of ranking) {
      const faction = s.factions[x.f];
      if (
        !faction.stand &&
        s.round >= 6 &&
        x.land * 4 < Math.max(...ranking.map((t) => t.land))
      )
        faction.stand = s.round + 2;
    }
    s.round++;
  }
  s.active = 0;
  s.ap = actionsPerTurn(s.opponents);
}

export function resolveTurn(s: State) {
  const result = structuredClone(s);
  const orders: { entry: Entry; state: State }[] = [];
  endTurn(result, (entry, state) =>
    orders.push({ entry, state: structuredClone(state) }),
  );
  return { orders, result };
}
