package redstack.video.mixin;

import com.mojang.blaze3d.platform.InputConstants;
import com.mojang.blaze3d.platform.Window;
import org.lwjgl.sdl.SDLVideo;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.ModifyArg;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

// Hiding a window after creation is too late: SDL can already have taken focus.
@Mixin(Window.class)
abstract class Offscreen {
    @ModifyArg(method = "createWindow", index = 3, at = @At(value = "INVOKE",
        target = "Lcom/mojang/renderpearl/api/device/GpuBackend;createWindow(Ljava/lang/String;IIJ)J"))
    private long redstack$windowFlags(long flags) {
        if (System.getProperty("redstack.take") == null) return flags;
        return flags | SDLVideo.SDL_WINDOW_HIDDEN | SDLVideo.SDL_WINDOW_NOT_FOCUSABLE;
    }

    @Inject(method = {"updateWindowMouseGrab", "selectCursor"}, at = @At("HEAD"), cancellable = true, require = 2)
    private void redstack$noCursor(CallbackInfo ci) {
        if (System.getProperty("redstack.take") != null) ci.cancel();
    }
}

@Mixin(InputConstants.class)
abstract class GameMouse {
    // Both operations warp the desktop pointer, including release on disconnect.
    @Inject(method = {"grabMouse", "releaseMouse"}, at = @At("HEAD"), cancellable = true, require = 2)
    private static void redstack$noWarp(CallbackInfo ci) {
        if (System.getProperty("redstack.take") != null) ci.cancel();
    }
}

@Mixin(targets = "com.moulberry.flashback.editor.ui.CustomImGuiWindowerSdl", remap = false)
abstract class EditorMouse {
    // Flashback also calls SDL directly, independently of Minecraft's mouse handler.
    @Inject(method = {"updateMouseData", "updateMouseCursor", "setReleaseAllKeys", "setGrabbed", "ungrab"},
        at = @At("HEAD"), cancellable = true, require = 5)
    private void redstack$noCapture(CallbackInfo ci) {
        if (System.getProperty("redstack.take") != null) ci.cancel();
    }
}
