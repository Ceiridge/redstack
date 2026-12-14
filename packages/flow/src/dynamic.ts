import { compileRecipe, snap } from "./dynamic-recipe.js";

/** All products share this capacity. Storage is a terminal queue. */
export interface DynamicBuffer {
  readonly id: string;
  readonly capacity: number;
  /** Default item for initial stock and unlabelled input pulses. */
  readonly item?: string;
  readonly initial?: number;
  /** Optional stack or packed box size. Different items cannot share a slot. */
  readonly itemsPerSlot?: number;
  readonly storage?: boolean;
  /** Local lifetime from admission. Omit for inventory that does not expire. */
  readonly despawnTicks?: number;
}

export interface DynamicLink {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  /** Only transfer this item. Without a filter the batch can mix products. */
  readonly item?: string;
  /** Leave this many items (of the filtered type, if set) for local use. */
  readonly keep?: number;
  /** Equal taps get one transfer allowance each in turn, starting at index zero. */
  readonly tap?: { readonly index: number; readonly count: number };
  /** Up to batch items per transfer. Defaults to one item every tick. */
  readonly batch?: number;
  readonly everyTicks?: number;
  readonly delayTicks: number;
  readonly maxInFlight?: number;
  readonly despawnTicks?: number;
  /** Block reserves space at departure. Spill risks loss at arrival. */
  readonly onFull?: "block" | "spill";
  readonly stalls?: readonly { readonly fromTick: number; readonly untilTick: number }[];
}

/** One batch at atTick (default zero) or a series ending before untilTick. */
export interface DynamicPulse {
  readonly buffer: string;
  readonly item?: string;
  readonly amount: number;
  readonly atTick?: number;
  readonly everyTicks?: number;
  readonly untilTick?: number;
}

export interface RecipeAmount {
  readonly buffer: string;
  readonly item: string;
  /** Items per run. Fractional input is prepaid; fractional output accumulates. */
  readonly amount: number;
}

export interface DynamicRecipe {
  readonly id: string;
  readonly inputs: readonly RecipeAmount[];
  readonly outputs: readonly RecipeAmount[];
  readonly everyTicks: number;
  readonly delayTicks: number;
  /** Fraction of cumulative ingredient admissions allocated to this recipe. */
  readonly share?: number;
  /** By default all outputs must fit before any ingredient is used. */
  readonly onFull?: "block" | "spill";
}

export interface DynamicFlow {
  readonly item?: string;
  readonly buffers: readonly DynamicBuffer[];
  readonly links: readonly DynamicLink[];
  readonly recipes?: readonly DynamicRecipe[];
  readonly inputs?: readonly DynamicPulse[];
  readonly drains?: readonly DynamicPulse[];
}

export interface BufferStatus {
  readonly stock: number;
  readonly reserved: number;
  readonly peak: number;
  readonly firstFullTick?: number;
  readonly received: number;
  readonly sent: number;
  readonly drained: number;
  readonly spilled: number;
  readonly despawned: number;
}

export interface LinkStatus {
  readonly sent: number;
  readonly received: number;
  readonly inFlight: number;
  readonly peakInFlight: number;
  readonly spilled: number;
  readonly despawned: number;
  /** Time ready to send with stock, waiting for space or for a stall to end. */
  readonly blockedTicks: number;
  readonly stalledTicks: number;
}

export interface DynamicFlowReport {
  readonly basis: "estimate";
  readonly item?: string;
  readonly durationTicks: number;
  readonly eventTicks: number;
  readonly buffers: ReadonlyMap<string, BufferStatus>;
  readonly links: ReadonlyMap<string, LinkStatus>;
  readonly delivered: number;
  readonly deliveredPerHour: number;
  readonly firstDeliveryTick?: number;
  readonly lastDeliveryTick?: number;
  /** When the last queued or traveling item cleared. Absent if work remains. */
  readonly drainedAtTick?: number;
  readonly balance: {
    readonly initial: number;
    readonly injected: number;
    readonly buffered: number;
    readonly inFlight: number;
    readonly drained: number;
    readonly spilled: number;
    readonly despawned: number;
  };
}

export interface RecipeStatus {
  readonly runs: number;
  readonly blockedTicks: number;
  readonly starvedTicks: number;
  readonly inFlight: number;
  readonly spilled: number;
  readonly consumed: Readonly<Record<string, number>>;
  readonly produced: Readonly<Record<string, number>>;
}

export interface ItemBalance extends Readonly<DynamicFlowReport["balance"]> {
  readonly consumed: number;
  readonly produced: number;
  readonly delivered: number;
  readonly deliveredPerHour: number;
}

export interface DynamicSimulation extends DynamicFlowReport {
  readonly buffers: ReadonlyMap<string, BufferStatus & { readonly stockByItem: Readonly<Record<string, number>> }>;
  readonly balance: DynamicFlowReport["balance"] & { readonly consumed?: number; readonly produced?: number };
  readonly byItem: Readonly<Record<string, ItemBalance>>;
  readonly recipes: Readonly<Record<string, RecipeStatus>>;
}

type Action = () => void;
type Phase = "expire" | "drain" | "arrive" | "input" | "wake";
type Events = Record<Phase, Action[]>;

/** One heap entry per active tick. Events at a tick run in phase then insertion order. */
class Calendar {
  private readonly heap: number[] = [];
  private readonly events = new Map<number, Events>();
  constructor(private readonly end: number) {}

  add(tick: number, phase: Phase, action: Action): void {
    if (tick >= this.end) return;
    let bucket = this.events.get(tick);
    if (!bucket) {
      bucket = { expire: [], drain: [], arrive: [], input: [], wake: [] };
      this.events.set(tick, bucket);
      let i = this.heap.length;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (this.heap[parent]! < tick) break;
        this.heap[i] = this.heap[parent]!;
        i = parent;
      }
      this.heap[i] = tick;
    }
    bucket[phase].push(action);
  }

  next(): number | undefined {
    return this.heap[0];
  }

  run(tick: number): void {
    const last = this.heap.pop()!;
    if (this.heap.length) {
      let i = 0;
      while (2 * i + 1 < this.heap.length) {
        let child = 2 * i + 1;
        if (this.heap[child + 1]! < this.heap[child]!) child++;
        if (this.heap[child]! >= last) break;
        this.heap[i] = this.heap[child]!;
        i = child;
      }
      this.heap[i] = last;
    }
    const bucket = this.events.get(tick)!;
    this.events.delete(tick);
    for (const phase of Object.values(bucket)) for (const action of phase) action();
  }
}

function integer(n: number, name: string, min = 1): number {
  if (!Number.isSafeInteger(n) || n < min) throw new Error(`${name}: use an integer of at least ${min}.`);
  return n;
}

/** Quantize the cumulative schedule, not each interval. Group sub-tick transfers. */
function cadence(period: number) {
  if (!(period > 0 && Number.isFinite(period))) throw new Error("Use a positive finite everyTicks.");
  let start = 0;
  let index = 0;
  let next = 0;
  return (tick: number) => {
    if (tick !== next) {
      start = tick;
      index = 0;
    }
    const end = Math.max(index + 1, Math.ceil(snap((tick - start + 1) / period)));
    const count = integer(end - index, "Transfers per tick");
    index = end;
    next = start + Math.max(tick - start + 1, Math.floor(snap(index * period)));
    return { count, next };
  };
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** Deterministic stage 1 estimate over [0, durationTicks). See docs/DYNAMIC-FLOW.md. */
export function simulateFlow(model: DynamicFlow, durationTicks: number): DynamicSimulation {
  const calendar = new Calendar(integer(durationTicks, "durationTicks"));
  const buffers = new Map<string, Mutable<BufferStatus> & { stockByItem: Record<string, number> }>();
  const links = new Map<string, Mutable<LinkStatus>>();
  const recipes = new Map<string, RecipeStatus>();
  const items = new Map<string, Mutable<ItemBalance>>();
  function account(item: string) {
    if (!item) throw new Error("Specify a nonempty item id.");
    let balance = items.get(item);
    if (!balance) {
      balance = { initial: 0, injected: 0, produced: 0, consumed: 0, buffered: 0, inFlight: 0,
        drained: 0, spilled: 0, despawned: 0, delivered: 0, deliveredPerHour: 0 };
      items.set(item, balance);
    }
    return balance;
  }
  const dirty = new Set<Action>();
  const finish: Action[] = [];
  let tick = 0;
  let eventTicks = 0;
  let firstDeliveryTick: number | undefined;
  let lastDeliveryTick: number | undefined;
  let cleared = 0;

  function queue(b: DynamicBuffer) {
    if (!b.id || buffers.has(b.id)) throw new Error(`Use a unique buffer id: "${b.id}".`);
    const capacity = integer(b.capacity, `${b.id} capacity`);
    const seed = integer(b.initial ?? 0, `${b.id} initial`, 0);
    if (seed > capacity) throw new Error(`${b.id}: initial stock exceeds capacity.`);
    if (b.despawnTicks !== undefined) integer(b.despawnTicks, `${b.id} despawnTicks`);
    const slot = integer(b.itemsPerSlot ?? 1, `${b.id} itemsPerSlot`);
    if (capacity % slot) throw new Error(`${b.id}: use a whole number of storage slots.`);
    const stock: Record<string, number> = Object.create(null);
    const reservations = new Map<string, number>();
    const admitted = new Map<string, number>();
    let admissions = 0;
    const state: Mutable<BufferStatus> & { stockByItem: Record<string, number> } = {
      stock: 0, reserved: 0, peak: 0, received: 0, sent: 0, drained: 0, spilled: 0, despawned: 0,
      stockByItem: stock,
    };
    buffers.set(b.id, state);
    const incoming: Action[] = [];
    const outgoing: Action[] = [];
    const available = (item: string) => stock[item] ?? 0;
    const occupied = (item: string) => available(item) + (reservations.get(item) ?? 0);
    const size = (n: number) => Math.ceil(n / slot) * slot;
    // Test the net change of one atomic recipe, including freed input slots.
    function fits(delta: ReadonlyMap<string, number>) {
      let used = 0;
      for (const item of admitted.keys()) used += size(occupied(item) + (delta.get(item) ?? 0));
      for (const [item, n] of delta) if (!admitted.has(item)) used += size(n);
      return used <= capacity;
    }
    function room(item: string) {
      if (slot === 1) return capacity - state.stock - state.reserved;
      let free = capacity - occupied(item);
      for (const other of admitted.keys()) if (other !== item) free -= size(occupied(other));
      return free;
    }
    function reserve(item: string, n: number) {
      if (!admitted.has(item)) admitted.set(item, 0);
      reservations.set(item, (reservations.get(item) ?? 0) + n);
      state.reserved += n;
    }
    function take(item: string, n: number): number {
      const count = Math.min(n, available(item));
      if (count) {
        stock[item] = available(item) - count;
        state.stock -= count;
        for (const send of incoming) dirty.add(send);
        for (const send of outgoing) dirty.add(send);
      }
      return count;
    }
    function put(item: string, n: number): number {
      const count = Math.min(n, room(item));
      state.spilled += n - count;
      account(item).spilled += n - count;
      if (!count) return 0;
      stock[item] = available(item) + count;
      state.stock += count;
      const through = (admitted.get(item) ?? 0) + count;
      admitted.set(item, through);
      admissions += count;
      state.peak = Math.max(state.peak, state.stock);
      if (state.stock === capacity) state.firstFullTick ??= tick;
      for (const send of outgoing) dirty.add(send);
      if (b.despawnTicks !== undefined) {
        // FIFO: earlier departures count against the oldest batch first.
        calendar.add(tick + b.despawnTicks, "expire", () => {
          const expired = take(item, Math.max(0, through - (admitted.get(item)! - available(item))));
          state.despawned += expired;
          account(item).despawned += expired;
          if (expired && !b.storage) cleared = tick;
        });
      }
      return count;
    }
    const item = b.item ?? model.item ?? "(unspecified)";
    if (seed || b.item || model.item) {
      account(item).initial += seed;
      put(item, seed);
    }
    return { b, item, state, incoming, outgoing, available, admitted, admissions: () => admissions, room, fits, reserve, take, put };
  }
  const queues = new Map(model.buffers.map(b => [b.id, queue(b)]));
  function get(id: string) {
    const q = queues.get(id);
    if (!q) throw new Error(`Unknown buffer "${id}". Check the buffer id.`);
    return q;
  }

  type Queue = ReturnType<typeof queue>;
  function arrive(dst: Queue, item: string, n: number) {
    const accepted = dst.put(item, n);
    dst.state.received += accepted;
    if (accepted < n || dst.b.storage) cleared = tick;
    if (dst.b.storage && accepted) {
      account(item).delivered += accepted;
      firstDeliveryTick ??= tick;
      lastDeliveryTick = tick;
    }
    return accepted;
  }

  for (const link of model.links) {
    if (!link.id || links.has(link.id)) throw new Error(`Use a unique link id: "${link.id}".`);
    const src = get(link.from);
    const dst = get(link.to);
    if (src.b.storage) throw new Error(`${link.id}: use a drain to empty terminal storage.`);
    const keep = integer(link.keep ?? 0, `${link.id} keep`, 0);
    const tap = link.tap;
    if (tap && integer(tap.index, `${link.id} tap index`, 0) >= integer(tap.count, `${link.id} tap count`)) {
      throw new Error(`${link.id}: tap index must be smaller than tap count.`);
    }
    if (link.item !== undefined) account(link.item);
    const batch = integer(link.batch ?? 1, `${link.id} batch`);
    const delay = integer(link.delayTicks, `${link.id} delayTicks`);
    const limit = integer(link.maxInFlight ?? Number.MAX_SAFE_INTEGER, `${link.id} maxInFlight`);
    const ttl = link.despawnTicks;
    if (ttl !== undefined) integer(ttl, `${link.id} despawnTicks`);
    const reserve = link.onFull !== "spill";
    const step = cadence(link.everyTicks ?? 1);
    const state = { sent: 0, received: 0, inFlight: 0, peakInFlight: 0, spilled: 0, despawned: 0, blockedTicks: 0, stalledTicks: 0 };
    links.set(link.id, state);
    let stalls = 0;
    let ready = 0;
    let waiting: "blockedTicks" | "stalledTicks" | undefined;
    let since = 0;
    function wait(reason?: typeof waiting) {
      if (waiting) state[waiting] += tick - since;
      waiting = reason;
      since = tick;
    }
    function send() {
      wait();
      const quota = tap ? Math.ceil((src.admissions() - tap.index) / tap.count) - state.sent : Infinity;
      const available = Math.min(quota, (link.item ? src.available(link.item) : src.state.stock) - keep);
      if (available <= 0 || tick < ready) return;
      if (stalls) return wait("stalledTicks");
      let left = Math.min(available, limit - state.inFlight);
      let started = false;
      for (const item of link.item ? [link.item] : src.admitted.keys()) {
        if (!left) break;
        const space = Math.min(src.available(item), reserve ? dst.room(item) : Infinity);
        if (!space) continue;
        if (!started) {
          const { count, next } = step(tick);
          left = Math.min(left, batch * count);
          started = true;
          ready = next;
          calendar.add(ready, "wake", () => dirty.add(send));
        }
        const n = src.take(item, Math.min(space, left));
        left -= n;
        src.state.sent += n;
        state.sent += n;
        state.inFlight += n;
        account(item).inFlight += n;
        state.peakInFlight = Math.max(state.peakInFlight, state.inFlight);
        if (reserve) dst.reserve(item, n);
        const expires = ttl !== undefined && ttl <= delay;
        calendar.add(tick + (expires ? ttl : delay), expires ? "expire" : "arrive", () => {
          state.inFlight -= n;
          account(item).inFlight -= n;
          if (reserve) dst.reserve(item, -n);
          dirty.add(send);
          if (expires) {
            state.despawned += n;
            account(item).despawned += n;
            cleared = tick;
            if (reserve) for (const other of dst.incoming) dirty.add(other);
            return;
          }
          const accepted = arrive(dst, item, n);
          state.received += accepted;
          state.spilled += n - accepted;
        });
      }
      if (!started) wait("blockedTicks");
    }
    src.outgoing.push(send);
    dst.incoming.push(send);
    finish.push(() => wait());
    for (const s of link.stalls ?? []) {
      integer(s.fromTick, `${link.id} fromTick`, 0);
      integer(s.untilTick, `${link.id} untilTick`, s.fromTick + 1);
      calendar.add(s.fromTick, "wake", () => { stalls++; dirty.add(send); });
      calendar.add(s.untilTick, "wake", () => { stalls--; dirty.add(send); });
    }
    if (src.state.stock) calendar.add(0, "wake", () => dirty.add(send));
  }

  for (const recipe of model.recipes ?? []) {
    const { id } = recipe;
    if (!id || recipes.has(id)) throw new Error(`Use a unique recipe id: "${id}".`);
    const delay = integer(recipe.delayTicks, `${id} delayTicks`);
    const step = cadence(recipe.everyTicks);
    const plan = compileRecipe(recipe, get);
    const reserve = recipe.onFull !== "spill";
    const consumed: Record<string, number> = Object.create(null);
    const produced: Record<string, number> = Object.create(null);
    const state = { runs: 0, blockedTicks: 0, starvedTicks: 0, inFlight: 0, spilled: 0, consumed, produced };
    recipes.set(id, state);
    let ready = 0, since = 0;
    let waiting: "starvedTicks" | "blockedTicks" | undefined;
    function stopWaiting() {
      if (waiting) state[waiting] += tick - since;
      waiting = undefined;
    }
    function run() {
      if (tick < ready) return;
      stopWaiting();
      let left = 1;
      do {
        const batch = plan(state.runs);
        if (typeof batch === "string") {
          if (tick >= ready) {
            waiting = batch;
            since = tick;
          }
          return;
        }
        if (tick >= ready) {
          const { count, next } = step(tick);
          left = count;
          ready = next;
          calendar.add(ready, "wake", () => dirty.add(run));
        }
        state.runs++;
        for (const { q, item, n } of batch.take) {
          q.take(item, n);
          q.state.sent += n;
          consumed[item] = (consumed[item] ?? 0) + n;
          account(item).consumed += n;
          cleared = tick;
        }
        for (const { q, item, n } of batch.put) {
          if (reserve) q.reserve(item, n);
          state.inFlight += n;
          produced[item] = (produced[item] ?? 0) + n;
          account(item).produced += n;
          account(item).inFlight += n;
          calendar.add(tick + delay, "arrive", () => {
            if (reserve) q.reserve(item, -n);
            state.inFlight -= n;
            account(item).inFlight -= n;
            state.spilled += n - arrive(q, item, n);
          });
        }
      } while (--left);
    }
    for (const { buffer, item } of recipe.inputs) {
      account(item);
      get(buffer).outgoing.push(run);
    }
    for (const { buffer, item } of recipe.outputs) {
      account(item);
      get(buffer).incoming.push(run);
    }
    finish.push(stopWaiting);
    calendar.add(0, "wake", () => dirty.add(run));
  }

  function schedule(pulse: DynamicPulse, phase: "input" | "drain") {
    const q = get(pulse.buffer);
    const item = pulse.item ?? q.item;
    if (phase === "input" || pulse.item !== undefined) account(item);
    const amount = integer(pulse.amount, `${phase} amount`);
    const start = integer(pulse.atTick ?? 0, `${phase} atTick`, 0);
    const end = pulse.untilTick === undefined ? durationTicks : integer(pulse.untilTick, `${phase} untilTick`, start + 1);
    const step = pulse.everyTicks === undefined ? undefined : cadence(pulse.everyTicks);
    function run() {
      const due = step?.(tick);
      const n = integer(amount * (due?.count ?? 1), `${phase} batch`);
      if (phase === "input") {
        account(item).injected += n;
        q.put(item, n);
      } else {
        let left = n;
        for (const product of pulse.item ? [item] : q.admitted.keys()) {
          const removed = q.take(product, left);
          q.state.drained += removed;
          account(product).drained += removed;
          if (removed && !q.b.storage) cleared = tick;
          left -= removed;
          if (!left) break;
        }
      }
      if (due && due.next < end) calendar.add(due.next, phase, run);
    }
    calendar.add(start, phase, run);
  }
  for (const pulse of model.inputs ?? []) schedule(pulse, "input");
  for (const pulse of model.drains ?? []) schedule(pulse, "drain");
  while (calendar.next() !== undefined) {
    tick = calendar.next()!;
    eventTicks++;
    calendar.run(tick);
    // Downstream departures can unblock upstream links in this same tick.
    for (const send of dirty) {
      dirty.delete(send);
      send();
    }
  }
  tick = durationTicks;
  for (const close of finish) close();
  let pending = 0, delivered = 0;
  for (const { b, state } of queues.values()) {
    for (const [item, n] of Object.entries(state.stockByItem)) account(item).buffered += n;
    if (!b.storage) pending += state.stock;
  }
  const balance = { initial: 0, injected: 0, buffered: 0, inFlight: 0, drained: 0, spilled: 0, despawned: 0 };
  let consumed = 0, produced = 0;
  for (const [item, b] of items) {
    const total = integer(b.initial + b.injected + b.produced, `${item} total`, 0);
    if (total !== b.buffered + b.inFlight + b.drained + b.consumed + b.spilled + b.despawned) {
      throw new Error(`Dynamic flow lost track of ${item}.`);
    }
    b.deliveredPerHour = b.delivered * 72_000 / durationTicks;
    delivered += b.delivered;
    consumed += b.consumed;
    produced += b.produced;
    for (const k of Object.keys(balance) as (keyof typeof balance)[]) balance[k] += b[k];
  }
  integer(balance.initial + balance.injected + produced, "Total items", 0);
  return {
    basis: "estimate", item: model.item, durationTicks, eventTicks, buffers, links,
    delivered, deliveredPerHour: delivered * 72_000 / durationTicks, firstDeliveryTick, lastDeliveryTick,
    drainedAtTick: pending || balance.inFlight ? undefined : cleared,
    balance: recipes.size ? { ...balance, consumed, produced } : balance,
    byItem: Object.fromEntries(items), recipes: Object.fromEntries(recipes),
  };
}
