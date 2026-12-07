package redstack.capture;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.screen.v1.ScreenEvents;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.inventory.AbstractContainerScreen;
import net.minecraft.client.gui.screens.inventory.CreativeModeInventoryScreen;
import net.minecraft.client.gui.screens.inventory.InventoryScreen;
import net.minecraft.core.component.DataComponents;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.Component;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.inventory.Slot;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.TooltipFlag;
import net.minecraft.world.item.alchemy.PotionContents;
import net.minecraft.world.item.component.ItemContainerContents;

/**
 * Writes the items of every container screen the player opens to
 * .minecraft/redstack/captures/<date>.jsonl: one line per page, with each
 * item's id, count and tooltip as the player sees it.
 *
 * Off by default: switch it on in Mod Menu (Configure) when you want pages
 * written; the setting is kept in config/redstack-market-capture.properties.
 *
 * Reads only. It clicks nothing and sends nothing to the server: the player
 * turns the pages, and each new page is written once its contents have been
 * the same for two ticks, and at the latest when it closes or the next page
 * replaces it, so fast paging loses nothing (0.1.0 waited five ticks and
 * missed pages turned faster than that).
 */
public final class CaptureClient implements ClientModInitializer {
	private static final Gson GSON = new GsonBuilder().disableHtmlEscaping().create();
	/** Ticks a page must stay unchanged before it is written */
	private static final int STABLE_TICKS = 2;

	/** What one open screen showed last */
	private static final class Page {
		JsonArray items = new JsonArray();
		int hash;
		int stableFor;
		int writtenHash;
	}

	@Override
	public void onInitializeClient() {
		CaptureConfig.load();
		ScreenEvents.AFTER_INIT.register((client, screen, width, height) -> {
			// Off (the default): nothing is read or written. Switch it on in Mod Menu when needed.
			if (!CaptureConfig.enabled()) return;
			if (!(screen instanceof AbstractContainerScreen<?> container)) return;
			if (screen instanceof InventoryScreen || screen instanceof CreativeModeInventoryScreen) return;
			Page page = new Page();
			ScreenEvents.afterTick(screen).register(s -> tick(client, container, page));
			// The next page replaces this screen: write what it showed if that was not written yet
			ScreenEvents.remove(screen).register(s -> {
				if (page.hash != page.writtenHash && !page.items.isEmpty()) write(client, container, page);
			});
		});
	}

	private void tick(Minecraft mc, AbstractContainerScreen<?> screen, Page page) {
		if (mc.player == null || mc.level == null) return;
		JsonArray items = new JsonArray();
		Item.TooltipContext context = Item.TooltipContext.of(mc.level);
		List<Slot> slots = screen.getMenu().slots;
		for (int i = 0; i < slots.size(); i++) {
			Slot slot = slots.get(i);
			if (slot.container instanceof Inventory) continue;
			ItemStack stack = slot.getItem();
			if (stack.isEmpty()) continue;
			JsonObject o = new JsonObject();
			o.addProperty("slot", i);
			o.addProperty("id", BuiltInRegistries.ITEM.getKey(stack.getItem()).toString());
			o.addProperty("count", stack.getCount());
			JsonArray tooltip = new JsonArray();
			for (Component line : stack.getTooltipLines(context, mc.player, TooltipFlag.NORMAL)) tooltip.add(line.getString());
			o.add("tooltip", tooltip);
			PotionContents potion = stack.get(DataComponents.POTION_CONTENTS);
			if (potion != null) potion.potion().ifPresent(h -> o.addProperty("potion", h.getRegisteredName()));
			if (stack.isEnchanted() || stack.has(DataComponents.STORED_ENCHANTMENTS)) o.addProperty("enchanted", true);
			ItemContainerContents contents = stack.get(DataComponents.CONTAINER);
			if (contents != null) {
				JsonArray inside = new JsonArray();
				for (ItemStack in : contents.nonEmptyItemCopyStream().toList()) {
					JsonObject c = new JsonObject();
					c.addProperty("id", BuiltInRegistries.ITEM.getKey(in.getItem()).toString());
					c.addProperty("count", in.getCount());
					inside.add(c);
				}
				o.add("contents", inside);
			}
			items.add(o);
		}
		int hash = items.toString().hashCode();
		if (hash != page.hash) {
			page.hash = hash;
			page.items = items;
			page.stableFor = 0;
			return;
		}
		if (++page.stableFor < STABLE_TICKS || hash == page.writtenHash || items.isEmpty()) return;
		write(mc, screen, page);
	}

	private void write(Minecraft mc, AbstractContainerScreen<?> screen, Page page) {
		if (mc.player == null) return;
		page.writtenHash = page.hash;
		JsonObject out = new JsonObject();
		out.addProperty("time", Instant.now().toString());
		out.addProperty("title", screen.getTitle().getString());
		out.addProperty("slots", screen.getMenu().slots.stream().filter(s -> !(s.container instanceof Inventory)).count());
		if (mc.getCurrentServer() != null) out.addProperty("server", mc.getCurrentServer().ip);
		out.add("items", page.items);
		JsonArray items = page.items;
		Path file = mc.gameDirectory.toPath().resolve("redstack").resolve("captures").resolve(LocalDate.now() + ".jsonl");
		try {
			Files.createDirectories(file.getParent());
			Files.writeString(file, GSON.toJson(out) + "\n", StandardCharsets.UTF_8, StandardOpenOption.CREATE, StandardOpenOption.APPEND);
			mc.player.sendOverlayMessage(Component.literal("redstack: page saved (" + items.size() + " items)"));
		} catch (IOException e) {
			// Shown in the local chat only; nothing goes to the server
			mc.player.sendSystemMessage(Component.literal("redstack: could not write " + file + ": " + e.getMessage()));
		}
	}
}
