/**
 * Shapes of the game-mechanics tables. The data itself is generated from the
 * running game (scripts/mechanics-dump.mjs, docs/MECHANICS.md); one module per
 * game version in ./data.
 */

/**
 * What a piston does with a block it pushes or pulls (PistonBaseBlock#isPushable
 * plus the state's push reaction):
 * - normal: moves (pushed and pulled)
 * - destroy: breaks and drops its item
 * - block: does not move and stops the piston (also every block with a block entity)
 * - push_only: can be pushed, not pulled (glazed terracotta)
 * - ignore: the piston ignores it
 *
 * 26.3 renamed the game's enum to PUSH_PULL, POPPED, IMMOVEABLE, PUSH and
 * IGNORE_ENTITY; these are the older, better known names.
 */
export type PushReaction = "normal" | "destroy" | "block" | "ignore" | "push_only";

/** Facts that belong to a block state. A block's record holds the default state's values. */
export interface StateFacts {
  readonly pushReaction: PushReaction;
  /** BlockState#isRedstoneConductor: the block carries power to its neighbours (stone yes, glass no) */
  readonly conductor: boolean;
  /** BlockState#isSignalSource: the block emits a signal itself (lever, observer, redstone block) */
  readonly signalSource: boolean;
  /** BlockState#hasAnalogOutputSignal: a comparator can read it (containers, composter, cake) */
  readonly analogOutput: boolean;
  /** BlockState#canBeReplaced: placing a block into it replaces it (air, water, short grass) */
  readonly replaceable: boolean;
  /** BlockState#hasBlockEntity */
  readonly blockEntity: boolean;
  /** BlockState#isCollisionShapeFullBlock: the collision box is the whole cube */
  readonly fullCube: boolean;
  /** BlockState#isRandomlyTicking: random ticks change it (crops, ice, copper) */
  readonly randomTicks: boolean;
  /** BlockState#getDestroySpeed: hardness; -1 means it cannot be broken */
  readonly destroyTime: number;
}

export type StateField = keyof StateFacts;

/** A state fact that is not the same in every state of a block, with the properties that decide it. */
export interface StateDependence {
  readonly field: StateField;
  /** The block-state properties the value depends on, in key order */
  readonly properties: readonly string[];
  /** Key "prop=value,prop=value" (properties in the order above) → value */
  readonly values: Readonly<Record<string, StateFacts[StateField]>>;
}

/** A block's facts as stored in the data module (without its id). */
export interface BlockData extends StateFacts {
  /** Block#getExplosionResistance */
  readonly explosionResistance: number;
  /** Block#getFriction: 0.6 normal, 0.98 ice, 0.8 slime */
  readonly friction: number;
  /** Block#getSpeedFactor: 0.4 soul sand and honey */
  readonly speedFactor: number;
  /** Block#getJumpFactor: 0.5 honey */
  readonly jumpFactor: number;
  /** In block tag minecraft:occludes_vibration_signals: a vibration cannot pass through it */
  readonly occludesVibrations: boolean;
  /** In block tag minecraft:dampens_vibrations: wool and carpets */
  readonly dampensVibrations: boolean;
  /**
   * PistonStructureResolver#isSticky: a moving slime or honey block takes its movable neighbours with it
   * (on the sides across the push; blocks that break or do not move stay)
   */
  readonly sticky: boolean;
  /** Only on sticky blocks: the blocks it does not hold although it is sticky (slime and honey do not hold each other) */
  readonly notStickingTo?: readonly string[];
  /** The default state's property values (all properties of the block) */
  readonly defaultState: Readonly<Record<string, string>>;
  /** State facts that differ between states; absent when every state has the record's values */
  readonly byState?: readonly StateDependence[];
}

export interface BlockFacts extends BlockData {
  readonly id: string;
}

export interface ItemData {
  /** Item#getDefaultMaxStackSize */
  readonly maxStackSize: number;
  /** ItemStack#getMaxDamage of the default stack: uses before it breaks; 0 if it does not wear */
  readonly maxDamage: number;
}

export interface ItemFacts extends ItemData {
  readonly id: string;
}

export interface Fuel {
  readonly item: string;
  /** Standard furnace smelts per item under continuous load, including fractions. */
  readonly smelts: number;
  /** Item left after consuming the fuel, e.g. minecraft:bucket for a lava bucket. */
  readonly remainder?: string;
}

export interface ItemProcessingData {
  readonly fuels: readonly Fuel[];
  /** Chance of adding one layer at levels 1–6, by namespaced item id. The first layer is guaranteed. */
  readonly compostChances: Readonly<Record<string, number>>;
}

export interface GameEventData {
  /** VibrationSystem#getGameEventFrequency: comparator output of a sculk sensor that hears it; 0 = not a vibration */
  readonly frequency: number;
  /** GameEvent#notificationRadius in blocks */
  readonly notificationRadius: number;
  /** In game event tag minecraft:vibrations: sculk sensors (normal and calibrated) listen for it */
  readonly vibration: boolean;
  /** In game event tag minecraft:ignore_vibrations_sneaking */
  readonly ignoredWhenSneaking: boolean;
}

export interface GameEventFacts extends GameEventData {
  readonly id: string;
}

export interface SculkSensorTiming {
  /** Game ticks the sensor stays active (powered) after it hears a vibration */
  readonly activeTicks: number;
  /** Game ticks it then stays deaf (cooldown) before it can hear again */
  readonly cooldownTicks: number;
  /** Blocks within which it hears vibrations */
  readonly listenerRadius: number;
}

/** Timing constants in game ticks (20 per second), each read from the game code; plus the piston's push limit. */
export interface Timing {
  readonly sculkSensor: SculkSensorTiming;
  readonly calibratedSculkSensor: SculkSensorTiming;
  readonly hopper: {
    /** Game ticks a hopper waits after moving an item (72,000 / 8 = 9,000 items per hour) */
    readonly moveCooldownTicks: number;
    readonly slots: number;
  };
  readonly dispenser: {
    /** Game ticks from being powered to firing (droppers too) */
    readonly triggerDelayTicks: number;
  };
  readonly observer: {
    /** Game ticks from the observed change to the output pulse */
    readonly delayTicks: number;
    /** Length of the output pulse */
    readonly pulseTicks: number;
  };
  readonly piston: {
    /** Game ticks a piston takes to extend or retract */
    readonly extendTicks: number;
    /** Blocks a piston moves at most (a count, not ticks); one more and it does not move */
    readonly pushLimit: number;
  };
  readonly comparator: { readonly delayTicks: number };
  readonly repeater: {
    /** Delay for the repeater settings 1 to 4 */
    readonly delayTicksBySetting: readonly number[];
  };
  readonly redstoneTorch: {
    readonly toggleDelayTicks: number;
    /** Toggles within burnoutWindowTicks that burn a torch out */
    readonly burnoutToggles: number;
    readonly burnoutWindowTicks: number;
    /** A burnt-out torch tries to light again after this */
    readonly burnoutRestartTicks: number;
  };
  readonly crafter: {
    /** Game ticks from being powered to crafting */
    readonly triggerDelayTicks: number;
    /** Game ticks the crafter shows the crafting state */
    readonly craftingTicks: number;
  };
  /** Game ticks per block of flow */
  readonly water: { readonly flowTicks: number };
  readonly lava: { readonly flowTicks: number; readonly flowTicksNether: number };
  /** Game ticks a button stays pressed, per block id */
  readonly buttons: { readonly pressedTicks: Readonly<Record<string, number>> };
  /** Game ticks between a pressure plate's checks for something standing on it, per block id */
  readonly pressurePlates: { readonly pressedTicks: Readonly<Record<string, number>> };
}

/** One game version's tables. */
export interface MechanicsData extends ItemProcessingData {
  readonly version: string;
  readonly dataVersion: number;
  readonly blocks: Readonly<Record<string, BlockData>>;
  readonly items: Readonly<Record<string, ItemData>>;
  readonly gameEvents: Readonly<Record<string, GameEventData>>;
  readonly timing: Timing;
}
