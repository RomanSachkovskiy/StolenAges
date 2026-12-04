import { adjacency, regions } from "./geography";

export const terrain = regions.map((region) => region.terrain);
export const capitals = regions.flatMap((region, i) =>
  region.terrain === "city" ? [i] : [],
);
export const neighbors = adjacency;
export const eraCount = 3;
export const maxRounds = 18;
export type OpponentCount = 1 | 2 | 3;
export const defaultOpponents = 2;
export const buildingCapacity = 5;
const portCapital = 8;
const portFields = 4;
export const factionCapitals = [...capitals, portCapital];

export function actionsPerTurn(opponents: OpponentCount) {
  return opponents === 1 ? 3 : opponents === 2 ? 5 : 8;
}

export function isCapital(state: State, area: number) {
  const faction = factionCapitals.indexOf(area);
  return faction >= 0 && faction < state.factions.length;
}
export const dominationTarget = Math.ceil(regions.length * eraCount * 0.7);
export const goods = ["food", "wood", "ore", "energy"] as const;
export type Good = (typeof goods)[number];
export type Stock = Record<Good, number>;
export type Cost = Partial<Stock>;
export const initialStock = {
  food: 12,
  wood: 12,
  ore: 8,
  energy: 0,
};
export const costs: Record<string, Cost> = {
  farm: { wood: 3 },
  mill: { food: 3 },
  mine: { wood: 3, food: 2 },
  academy: { wood: 4, ore: 3 },
  plant: { ore: 4, wood: 3 },
  tower: { wood: 3, ore: 1 },
  wall: { wood: 5, ore: 3 },
  barracks: { wood: 4, ore: 2 },
  outpost: { wood: 2, food: 2 },
  infantry: { food: 3, wood: 2 },
  ranged: { food: 3, ore: 3 },
  train: { ore: 2, food: 2 },
  irrigationHub: { wood: 4, ore: 3 },
  refinery: { wood: 4, ore: 3 },
  fortifiedBridge: { wood: 4, ore: 3 },
  march: {},
};
export const buildings = [
  "farm",
  "mill",
  "mine",
  "academy",
  "plant",
  "tower",
  "wall",
  "barracks",
  "outpost",
  "irrigationHub",
  "refinery",
  "fortifiedBridge",
];
export const prerequisites: Record<string, string> = {
  irrigation: "agriculture",
  forestry: "agriculture",
  masonry: "fortification",
  metallurgy: "logistics",
  urbanism: "logistics",
  reserves: "training",
  grids: "resonance",
};
export const techs = [
  "agriculture",
  "fortification",
  "logistics",
  "training",
  "resonance",
  ...Object.keys(prerequisites),
];
export interface Army {
  owner: number;
  kind: string;
  level: number;
  hp: number;
  moves: number;
}
export interface Structure {
  kind: string;
  level: number;
  pending: "build" | "upgrade" | null;
}

export interface Region {
  owner: number;
  city: number;
  structures: (Structure | null)[];
  army: Army | null;
  siege: { from: number; owner: number; progress: number } | null;
}
export interface Faction {
  stock: Stock;
  tech: string[];
  stand: number;
  hungry: boolean;
  extraMarch: boolean;
}
export interface Action {
  kind: string;
  e: number;
  i: number;
  to?: number;
  path?: number[];
  slot?: number;
  building?: string;
}
export interface Entry {
  round: number;
  f: number;
  action: Action;
  outcome: string;
}
export const difficulties = ["easy", "normal", "hard"] as const;
export type Difficulty = (typeof difficulties)[number];
export const defaultDifficulty: Difficulty = "normal";
export const priorVictoryRules = "victory-0.4";
export const currentRules = "balance-0.4.1";

export function usesScoreVictory(rules: unknown) {
  return rules === priorVictoryRules || rules === currentRules;
}

export function initialOwner(opponents: OpponentCount, i: number) {
  if (opponents === 3 && (i === portCapital || i === portFields)) return 3;
  const start = regions[i].start;
  return start <= opponents ? start : -1;
}

export function isMovement(action: Action) {
  return action.kind === "march" || action.kind === "breakthrough";
}

// A breakthrough path lists the visited regions, excluding the origin.
export function isBreakthroughPath(i: number, to: unknown, path: unknown): path is number[] {
  if (!Array.isArray(path) || path.length < 1 || path.length > 3 || path.at(-1) !== to) return false;
  const visited = new Set([i]);
  let previous = i;
  for (const step of path) {
    if (!Number.isInteger(step) || !neighbors[previous]?.includes(step) || visited.has(step)) return false;
    visited.add(step);
    previous = step;
  }
  return true;
}

export function scoreTarget(opponents: OpponentCount) {
  return ({ 1: 77, 2: 65, 3: 60 } as const)[opponents];
}

export function isFinished(state: { winner: number | null; reason?: string }) {
  return state.winner !== null || state.reason === "playerEliminated";
}

export interface State {
  rules?: typeof currentRules | typeof priorVictoryRules;
  playerTurnStartLand?: number;
  playerCapturesThisRound?: number;
  version: 3;
  difficulty?: Difficulty; // Absent in v0.3 saves.
  opponents: OpponentCount;
  seed: number;
  rng: number;
  round: number;
  active: number;
  ap: number;
  layers: Region[][];
  factions: Faction[];
  log: Entry[];
  winner: number | null;
  reason: string;
}
export function newGame(
  seed: number,
  opponents: OpponentCount = defaultOpponents,
  difficulty: Difficulty = defaultDifficulty,
): State {
  return {
    version: 3,
    rules: currentRules,
    playerTurnStartLand: eraCount * regions.filter((_, i) => initialOwner(opponents, i) === 0).length,
    playerCapturesThisRound: 0,
    opponents,
    difficulty,
    seed,
    rng: seed >>> 0,
    round: 1,
    active: 0,
    ap: actionsPerTurn(opponents),
    winner: null,
    reason: "",
    log: [],
    factions: Array.from({ length: opponents + 1 }, () => ({
      stock: { ...initialStock },
      tech: [],
      stand: 0,
      hungry: false,
      extraMarch: true,
    })),
    layers: Array.from({ length: eraCount }, (_, e) =>
      regions.map(({ terrain: t }, i) => {
        const owner = initialOwner(opponents, i);
        return {
          owner,
          city: Number(t === "city" || t === "village"),
          structures: Array.from({ length: buildingCapacity }, () => null),
          siege: null,
          army:
            e === 0 && owner >= 0 && factionCapitals[owner] === i
              ? { owner, kind: "infantry", level: 1, hp: 10, moves: 1 }
              : null,
        };
      }),
    ),
  };
}
export function roll(s: State) {
  s.rng = (Math.imul(s.rng, 1664525) + 1013904223) >>> 0;
  return s.rng / 4294967296;
}
