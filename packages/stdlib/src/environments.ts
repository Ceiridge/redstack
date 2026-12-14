import { Assembly, type AssemblyOptions, type Environment, type Platform, type ResolveOptions, type ResolvedAssembly, VANILLA_26_3 } from "@redstack/core";
import { MECHANICS_VERSIONS, mechanicsFor } from "@redstack/mechanics";
import { type ServerPlacement, type ServerPreflight, serverPreflight } from "./server-preflight.js";

export * from "./server-preflight.js";

/**
 * Environment presets. Pass one to an assembly (`{ env }`) so rates and
 * block states fit the target server. Values that are guesses say so in
 * `notes`; measure on the real server before relying on them.
 */

export const vanilla = VANILLA_26_3;

/** Planning baseline for Paper. No server configuration or measurement is implied. */
export const paperDefaults: Environment = {
  ...VANILLA_26_3,
  id: "paper-26.3",
  name: "Paper 26.3 (assumed defaults)",
  platform: "paper",
  notes: ["Assumes vanilla values for the settings in this model. Check the effective settings for the target world."],
};

/**
 * DonutSMP planning hypothesis. Market captures do not establish game settings.
 */
export const donutGuess: Environment = {
  ...paperDefaults,
  id: "donut-guess",
  name: "DonutSMP (guessed)",
  simulationDistance: 4,
  notes: ["Not measured: assumes Paper 26.3 with vanilla rates and simulation distance 4."],
};

export const environments = { vanilla, paperDefaults, donutGuess } as const;

function preset(name: unknown): Environment {
  if (typeof name !== "string" || !Object.hasOwn(environments, name)) {
    throw new Error(`Unknown server preset. Choose ${Object.keys(environments).join(", ")}.`);
  }
  return environments[name as keyof typeof environments];
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new Error(`Server profile: use a JSON object for ${field}.`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`Server profile: give ${field} a nonempty string.`);
  return value.trim();
}

function integer(value: unknown, field: string, min = 1): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > 2_147_483_647) {
    throw new Error(`Server profile: use an integer from ${min} to 2147483647 for ${field}.`);
  }
  return value;
}

const platforms: readonly Platform[] = ["vanilla", "fabric", "spigot", "paper", "purpur", "folia"];

/** Parse a preset key, a complete Environment or explicit overrides of a named base. See docs/SERVER-PROFILES.md. */
export function parseServerProfile(input: unknown): Environment {
  if (typeof input === "string") return preset(input);
  const raw = record(input, "the profile");
  for (const key of Object.keys(raw)) {
    if (key !== "base" && !Object.hasOwn(vanilla, key)) throw new Error(`Server profile: unknown field "${key}". Check docs/SERVER-PROFILES.md.`);
  }
  const base = Object.hasOwn(raw, "base") ? preset(raw.base) : undefined;
  const id = text(raw.id, "id");
  if (Object.hasOwn(raw, "minecraft") !== Object.hasOwn(raw, "dataVersion")) {
    throw new Error("Server profile: set minecraft and dataVersion together.");
  }
  const values: Record<string, unknown> = { ...base, ...raw };
  const minecraft = text(values.minecraft, "minecraft");
  const dataVersion = integer(values.dataVersion, "dataVersion");
  if (MECHANICS_VERSIONS.includes(minecraft) && mechanicsFor(minecraft).dataVersion !== dataVersion) {
    throw new Error(`Server profile: use dataVersion ${mechanicsFor(minecraft).dataVersion} for Minecraft ${minecraft}.`);
  }
  const platform = platforms.find((p) => p === values.platform);
  if (!platform) throw new Error(`Server profile: choose a platform from ${platforms.join(", ")}.`);
  const growthModifiers: Record<string, number> = {};
  for (const [crop, percent] of Object.entries(record(values.growthModifiers, "growthModifiers"))) {
    if (!/^[a-z][a-z0-9_]*$/.test(crop) || Object.hasOwn(Object.prototype, crop)) {
      throw new Error(`Server profile: use a crop key such as "cactus" in growthModifiers, not "${crop}".`);
    }
    growthModifiers[crop] = integer(percent, `growthModifiers.${crop}`, 0);
  }
  const notes = Object.hasOwn(raw, "notes") ? raw.notes : [];
  if (!Array.isArray(notes)) throw new Error("Server profile: use an array of strings for notes.");
  const assumptions = base ? Object.keys(base).filter((k) => !["name", "notes"].includes(k) && !Object.hasOwn(raw, k)) : [];
  return {
    id,
    name: Object.hasOwn(raw, "name") ? text(raw.name, "name") : id,
    minecraft, dataVersion, platform,
    randomTickSpeed: integer(values.randomTickSpeed, "randomTickSpeed", 0),
    hopperTransferTicks: integer(values.hopperTransferTicks, "hopperTransferTicks"),
    hopperAmount: integer(values.hopperAmount, "hopperAmount"),
    growthModifiers,
    simulationDistance: integer(values.simulationDistance, "simulationDistance"),
    notes: [
      ...(base && assumptions.length ? [`Assumed from ${base.name}: ${assumptions.join(", ")}.`] : []),
      ...notes.map((n: unknown) => text(n, "notes")),
    ],
  };
}

/** Builds a variant, e.g. a server with a 200 % cactus growth modifier. */
export function withSettings(base: Environment, changes: Partial<Omit<Environment, "id">> & { id: string }): Environment {
  // A preset's notes describe its original values, not the overrides.
  const presetName = Object.entries(environments).find(([, env]) => env === base)?.[0];
  if (presetName) return parseServerProfile({ base: presetName, ...changes });
  const overrides = Object.keys(changes).filter((k) => k !== "id" && k !== "name");
  const notes = changes.notes ?? (overrides.length
    ? base.notes.map((note) => `Before overriding ${overrides.join(", ")}: ${note}`)
    : base.notes);
  return parseServerProfile({ ...base, ...changes, notes, growthModifiers: { ...base.growthModifiers, ...changes.growthModifiers } });
}

/** Build rates with the profile from the start. Check the actual layout each time the CLI resolves it. */
export class ServerAssembly extends Assembly {
  readonly #placement: ServerPlacement;

  constructor(name: string, options: AssemblyOptions & ServerPlacement) {
    super(name, { ...options, env: parseServerProfile(options.env ?? vanilla) });
    this.#placement = { origin: options.origin, afkSpot: options.afkSpot };
  }

  override resolve(options: ResolveOptions = {}): ResolvedAssembly & { readonly preflight: ServerPreflight } {
    const a = super.resolve(options);
    const preflight = serverPreflight(a, this.#placement);
    return { ...a, preflight, diagnostics: [...a.diagnostics, ...preflight.diagnostics] };
  }
}
