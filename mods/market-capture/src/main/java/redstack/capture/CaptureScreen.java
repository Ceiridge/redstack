package redstack.capture;

import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.StringWidget;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

/** Mod Menu → redstack market capture → Configure: one switch. */
public final class CaptureScreen extends Screen {
	private final Screen parent;

	public CaptureScreen(Screen parent) {
		super(Component.literal("redstack market capture"));
		this.parent = parent;
	}

	private static Component label() {
		return Component.literal("Capture: " + (CaptureConfig.enabled() ? "ON" : "OFF"));
	}

	@Override
	protected void init() {
		int x = width / 2 - 100;
		int y = height / 2 - 40;
		addRenderableWidget(new StringWidget(x, y, 200, 12, Component.literal("Writes opened container pages to .minecraft/redstack/captures"), font));
		addRenderableWidget(Button.builder(label(), b -> {
			CaptureConfig.setEnabled(!CaptureConfig.enabled());
			b.setMessage(label());
		}).bounds(x, y + 24, 200, 20).build());
		addRenderableWidget(Button.builder(Component.literal("Done"), b -> onClose()).bounds(x, y + 56, 200, 20).build());
	}

	@Override
	public void onClose() {
		minecraft.setScreen(parent);
	}
}
