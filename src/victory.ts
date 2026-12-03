import { echo } from "./rules";
import { goods, maxRounds, roll, scoreTarget, terrain, type State } from "./world";

export function cityPoints(s: State, level: number) {
  const values = s.difficulty ? [0, 0, 3, 6, 7] : [0, 0, 3, 6, 10];
  return values[level];
}

export function score(s: State, f: number) {
  let land = 0,
    cities = 0,
    links = 0,
    passes = 0,
    urban = 0;
  s.layers.forEach((layer, e) =>
    layer.forEach((r, i) => {
      if (r.owner === f) {
        land++;
        cities += Number(r.city > 0);
        urban += cityPoints(s, r.city);
        links += echo(s, e, i);
        passes += Number(["pass", "crossing"].includes(terrain[i]));
      }
    }),
  );
  const p = s.factions[f],
    stock = goods.reduce((n, g) => n + Math.floor(p.stock[g] / 3), 0);
  const breakdown = {
    land: 2 * land,
    settlements: urban,
    research: 2 * p.tech.length,
    echo: Math.min(12, links),
    resources: Math.min(10, stock),
  };
  return {
    land, cities, passes, breakdown,
    total: Object.values(breakdown).reduce((sum, points) => sum + points, 0),
  };
}
export function standings(s: State) {
  return s.factions.map((_, f) => ({ f, ...score(s, f) }));
}

export function rankFactions(s: State, entries: ReturnType<typeof standings>) {
  return entries
    .map(x => ({ ...x, tie: roll(s) }))
    .sort((a, b) => b.total - a.total || b.passes - a.passes || b.cities - a.cities || b.tie - a.tie);
}

// Check only at order boundaries and after the shared round income.
// A surviving faction owns at least one territory, regardless of garrisons or outposts.
export function resolveVictory(s: State, afterIncome = false, standing = standings(s)) {
  const survivors = standing.filter(x => x.land > 0);
  if (survivors.length !== standing.length) {
    for (const layer of s.layers) {
      for (const region of layer) {
        if (region.army && !standing[region.army.owner].land) region.army = null;
        if (region.siege && !standing[region.siege.owner].land) region.siege = null;
      }
    }
  }
  if (survivors.length === 1) {
    s.winner = survivors[0].f;
    s.reason = "conquest";
    return true;
  }
  const eligible = survivors.filter(x => x.total >= scoreTarget(s.opponents));
  const deadline = afterIncome && s.round === maxRounds;
  if (eligible.length || deadline) {
    const contenders = eligible.length ? eligible : survivors;
    const winner = contenders.length === 1 ? contenders[0] : rankFactions(s, contenders)[0];
    if (winner) {
      s.winner = winner.f;
      s.reason = eligible.length ? "scoreTarget" : "points";
      return true;
    }
  }
  if (!standing[0].land) {
    s.reason = "playerEliminated";
    return true;
  }
  return false;
}
