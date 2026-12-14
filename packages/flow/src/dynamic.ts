/** A finite queue of one item type. Storage is a terminal queue. */
export interface DynamicBuffer {
  readonly id: string;
  readonly capacity: number;
  readonly initial?: number;
  readonly storage?: boolean;
  /** Local lifetime from admission. Omit for inventory that does not expire. */
  readonly despawnTicks?: number;
}

export interface DynamicLink {
  readonly id: string;
  readonly from: string;
  readonly to: string;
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
  readonly amount: number;
  readonly atTick?: number;
  readonly everyTicks?: number;
  readonly untilTick?: number;
}

export interface DynamicFlow {
  readonly item?: string;
  readonly buffers: readonly DynamicBuffer[];
  readonly links: readonly DynamicLink[];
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

/** Keep a transfer at an exact tick boundary despite roundoff in the hourly rate. */
function snap(n: number) {
  const nearest = Math.round(n);
  return Math.abs(n - nearest) <= 2 * Number.EPSILON * n ? nearest : n;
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
export function simulateFlow(model: DynamicFlow, durationTicks: number): DynamicFlowReport {
  const calendar = new Calendar(integer(durationTicks, "durationTicks"));
  const buffers = new Map<string, Mutable<BufferStatus>>();
  const links = new Map<string, Mutable<LinkStatus>>();
  const dirty = new Set<Action>();
  const finish: Action[] = [];
  let tick = 0;
  let eventTicks = 0;
  let initial = 0;
  let injected = 0;
  let delivered = 0;
  let firstDeliveryTick: number | undefined;
  let lastDeliveryTick: number | undefined;
  let cleared = 0;

  function queue(b: DynamicBuffer) {
    if (!b.id || buffers.has(b.id)) throw new Error(`Use a unique buffer id: "${b.id}".`);
    const capacity = integer(b.capacity, `${b.id} capacity`);
    const seed = integer(b.initial ?? 0, `${b.id} initial`, 0);
    if (seed > capacity) throw new Error(`${b.id}: initial stock exceeds capacity.`);
    if (b.despawnTicks !== undefined) integer(b.despawnTicks, `${b.id} despawnTicks`);
    const state: Mutable<BufferStatus> = {
      stock: 0, reserved: 0, peak: 0, received: 0, sent: 0, drained: 0, spilled: 0, despawned: 0,
    };
    buffers.set(b.id, state);
    const incoming: Action[] = [];
    const outgoing: Action[] = [];
    const room = () => capacity - state.stock - state.reserved;
    function take(n: number): number {
      const count = Math.min(n, state.stock);
      if (count) {
        state.stock -= count;
        for (const send of incoming) dirty.add(send);
        if (!state.stock) for (const send of outgoing) dirty.add(send);
      }
      return count;
    }
    let admitted = 0;
    function put(n: number): number {
      const count = Math.min(n, room());
      state.spilled += n - count;
      if (!count) return 0;
      state.stock += count;
      admitted += count;
      state.peak = Math.max(state.peak, state.stock);
      if (state.stock === capacity) state.firstFullTick ??= tick;
      for (const send of outgoing) dirty.add(send);
      if (b.despawnTicks !== undefined) {
        // FIFO: earlier departures count against the oldest batch first.
        const through = admitted;
        calendar.add(tick + b.despawnTicks, "expire", () => {
          const expired = take(Math.max(0, through - (admitted - state.stock)));
          state.despawned += expired;
          if (expired && !b.storage) cleared = tick;
        });
      }
      return count;
    }
    initial += seed;
    put(seed);
    return { b, state, incoming, outgoing, room, take, put };
  }
  const queues = new Map(model.buffers.map(b => [b.id, queue(b)]));
  function get(id: string) {
    const q = queues.get(id);
    if (!q) throw new Error(`Unknown buffer "${id}". Check the buffer id.`);
    return q;
  }

  for (const link of model.links) {
    if (!link.id || links.has(link.id)) throw new Error(`Use a unique link id: "${link.id}".`);
    const src = get(link.from);
    const dst = get(link.to);
    if (src.b.storage) throw new Error(`${link.id}: use a drain to empty terminal storage.`);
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
      if (!src.state.stock || tick < ready) return;
      if (stalls) return wait("stalledTicks");
      const space = Math.min(limit - state.inFlight, reserve ? dst.room() : Infinity);
      if (!space) return wait("blockedTicks");
      const { count, next } = step(tick);
      const n = src.take(Math.min(space, batch * count));
      src.state.sent += n;
      state.sent += n;
      state.inFlight += n;
      state.peakInFlight = Math.max(state.peakInFlight, state.inFlight);
      if (reserve) dst.state.reserved += n;
      ready = next;
      calendar.add(ready, "wake", () => dirty.add(send));
      const expires = ttl !== undefined && ttl <= delay;
      calendar.add(tick + (expires ? ttl : delay), expires ? "expire" : "arrive", () => {
        state.inFlight -= n;
        if (reserve) dst.state.reserved -= n;
        dirty.add(send);
        if (expires) {
          state.despawned += n;
          cleared = tick;
          if (reserve) for (const other of dst.incoming) dirty.add(other);
          return;
        }
        const accepted = dst.put(n);
        state.received += accepted;
        state.spilled += n - accepted;
        dst.state.received += accepted;
        if (accepted < n || dst.b.storage) cleared = tick;
        if (dst.b.storage && accepted) {
          delivered += accepted;
          firstDeliveryTick ??= tick;
          lastDeliveryTick = tick;
        }
      });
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

  function schedule(pulse: DynamicPulse, phase: "input" | "drain") {
    const q = get(pulse.buffer);
    const amount = integer(pulse.amount, `${phase} amount`);
    const start = integer(pulse.atTick ?? 0, `${phase} atTick`, 0);
    const end = pulse.untilTick === undefined ? durationTicks : integer(pulse.untilTick, `${phase} untilTick`, start + 1);
    const step = pulse.everyTicks === undefined ? undefined : cadence(pulse.everyTicks);
    function run() {
      const due = step?.(tick);
      const n = integer(amount * (due?.count ?? 1), `${phase} batch`);
      if (phase === "input") {
        injected += n;
        q.put(n);
      } else {
        const removed = q.take(n);
        q.state.drained += removed;
        if (removed && !q.b.storage) cleared = tick;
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
  let buffered = 0, inFlight = 0, drained = 0, spilled = 0, despawned = 0, pending = 0;
  for (const { b, state } of queues.values()) {
    buffered += state.stock;
    if (!b.storage) pending += state.stock;
    drained += state.drained;
    spilled += state.spilled;
    despawned += state.despawned;
  }
  for (const state of links.values()) {
    inFlight += state.inFlight;
    despawned += state.despawned;
  }
  const total = integer(initial + injected, "Total items", 0);
  if (total !== buffered + inFlight + drained + spilled + despawned) throw new Error("Dynamic flow lost track of items.");
  return {
    basis: "estimate", item: model.item, durationTicks, eventTicks, buffers, links,
    delivered, deliveredPerHour: delivered * 72_000 / durationTicks, firstDeliveryTick, lastDeliveryTick,
    drainedAtTick: pending || inFlight ? undefined : cleared,
    balance: { initial, injected, buffered, inFlight, drained, spilled, despawned },
  };
}
