import { candidates, invalid } from "../src/rules";
import { attackForecast, execute, hostile, powers } from "../src/combat";
import { isFinished, neighbors, techs, type Action, type State } from "../src/world";

export const playstyles = ["control", "ordinary", "offensive", "development", "passive"] as const;
export type Playstyle = (typeof playstyles)[number];

// Use a separate deterministic stream: observing alternatives must never advance combat RNG.
export function decisionRandom(seed: number) {
  let bits = (seed ^ 0x9e3779b9) >>> 0;
  return () => {
    bits = (Math.imul(bits, 1664525) + 1013904223) >>> 0;
    return bits / 4294967296;
  };
}

// These policies use the visible board and current combat preview, without simulating future turns.
function preference(state: State, a: Action, style: Playstyle) {
  const layer = state.layers[a.e];
  const area = layer[a.i];
  const threatened = (i: number) => neighbors[i].some(n => {
    const army = layer[n].army;
    return army && army.owner !== state.active;
  });
  const aggressive = style === "offensive";
  const builder = style === "development";
  if (a.kind === "outpost" && area.owner < 0)
    return 14 + area.city - Number(threatened(a.i));
  if (a.kind === "city") return (builder ? 16 : aggressive ? 10 : 12) + area.city;
  if (a.kind === "march" && hostile(state, a)) {
    const forecast = attackForecast(state, a);
    if (!forecast.canCapture) return -10;
    return (aggressive ? 16 : builder ? 10 : 14) + layer[a.to!].city
      - Number(!forecast.alwaysCapture) - Number(threatened(a.to!));
  }
  if (a.kind === "march" && threatened(a.to!) && !threatened(a.i)) return 8;
  if (a.kind === "tower" && threatened(a.i)) return 10 + area.city;
  if (a.kind === "train") return aggressive ? 12 : 8;
  if (a.kind === "ranged" || a.kind === "infantry") return aggressive ? 11 : 8;
  if (a.kind === "mine" || a.kind === "mill") return builder ? 11 : 7;
  if (techs.includes(a.kind)) return builder ? 10 : 4;
  return 0;
}

function controlPreference(state: State, a: Action) {
  const layer = state.layers[a.e];
  const area = layer[a.i];
  if (a.kind === "outpost" && area.owner < 0) return 14 + area.city;
  if (a.kind === "city") return 12 + area.city;
  if (a.kind === "train") return 9;
  if (a.kind === "ranged") return 8;
  if (a.kind === "mine" || a.kind === "mill") return 7;
  if (a.kind === "march" && hostile(state, a)) {
    const { attack, defense } = powers(state, a);
    return attack >= defense ? 14 + layer[a.to!].city : -1;
  }
  return 0;
}

export function playerTurn(
  state: State, taken: [number, number][], style: Playstyle, random: () => number,
  afterOrder?: (state: State) => void,
) {
  if (style === "passive") return;
  const unspent = style === "ordinary" && random() < 0.2 ? 1 : 0;
  while (state.ap > unspent && !isFinished(state)) {
    let best: Action | undefined;
    let high = -Infinity;
    for (const [era, layer] of state.layers.entries()) {
      for (let i = 0; i < layer.length; i++) {
        for (const a of candidates(state, era, i)) {
          if (invalid(state, a)) continue;
          const value = style === "control"
            ? controlPreference(state, a)
            : preference(state, a, style) + random() * (style === "ordinary" ? 4 : 1);
          if (value > high) {
            best = a;
            high = value;
          }
        }
      }
    }
    if (!best) break;
    execute(state, best);
    afterOrder?.(state);
    if (state.log.at(-1)?.outcome === "captured") taken.push([best.e, best.to!]);
  }
}
