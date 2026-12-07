package redstack.capture;

import java.io.IOException;
import java.io.Reader;
import java.io.Writer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Properties;
import net.fabricmc.loader.api.FabricLoader;

/** On/off switch, kept in config/redstack-market-capture.properties. Off by default: capture only on demand. */
public final class CaptureConfig {
	private static final Path FILE = FabricLoader.getInstance().getConfigDir().resolve("redstack-market-capture.properties");
	private static boolean enabled;

	private CaptureConfig() {}

	public static boolean enabled() {
		return enabled;
	}

	public static void setEnabled(boolean on) {
		enabled = on;
		Properties p = new Properties();
		p.setProperty("enabled", Boolean.toString(on));
		try (Writer w = Files.newBufferedWriter(FILE)) {
			p.store(w, "redstack market capture: write container pages to .minecraft/redstack/captures");
		} catch (IOException e) {
			// The switch still works for this session
		}
	}

	static void load() {
		if (!Files.exists(FILE)) return;
		Properties p = new Properties();
		try (Reader r = Files.newBufferedReader(FILE)) {
			p.load(r);
			enabled = Boolean.parseBoolean(p.getProperty("enabled", "false"));
		} catch (IOException e) {
			enabled = false;
		}
	}
}
