package redstack.mechanics;

import com.google.gson.stream.JsonWriter;
import java.io.IOException;
import java.io.InputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.Holder;
import net.minecraft.core.component.DataComponents;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.dedicated.DedicatedServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.tags.BlockTags;
import net.minecraft.tags.GameEventTags;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.EmptyBlockGetter;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.BasePressurePlateBlock;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.ButtonBlock;
import net.minecraft.world.level.block.ComparatorBlock;
import net.minecraft.world.level.block.ComposterBlock;
import net.minecraft.world.level.block.CrafterBlock;
import net.minecraft.world.level.block.DispenserBlock;
import net.minecraft.world.level.block.ObserverBlock;
import net.minecraft.world.level.block.RedstoneTorchBlock;
import net.minecraft.world.level.block.RepeaterBlock;
import net.minecraft.world.level.block.SculkSensorBlock;
import net.minecraft.world.level.block.entity.CalibratedSculkSensorBlockEntity;
import net.minecraft.world.level.block.entity.FurnaceBlockEntity;
import net.minecraft.world.level.block.entity.HopperBlockEntity;
import net.minecraft.world.level.block.entity.SculkSensorBlockEntity;
import net.minecraft.world.level.block.piston.PistonBaseBlock;
import net.minecraft.world.level.block.piston.PistonMovingBlockEntity;
import net.minecraft.world.level.block.piston.PistonStructureResolver;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.level.gameevent.GameEvent;
import net.minecraft.world.level.gameevent.vibrations.VibrationSystem;
import net.minecraft.world.level.material.Fluids;
import net.minecraft.world.level.material.PushReaction;
import net.minecraft.world.level.storage.loot.LootContext;
import net.minecraft.world.level.storage.loot.LootParams;
import net.minecraft.world.level.storage.loot.parameters.LootContextParamSets;
import net.minecraft.world.level.storage.loot.parameters.LootContextParams;
import net.minecraft.world.level.storage.loot.providers.number.ints.ConstantValue;
import net.minecraft.world.level.storage.loot.providers.number.ints.ContextIntProvider;
import net.minecraft.world.level.storage.loot.providers.number.ints.NumberDispatcher;
import net.minecraft.world.level.storage.loot.providers.number.ints.ResolvableInt;
import net.minecraft.world.level.storage.loot.providers.number.ints.WeightedListValue;
import net.minecraft.world.phys.Vec3;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.tree.AbstractInsnNode;
import org.objectweb.asm.tree.ClassNode;
import org.objectweb.asm.tree.IntInsnNode;
import org.objectweb.asm.tree.LdcInsnNode;
import org.objectweb.asm.tree.MethodInsnNode;
import org.objectweb.asm.tree.MethodNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Asks the running game for its mechanics and writes them as one JSON file
 * (path from the system property redstack.mechanics.out). Every value comes
 * from a game method, field or class file; nothing is typed in here.
 * scripts/mechanics-dump.mjs turns the file into packages/mechanics/src/data.
 */
public final class MechanicsDump {
	private static final Logger LOG = LoggerFactory.getLogger("redstack-mechanics-dump");
	/** Where the per-state questions that need a world are asked: inside the build height and the world border. */
	private static final BlockPos PROBE = new BlockPos(0, 64, 0);

	private MechanicsDump() {}

	public static void runAndHalt(DedicatedServer server) {
		String out = System.getProperty("redstack.mechanics.out");
		try {
			if (out == null) throw new IllegalStateException("Start the server with -Dredstack.mechanics.out=<file>.");
			Path path = Path.of(out);
			Path tmp = path.resolveSibling(path.getFileName() + ".tmp");
			try (JsonWriter w = new JsonWriter(Files.newBufferedWriter(tmp, StandardCharsets.UTF_8))) {
				write(server, w);
			}
			Files.move(tmp, path, StandardCopyOption.REPLACE_EXISTING);
			LOG.info("redstack: wrote mechanics to {}", path);
		} catch (Throwable t) {
			LOG.error("redstack: mechanics dump failed", t);
			if (out != null) {
				StringWriter trace = new StringWriter();
				t.printStackTrace(new PrintWriter(trace));
				try {
					Files.writeString(Path.of(out + ".error"), trace.toString(), StandardCharsets.UTF_8);
				} catch (IOException ignored) {
					// the log above has the trace
				}
			}
		} finally {
			server.halt(false);
		}
	}

	private static void write(DedicatedServer server, JsonWriter w) throws Exception {
		ServerLevel level = server.overworld();
		w.beginObject();
		w.name("version").value(SharedConstants.getCurrentVersion().name());
		w.name("dataVersion").value(SharedConstants.getCurrentVersion().dataVersion().version());
		w.name("blocks");
		blocks(w, level);
		w.name("gameEvents");
		gameEvents(w);
		items(w, level);
		w.name("timing");
		timing(w, server, level);
		w.endObject();
	}

	// Blocks ---------------------------------------------------------------

	private static void blocks(JsonWriter w, Level level) throws ReflectiveOperationException, IOException {
		Method sticky = PistonStructureResolver.class.getDeclaredMethod("isSticky", BlockState.class);
		sticky.setAccessible(true);
		Method stick = PistonStructureResolver.class.getDeclaredMethod("canStickToEachOther", BlockState.class, BlockState.class);
		stick.setAccessible(true);
		List<Block> all = sortedBlocks();
		w.beginArray();
		for (Block block : all) {
			BlockState def = block.defaultBlockState();
			w.beginObject();
			w.name("id").value(BuiltInRegistries.BLOCK.getKey(block).toString());
			boolean isSticky = (boolean) sticky.invoke(null, def);
			w.name("sticky").value(isSticky);
			// The blocks a sticky block does not hold although it is sticky (slime and honey hold everything else);
			// PistonStructureResolver#canStickToEachOther, asked both ways round, must agree
			w.name("notStickingTo").beginArray();
			for (Block other : all) {
				BlockState o = other.defaultBlockState();
				boolean ab = (boolean) stick.invoke(null, def, o);
				boolean ba = (boolean) stick.invoke(null, o, def);
				if (ab != ba) throw new IllegalStateException("canStickToEachOther is not symmetric for " + block + " and " + other + ".");
				boolean expected = isSticky || (boolean) sticky.invoke(null, o);
				if (ab && !expected) throw new IllegalStateException(block + " sticks to " + other + " though neither is sticky: extend the mechanics tables.");
				if (isSticky && !ab) w.value(BuiltInRegistries.BLOCK.getKey(other).toString());
			}
			w.endArray();
			w.name("explosionResistance").value((Number) block.getExplosionResistance());
			w.name("friction").value((Number) block.getFriction());
			w.name("speedFactor").value((Number) block.getSpeedFactor());
			w.name("jumpFactor").value((Number) block.getJumpFactor());
			w.name("occludesVibrations").value(def.is(BlockTags.OCCLUDES_VIBRATION_SIGNALS));
			w.name("dampensVibrations").value(def.is(BlockTags.DAMPENS_VIBRATIONS));
			List<Property<?>> props = new ArrayList<>(block.getStateDefinition().getProperties());
			w.name("properties").beginArray();
			for (Property<?> p : props) {
				w.beginObject().name("name").value(p.getName()).name("values").beginArray();
				for (String v : valueNames(p)) w.value(v);
				w.endArray().endObject();
			}
			w.endArray();
			List<BlockState> states = block.getStateDefinition().getPossibleStates();
			w.name("defaultState").value(states.indexOf(def));
			w.name("states").beginArray();
			for (BlockState s : states) {
				w.beginObject();
				w.name("values").beginArray();
				for (Property<?> p : props) w.value(valueName(s, p));
				w.endArray();
				stateFacts(w, s, level);
				w.endObject();
			}
			w.endArray();
			w.endObject();
		}
		w.endArray();
	}

	private static void stateFacts(JsonWriter w, BlockState s, Level level) throws IOException {
		w.name("pushReaction").value(pushReaction(s, level));
		w.name("conductor").value(s.isRedstoneConductor(EmptyBlockGetter.INSTANCE, BlockPos.ZERO));
		w.name("signalSource").value(s.isSignalSource());
		w.name("analogOutput").value(s.hasAnalogOutputSignal());
		w.name("replaceable").value(s.canBeReplaced());
		w.name("blockEntity").value(s.hasBlockEntity());
		w.name("fullCube").value(s.isCollisionShapeFullBlock(EmptyBlockGetter.INSTANCE, BlockPos.ZERO));
		w.name("randomTicks").value(s.isRandomlyTicking());
		w.name("destroyTime").value((Number) s.getDestroySpeed(EmptyBlockGetter.INSTANCE, BlockPos.ZERO));
	}

	/**
	 * What a piston does with the block when it pushes it: PistonBaseBlock#isPushable decides
	 * whether it can move at all (block entities, unbreakable blocks, extended pistons), the
	 * state's push reaction how. 26.3 renamed the enum (PUSH_PULL, PUSH, POPPED, IMMOVEABLE,
	 * IGNORE_ENTITY); the dump keeps the older, better known names.
	 */
	private static String pushReaction(BlockState s, Level level) {
		boolean movable = PistonBaseBlock.isPushable(s, level, PROBE, Direction.NORTH, true, Direction.NORTH);
		PushReaction r = s.getPistonPushReaction();
		String name = switch (r.name()) {
			case "PUSH_PULL" -> "normal";
			case "PUSH" -> "push_only";
			case "POPPED" -> "destroy";
			case "IMMOVEABLE" -> "block";
			case "IGNORE_ENTITY" -> "ignore";
			default -> throw new IllegalStateException("Unknown PushReaction." + r.name() + ": add it to MechanicsDump#pushReaction and to @redstack/mechanics.");
		};
		if (!movable) return "block";
		// A retracted piston is IMMOVEABLE by its properties, but isPushable lets it move
		return name.equals("block") ? "normal" : name;
	}

	private static <T extends Comparable<T>> List<String> valueNames(Property<T> p) {
		return p.getPossibleValues().stream().map(p::getName).toList();
	}

	private static <T extends Comparable<T>> String valueName(BlockState s, Property<T> p) {
		return p.getName(s.getValue(p));
	}

	// Game events ----------------------------------------------------------

	private static void gameEvents(JsonWriter w) throws IOException {
		List<Holder.Reference<GameEvent>> events = new ArrayList<>(BuiltInRegistries.GAME_EVENT.listElements().toList());
		events.sort(Comparator.comparing(h -> h.key().identifier().toString()));
		w.beginArray();
		for (Holder.Reference<GameEvent> h : events) {
			w.beginObject();
			w.name("id").value(h.key().identifier().toString());
			w.name("frequency").value(VibrationSystem.getGameEventFrequency(h));
			w.name("notificationRadius").value(h.value().notificationRadius());
			w.name("vibration").value(h.is(GameEventTags.VIBRATIONS));
			w.name("ignoredWhenSneaking").value(h.is(GameEventTags.IGNORE_VIBRATIONS_SNEAKING));
			w.endObject();
		}
		w.endArray();
	}

	// Items ----------------------------------------------------------------

	private static void items(JsonWriter w, ServerLevel level) throws IOException {
		List<Item> items = new ArrayList<>();
		BuiltInRegistries.ITEM.forEach(items::add);
		items.sort(Comparator.comparing(i -> BuiltInRegistries.ITEM.getKey(i).toString()));
		w.name("items").beginArray();
		for (Item item : items) {
			w.beginObject();
			w.name("id").value(BuiltInRegistries.ITEM.getKey(item).toString());
			w.name("maxStackSize").value(item.getDefaultMaxStackSize());
			w.name("maxDamage").value(item.getDefaultInstance().getMaxDamage());
			w.endObject();
		}
		w.endArray();

		FurnaceProbe furnace = new FurnaceProbe();
		w.name("fuels").beginArray();
		for (Item item : items) {
			ItemStack stack = item.getDefaultInstance();
			if (!stack.has(DataComponents.COOKING_FUEL)) continue;
			w.beginObject().name("item").value(BuiltInRegistries.ITEM.getKey(item).toString());
			w.name("smelts").value(furnace.smelts(level, stack));
			// AbstractFurnaceBlockEntity#consumeFuel uses the item's crafting remainder.
			var remainder = item.getCraftingRemainder();
			if (remainder != null) {
				if (remainder.count() != 1) throw new IllegalStateException(item + " leaves " + remainder + ": extend the fuel table to store counts.");
				w.name("remainder").value(BuiltInRegistries.ITEM.getKey(remainder.item().value()).toString());
			}
			w.endObject();
		}
		w.endArray();

		List<LootContext> contexts = new ArrayList<>();
		for (int i = 0; i < ComposterBlock.MAX_LEVEL; i++) {
			// ComposterBlock#addLayer with no interacting entity (hopper insertion).
			var params = new LootParams.Builder(level)
					.withParameter(LootContextParams.BLOCK_STATE, Blocks.COMPOSTER.defaultBlockState().setValue(ComposterBlock.LEVEL, i))
					.withParameter(LootContextParams.ORIGIN, Vec3.atCenterOf(PROBE))
					.create(LootContextParamSets.BLOCK_INTERACT);
			contexts.add(new LootContext.Builder(params).create(Optional.empty()));
		}
		w.name("compostChances").beginObject();
		for (Item item : items) {
			var compostable = item.getDefaultInstance().get(DataComponents.COMPOSTABLE);
			if (compostable == null) continue;
			ResolvableInt layers = compostable.layers();
			ContextIntProvider provider = switch (layers) {
				case ResolvableInt.Reference ref -> contexts.getFirst().getResolver().getOrThrow(ref.key()).value();
				case ResolvableInt.Constant c -> new ConstantValue(c.value());
				default -> throw new IllegalStateException(item + ": unknown compost layers " + layers);
			};
			double chance = layerChance(provider, contexts.get(1));
			for (int i = 0; i < contexts.size(); i++) {
				if (layerChance(provider, contexts.get(i)) != (i == 0 ? 1 : chance)) {
					throw new IllegalStateException(item + ": unexpected chance at level " + i + ". Extend the compost table to store per-level chances.");
				}
			}
			w.name(BuiltInRegistries.ITEM.getKey(item).toString()).value(chance);
		}
		w.endObject();
	}

	/** Ask a regular furnace so the game resolves the fuel's block-dependent burn time. */
	private static final class FurnaceProbe extends FurnaceBlockEntity {
		FurnaceProbe() {
			super(PROBE, Blocks.FURNACE.defaultBlockState());
		}

		double smelts(ServerLevel level, ItemStack stack) {
			int ticks = getBurnDuration(level, stack);
			if (ticks <= 0 || getSpeedMultiplier(level, stack) != 1) {
				throw new IllegalStateException(stack + ": check the furnace burn time and speed before computing standard smelts.");
			}
			return (double) ticks / BURN_TIME_STANDARD;
		}
	}

	/** Read exact weights instead of sampling the random layer count. */
	private static double layerChance(ContextIntProvider provider, LootContext context) {
		if (provider instanceof NumberDispatcher d) provider = d.selectValue(context).value();
		if (provider instanceof ConstantValue c && c.value() == 1) return 1;
		if (provider instanceof WeightedListValue list) {
			int total = 0;
			int successes = 0;
			for (var entry : list.distribution().unwrap()) {
				if (!(entry.value().value() instanceof ConstantValue c) || (c.value() != 0 && c.value() != 1)) {
					throw new IllegalStateException("Expected zero or one compost layer per item. Check " + entry);
				}
				total += entry.weight();
				if (c.value() == 1) successes += entry.weight();
			}
			if (successes > 0) return (double) successes / total;
		}
		throw new IllegalStateException("Extend layerChance for compost provider " + provider);
	}

	// Timing ---------------------------------------------------------------

	private static void timing(JsonWriter w, DedicatedServer server, ServerLevel level) throws Exception {
		w.beginArray();
		SculkSensorBlock sensor = (SculkSensorBlock) Blocks.SCULK_SENSOR;
		SculkSensorBlock calibrated = (SculkSensorBlock) Blocks.CALIBRATED_SCULK_SENSOR;
		int cooldown = agreeing(
				literal(SculkSensorBlock.class, "deactivate", "scheduleTick"), "SculkSensorBlock#deactivate",
				SculkSensorBlock.COOLDOWN_TICKS, "SculkSensorBlock.COOLDOWN_TICKS");
		entry(w, "sculkSensor.activeTicks", sensor.getActiveTicks(), "SculkSensorBlock#getActiveTicks");
		entry(w, "sculkSensor.cooldownTicks", cooldown, "SculkSensorBlock#deactivate: scheduleTick delay (= COOLDOWN_TICKS)");
		entry(w, "sculkSensor.listenerRadius",
				new SculkSensorBlockEntity(PROBE, sensor.defaultBlockState()).getVibrationUser().getListenerRadius(),
				"SculkSensorBlockEntity.VibrationUser#getListenerRadius");
		entry(w, "calibratedSculkSensor.activeTicks", calibrated.getActiveTicks(), "CalibratedSculkSensorBlock#getActiveTicks");
		entry(w, "calibratedSculkSensor.cooldownTicks", cooldown, "SculkSensorBlock#deactivate (not overridden by CalibratedSculkSensorBlock)");
		entry(w, "calibratedSculkSensor.listenerRadius",
				new CalibratedSculkSensorBlockEntity(PROBE, calibrated.defaultBlockState()).getVibrationUser().getListenerRadius(),
				"CalibratedSculkSensorBlockEntity.VibrationUser#getListenerRadius");

		entry(w, "hopper.moveCooldownTicks", HopperBlockEntity.MOVE_ITEM_SPEED, "HopperBlockEntity.MOVE_ITEM_SPEED: cooldown after each item moved");
		entry(w, "hopper.slots", HopperBlockEntity.HOPPER_CONTAINER_SIZE, "HopperBlockEntity.HOPPER_CONTAINER_SIZE");

		entry(w, "dispenser.triggerDelayTicks", agreeing(
				literal(DispenserBlock.class, "neighborChanged", "scheduleTick"), "DispenserBlock#neighborChanged",
				staticInt(DispenserBlock.class, "TRIGGER_DURATION"), "DispenserBlock.TRIGGER_DURATION"),
				"DispenserBlock#neighborChanged: scheduleTick delay from power to firing (= TRIGGER_DURATION); droppers inherit it");

		entry(w, "observer.delayTicks", literal(ObserverBlock.class, "startSignal", "scheduleTick"),
				"ObserverBlock#startSignal: scheduleTick delay from the change to the pulse");
		entry(w, "observer.pulseTicks", literal(ObserverBlock.class, "tick", "scheduleTick"),
				"ObserverBlock#tick: scheduleTick delay from powered on to off");

		entry(w, "piston.pushLimit", PistonStructureResolver.MAX_PUSH_DEPTH, "PistonStructureResolver.MAX_PUSH_DEPTH: blocks a piston moves at most (a count, not ticks)");
		float step = floatAdded(PistonMovingBlockEntity.class, "tick");
		entry(w, "piston.extendTicks", agreeing(
				Math.round(1 / step), "PistonMovingBlockEntity#tick (progress += " + step + ")",
				staticInt(PistonMovingBlockEntity.class, "TICKS_TO_EXTEND"), "PistonMovingBlockEntity.TICKS_TO_EXTEND"),
				"PistonMovingBlockEntity#tick: progress grows by " + step + " per game tick (= TICKS_TO_EXTEND)");

		Method diodeDelay = ComparatorBlock.class.getDeclaredMethod("getDelay", BlockState.class);
		diodeDelay.setAccessible(true);
		entry(w, "comparator.delayTicks", (int) diodeDelay.invoke(Blocks.COMPARATOR, Blocks.COMPARATOR.defaultBlockState()), "ComparatorBlock#getDelay");
		Method repeaterDelay = RepeaterBlock.class.getDeclaredMethod("getDelay", BlockState.class);
		repeaterDelay.setAccessible(true);
		w.beginObject().name("path").value("repeater.delayTicksBySetting").name("value").beginArray();
		for (int d : RepeaterBlock.DELAY.getPossibleValues()) {
			w.value((int) repeaterDelay.invoke(Blocks.REPEATER, Blocks.REPEATER.defaultBlockState().setValue(RepeaterBlock.DELAY, d)));
		}
		w.endArray().name("source").value("RepeaterBlock#getDelay for delay = 1..4").endObject();

		entry(w, "redstoneTorch.toggleDelayTicks", staticInt(RedstoneTorchBlock.class, "TOGGLE_DELAY"), "RedstoneTorchBlock.TOGGLE_DELAY");
		entry(w, "redstoneTorch.burnoutToggles", RedstoneTorchBlock.MAX_RECENT_TOGGLES, "RedstoneTorchBlock.MAX_RECENT_TOGGLES: toggles within the window that burn the torch out");
		entry(w, "redstoneTorch.burnoutWindowTicks", RedstoneTorchBlock.RECENT_TOGGLE_TIMER, "RedstoneTorchBlock.RECENT_TOGGLE_TIMER");
		entry(w, "redstoneTorch.burnoutRestartTicks", RedstoneTorchBlock.RESTART_DELAY, "RedstoneTorchBlock.RESTART_DELAY");

		entry(w, "crafter.triggerDelayTicks", agreeing(
				literal(CrafterBlock.class, "neighborChanged", "scheduleTick"), "CrafterBlock#neighborChanged",
				staticInt(CrafterBlock.class, "CRAFTING_TICK_DELAY"), "CrafterBlock.CRAFTING_TICK_DELAY"),
				"CrafterBlock#neighborChanged: scheduleTick delay from power to crafting (= CRAFTING_TICK_DELAY)");
		entry(w, "crafter.craftingTicks", staticInt(CrafterBlock.class, "MAX_CRAFTING_TICKS"), "CrafterBlock.MAX_CRAFTING_TICKS");

		entry(w, "water.flowTicks", Fluids.WATER.getTickDelay(level), "WaterFluid#getTickDelay (overworld)");
		entry(w, "lava.flowTicks", Fluids.LAVA.getTickDelay(level), "LavaFluid#getTickDelay (overworld)");
		ServerLevel nether = server.getLevel(Level.NETHER);
		if (nether == null) throw new IllegalStateException("The dump needs the nether loaded (allow-nether=true) for lava's nether flow delay.");
		entry(w, "lava.flowTicksNether", Fluids.LAVA.getTickDelay(nether), "LavaFluid#getTickDelay (nether)");

		Field pressed = ButtonBlock.class.getDeclaredField("ticksToStayPressed");
		pressed.setAccessible(true);
		w.beginObject().name("path").value("buttons.pressedTicks").name("value").beginObject();
		for (Block b : sortedBlocks()) if (b instanceof ButtonBlock) w.name(BuiltInRegistries.BLOCK.getKey(b).toString()).value(pressed.getInt(b));
		w.endObject().name("source").value("ButtonBlock.ticksToStayPressed").endObject();

		Method pressedTime = BasePressurePlateBlock.class.getDeclaredMethod("getPressedTime");
		pressedTime.setAccessible(true);
		w.beginObject().name("path").value("pressurePlates.pressedTicks").name("value").beginObject();
		for (Block b : sortedBlocks()) if (b instanceof BasePressurePlateBlock) w.name(BuiltInRegistries.BLOCK.getKey(b).toString()).value((int) pressedTime.invoke(b));
		w.endObject().name("source").value("BasePressurePlateBlock#getPressedTime: ticks between checks whether something still stands on it").endObject();
		w.endArray();
	}

	private static List<Block> sortedBlocks() {
		List<Block> blocks = new ArrayList<>();
		BuiltInRegistries.BLOCK.forEach(blocks::add);
		blocks.sort(Comparator.comparing(b -> BuiltInRegistries.BLOCK.getKey(b).toString()));
		return blocks;
	}

	private static void entry(JsonWriter w, String path, Number value, String source) throws IOException {
		w.beginObject().name("path").value(path).name("value").value(value).name("source").value(source).endObject();
	}

	private static int agreeing(int a, String aSource, int b, String bSource) {
		if (a != b) throw new IllegalStateException(aSource + " uses " + a + " but " + bSource + " is " + b + ": check which one the game runs.");
		return a;
	}

	private static int staticInt(Class<?> owner, String field) throws ReflectiveOperationException {
		Field f = owner.getDeclaredField(field);
		f.setAccessible(true);
		return f.getInt(null);
	}

	/**
	 * The int literal passed as the last argument to every call of {@code called} inside
	 * {@code owner#method}, read from the class file the game runs. All calls must use the
	 * same literal.
	 */
	private static int literal(Class<?> owner, String method, String called) throws IOException {
		List<Integer> found = new ArrayList<>();
		for (AbstractInsnNode insn : methodInstructions(owner, method)) {
			if (!(insn instanceof MethodInsnNode call) || !call.name.equals(called)) continue;
			AbstractInsnNode prev = call.getPrevious();
			while (prev != null && prev.getOpcode() < 0) prev = prev.getPrevious();
			Integer v = intConstant(prev);
			if (v == null) throw new IllegalStateException(owner.getSimpleName() + "#" + method + " calls " + called + " with a computed value, not a literal.");
			found.add(v);
		}
		if (found.isEmpty()) throw new IllegalStateException(owner.getSimpleName() + "#" + method + " never calls " + called + ".");
		if (found.stream().distinct().count() != 1) throw new IllegalStateException(owner.getSimpleName() + "#" + method + " calls " + called + " with different literals " + found + ".");
		return found.get(0);
	}

	/** The float literal that {@code owner#method} adds with FADD (exactly one distinct value). */
	private static float floatAdded(Class<?> owner, String method) throws IOException {
		List<Float> found = new ArrayList<>();
		for (AbstractInsnNode insn : methodInstructions(owner, method)) {
			if (insn.getOpcode() != Opcodes.LDC || !(((LdcInsnNode) insn).cst instanceof Float v)) continue;
			AbstractInsnNode next = insn.getNext();
			while (next != null && next.getOpcode() < 0) next = next.getNext();
			if (next != null && next.getOpcode() == Opcodes.FADD) found.add(v);
		}
		if (found.stream().distinct().count() != 1) throw new IllegalStateException(owner.getSimpleName() + "#" + method + " adds float literals " + found + ", expected exactly one.");
		return found.get(0);
	}

	private static List<AbstractInsnNode> methodInstructions(Class<?> owner, String method) throws IOException {
		String resource = owner.getName().replace('.', '/') + ".class";
		byte[] bytes;
		try (InputStream in = owner.getClassLoader().getResourceAsStream(resource)) {
			if (in == null) throw new IllegalStateException("Class file " + resource + " not found.");
			bytes = in.readAllBytes();
		}
		ClassNode node = new ClassNode();
		new ClassReader(bytes).accept(node, 0);
		List<AbstractInsnNode> out = new ArrayList<>();
		boolean seen = false;
		for (MethodNode m : node.methods) {
			if (!m.name.equals(method)) continue;
			seen = true;
			for (AbstractInsnNode insn : m.instructions) out.add(insn);
		}
		if (!seen) throw new IllegalStateException(owner.getSimpleName() + " has no method " + method + ".");
		return out;
	}

	private static Integer intConstant(AbstractInsnNode insn) {
		if (insn == null) return null;
		int op = insn.getOpcode();
		if (op >= Opcodes.ICONST_M1 && op <= Opcodes.ICONST_5) return op - Opcodes.ICONST_0;
		if ((op == Opcodes.BIPUSH || op == Opcodes.SIPUSH) && insn instanceof IntInsnNode i) return i.operand;
		if (op == Opcodes.LDC && insn instanceof LdcInsnNode l && l.cst instanceof Integer v) return v;
		return null;
	}
}
