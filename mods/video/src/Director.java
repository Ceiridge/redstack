package redstack.video;

import com.google.gson.Gson;
import com.moulberry.flashback.Flashback;
import com.moulberry.flashback.combo_options.ExportProjection;
import com.moulberry.flashback.combo_options.VideoCodec;
import com.moulberry.flashback.combo_options.VideoContainer;
import com.moulberry.flashback.exporting.ExportJob;
import com.moulberry.flashback.exporting.ExportSettings;
import com.moulberry.flashback.keyframe.impl.CameraKeyframe;
import com.moulberry.flashback.keyframe.interpolation.InterpolationType;
import com.moulberry.flashback.state.EditorStateManager;
import com.moulberry.flashback.state.KeyframeTrack;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.minecraft.client.Minecraft;
import net.minecraft.world.entity.raid.Raider;
import net.minecraft.world.phys.Vec3;
import org.joml.Vector3d;
import org.lwjgl.sdl.SDLMouse;
import org.lwjgl.sdl.SDLVideo;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

/** A single local job. Flashback owns replay playback, interpolation and encoding. */
public final class Director implements ClientModInitializer {
    private record Frame(int tick, double x, double y, double z, float yaw, float pitch, boolean cut) {}
    private record Cues(int[] waves) {}
    private record Timeline(int width, int height, int fps, int start, int end, Frame[] frames, Cues cues) {}
    private enum Phase { LAUNCH, LOAD, EXPORT, DONE }
    private Phase phase = Phase.LAUNCH;
    private int warmup;
    private int windowChecks;
    private int[] waves;
    private int seen;

    @Override public void onInitializeClient() {
        String path = System.getProperty("redstack.take");
        if (path == null) return;
        Path dir = Path.of(path);
        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            try {
                tick(client, dir);
            } catch (Exception e) {
                phase = Phase.DONE;
                Flashback.LOGGER.error("Redstack export failed", e);
                client.stop();
            }
        });
    }

    private void checkWindow(long handle) throws IOException {
        long flags = SDLVideo.SDL_GetWindowFlags(handle);
        long required = SDLVideo.SDL_WINDOW_HIDDEN | SDLVideo.SDL_WINDOW_NOT_FOCUSABLE;
        long forbidden = SDLVideo.SDL_WINDOW_INPUT_FOCUS | SDLVideo.SDL_WINDOW_MOUSE_FOCUS
            | SDLVideo.SDL_WINDOW_MOUSE_CAPTURE | SDLVideo.SDL_WINDOW_MOUSE_GRABBED;
        if ((flags & required) != required || (flags & forbidden) != 0
                || SDLMouse.SDL_GetWindowRelativeMouseMode(handle) || SDLVideo.SDL_GetWindowMouseGrab(handle)) {
            throw new IOException("Expected a hidden window without focus or mouse capture. SDL flags: " + flags);
        }
        windowChecks++;
    }

    // Server measurements alone cannot tell whether the replay client received the mobs.
    private void checkWave(Minecraft client) {
        if (waves == null || seen >= waves.length) return;
        int tick = Flashback.getReplayServer().getReplayTick();
        if (tick < waves[seen] || tick >= waves[seen] + 60) return;
        for (var entity : client.level.entitiesForRendering()) {
            if (entity instanceof Raider) {
                seen++;
                Flashback.LOGGER.info("Redstack: wave {} in playback at tick {}", seen, tick);
                return;
            }
        }
    }

    private void tick(Minecraft client, Path dir) throws IOException {
        if (phase == Phase.DONE) return;
        checkWindow(client.getWindow().handle());
        switch (phase) {
            case LAUNCH -> {
                if (!client.isGameLoadFinished() || client.gui.overlay() != null) return;
                phase = Phase.LOAD;
                Flashback.openReplayWorld(Path.of(System.getProperty("redstack.replay")));
            }
            case LOAD -> {
                var server = Flashback.getReplayServer();
                if (server == null || client.level == null || client.player == null || client.gui.overlay() != null) return;
                server.replayPaused = true;
                if (++warmup < 35) return;
                var timeline = new Gson().fromJson(Files.readString(dir.resolve("timeline.json")), Timeline.class);
                if (timeline.cues != null) waves = timeline.cues.waves;
                int length = server.getTotalReplayTicks();
                Flashback.LOGGER.info("Redstack: {} replay ticks, {} players", length, client.level.players().size());
                if (timeline.end > length) throw new IOException("Replay ends before the last shot.");
                if (client.level.players().stream().noneMatch(p -> p.getPlainTextName().equals("redstack"))) {
                    throw new IOException("The recording does not include the Carpet player.");
                }
                var state = EditorStateManager.getCurrent();
                var stamp = state.acquireWrite();
                try {
                    var scene = state.getCurrentScene(stamp);
                    scene.keyframeTracks.clear();
                    KeyframeTrack track = null;
                    for (Frame f : timeline.frames) {
                        // Flashback stores the feet of the camera player. The shot list uses eye positions.
                        var camera = new CameraKeyframe(new Vector3d(f.x, f.y - 1.62, f.z), f.yaw, f.pitch, 0,
                            f.cut ? InterpolationType.HOLD : InterpolationType.LINEAR);
                        if (track == null) {
                            track = new KeyframeTrack(camera.keyframeType());
                            scene.keyframeTracks.add(track);
                        }
                        track.keyframesByTick.put(f.tick, camera);
                    }
                    state.replayVisuals.renderNametags = false;
                    state.replayVisuals.setFov(64);
                    scene.setExportTicks(timeline.start, timeline.end, length);
                } finally {
                    state.release(stamp);
                }
                state.save(dir.resolve("camera.json"));
                Frame first = timeline.frames[0];
                // Encode only once, after captions. PNG also works without a hardware video encoder.
                var settings = new ExportSettings("Redstack", state.copy(),
                    new Vec3(first.x, first.y - 1.62, first.z), first.yaw, first.pitch,
                    timeline.width, timeline.height, timeline.start, timeline.end, ExportProjection.PERSPECTIVE,
                    1, timeline.fps, true, false, VideoContainer.PNG_SEQUENCE, VideoCodec.PNG, "png",
                    0, false, false, true, false, null, Path.of("frames").toAbsolutePath(), "%06d.png");
                phase = Phase.EXPORT;
                Flashback.EXPORT_JOB = new ExportJob(settings);
            }
            case EXPORT -> {
                if (Flashback.EXPORT_JOB != null) {
                    checkWave(client);
                    return;
                }
                if (waves != null && seen != waves.length) {
                    throw new IOException("Missing raiders in playback for wave " + (seen + 1));
                }
                phase = Phase.DONE;
                Flashback.LOGGER.info("Redstack: {} hidden window and mouse checks passed", windowChecks);
                Files.writeString(Path.of("export.done"), "OK");
                client.stop();
            }
            case DONE -> { }
        }
    }
}
