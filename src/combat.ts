import {
  currentRules,
  usesScoreVictory,
  isMovement,
  factionCapitals,
  goods,
  roll,
  terrain,
  type State,
  type Action,
} from "./world";
import {
  actionPoints,
  buildingLevel,
  cost,
  develop,
  hasHoldings,
  heritageEras,
  invalid,
} from "./rules";
import { resolveVictory } from "./victory";

export function powers(s: State, a: Action) {
  const army = s.layers[a.e][a.i].army!,
    j = a.to!,
    t = s.layers[a.e][j],
    d = t.army,
    f = t.owner;
  const updated = s.rules === currentRules;
  const openTerrain = terrain[j] === "plain" || terrain[j] === "farmland";
  const rangedBonus = army.kind === "ranged" && openTerrain ? (updated ? 3 : 2) : 0;
  const attack = (8 + 2 * (army.level - 1) + rangedBonus) *
    (s.factions[army.owner].hungry ? 0.85 : 1);
  const fort = s.factions[f]?.tech.includes("fortification") ? 1 : 0;
  const siege = t.siege?.owner === army.owner && t.siege.progress >= 2;
  const bridge = buildingLevel(t, "fortifiedBridge");
  const tower = buildingLevel(t, "tower");
  const wall = buildingLevel(t, "wall");
  const roughTerrain = terrain[j] === "forest" || terrain[j] === "pass";
  const infantryBonus = d?.kind !== "infantry" ? 0
    : updated ? 2 + Number(roughTerrain) : 2 * Number(roughTerrain);
  const defense =
    6 +
    (s.difficulty && d ? 2 : 0) +
    2 * ((d?.level ?? 1) - 1) +
    infantryBonus +
    (terrain[j] === "pass" ? 1 : 0) +
    2 * t.city +
    (t.city ? 2 : 0) +
    (bridge && heritageEras(s, a.e, j, "fortifiedBridge").length
      ? 1 + bridge
      : 0) +
    (tower ? 1 + tower + fort : 0) +
    (wall && !siege ? 3 + wall + fort : 0) +
    (factionCapitals[f] === j && s.factions[f]?.stand >= s.round ? 3 : 0) -
    (siege && t.city >= 3 ? 4 : 0);
  return { attack, defense };
}
export function hostile(s: State, a: Action) {
  const t = s.layers[a.e][a.to!];
  return (
    (t.owner >= 0 && t.owner !== s.active) ||
    (!!t.army && t.army.owner !== s.active)
  );
}
function battleDamage(hit: number, defense: number) {
  return hit >= defense
    ? Math.max(1, Math.ceil(defense / 4))
    : Math.ceil((defense - hit) / 2) + 2;
}

export function attackForecast(s: State, a: Action) {
  const { attack, defense } = powers(s, a);
  const hp = s.layers[a.e][a.i].army!.hp;
  let minLoss = Infinity, maxLoss = 0, canCapture = false, alwaysCapture = true;
  const maxHit = Math.round(attack * (0.9 + (1 - 2 ** -32) * 0.2));
  for (let hit = Math.round(attack * 0.9); hit <= maxHit; hit++) {
    const loss = battleDamage(hit, defense);
    minLoss = Math.min(minLoss, loss);
    maxLoss = Math.max(maxLoss, loss);
    const capture = hit >= defense && hp > loss;
    canCapture ||= capture;
    alwaysCapture &&= capture;
  }
  return { attack, defense, minLoss, maxLoss, hp, canCapture, alwaysCapture };
}

function march(s: State, a: Action, battleRoll: (s: State) => number) {
  const layer = s.layers[a.e],
    r = layer[a.i],
    t = layer[a.to!],
    army = r.army!;
  if (army.moves) army.moves--;
  else s.factions[s.active].extraMarch = false;
  let outcome = "moved";
  if (hostile(s, a)) {
    const { attack, defense } = powers(s, a),
      hit = Math.round(attack * (0.9 + battleRoll(s) * 0.2));
    army.hp -= battleDamage(hit, defense);
    if (army.hp <= 0) {
      r.army = null;
      return "destroyed";
    }
    if (hit < defense) {
      if ((a.path?.length ?? 1) === 1 && (buildingLevel(t, "wall") || t.city >= 3)) {
        if (t.siege?.owner !== s.active || t.siege.from !== a.i)
          t.siege = { owner: s.active, from: a.i, progress: 1 };
        return "besieged";
      }
      return "retreated";
    }
    if (t.siege && t.siege.progress >= 2) {
      const wall = t.structures.findIndex(
        (item) => item?.kind === "wall" && item.pending !== "build",
      );
      if (wall >= 0) t.structures[wall] = null;
    }
    t.owner = s.active;
    t.siege = null;
    outcome = "captured";
  } else if (s.rules === currentRules && t.owner < 0) {
    t.owner = s.active;
    outcome = "captured";
  }
  t.army = army;
  r.army = null;
  return outcome;
}
function resolveElimination(s: State, battleWinner: number) {
  const survivors: number[] = [];
  for (let faction = 0; faction < s.factions.length; faction++) {
    if (hasHoldings(s, faction)) {
      survivors.push(faction);
      continue;
    }
    // Release ordinary provinces so they cannot fund a new outpost after elimination.
    for (const layer of s.layers)
      for (const region of layer)
        if (region.owner === faction) region.owner = -1;
  }
  if (survivors.length === 1 || !survivors.includes(0)) {
    s.reason = "eliminated";
    s.winner = survivors.includes(battleWinner) ? battleWinner : survivors[0];
  }
}

// Inspect a possible order using only public information. Combat uses the highest
// possible roll, while the actual match and its random stream stay untouched.
export function previewOrder(s: State, a: Action): State | null {
  const projection = structuredClone(s);
  return applyOrder(projection, a, () => 1 - 2 ** -32) ? null : projection;
}

export function execute(s: State, a: Action) {
  return applyOrder(s, a, roll);
}

function applyOrder(s: State, a: Action, battleRoll: (s: State) => number) {
  const error = invalid(s, a);
  if (error) return error;
  const f = s.active,
    p = s.factions[f],
    r = s.layers[a.e][a.i],
    price = cost(s, a);
  for (const g of goods) p.stock[g] -= price[g] ?? 0;
  s.ap -= actionPoints(a.kind, a.path);
  const target = isMovement(a) ? s.layers[a.e][a.to!] : undefined;
  const previousOwner = target?.owner;
  const defender = target?.army?.owner ?? target?.owner ?? -1;
  let outcome = "";
  if (isMovement(a)) outcome = march(s, a, battleRoll);
  else if (a.kind === "train") r.army!.level++;
  else if (["infantry", "ranged"].includes(a.kind))
    r.army = {
      owner: f,
      kind: a.kind,
      level: Math.min(
        4,
        1 +
          Number(p.tech.includes("training")) +
          Math.max(0, buildingLevel(r, "barracks") - 1),
      ),
      hp: 10,
      moves: 1,
    };
  else develop(s, a);
  for (const layer of s.layers)
    for (const t of layer)
      if (t.siege && layer[t.siege.from].army?.owner !== t.siege.owner)
        t.siege = null;
  const action = a.path ? { ...a, path: [...a.path] } : { ...a };
  s.log.push({ round: s.round, f, action, outcome });
  if (s.rules === currentRules && f !== 0 && outcome === "captured" && previousOwner === 0)
    s.playerCapturesThisRound = (s.playerCapturesThisRound ?? 0) + 1;
  if (usesScoreVictory(s.rules)) {
    resolveVictory(s);
  } else if (s.difficulty) {
    if (outcome === "captured" || outcome === "destroyed" || !hasHoldings(s, 0))
      resolveElimination(s, outcome === "destroyed" ? defender : f);
  } else if (!hasHoldings(s, 0)) {
    s.reason = "eliminated";
    s.winner = s.active || 1;
  }
  return "";
}
