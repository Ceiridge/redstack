package redstack.mechanics.mixin;

import net.minecraft.server.dedicated.DedicatedServer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;
import redstack.mechanics.MechanicsDump;

/** Runs the dump once the server has loaded its worlds and data packs (tags are bound), then stops the server. */
@Mixin(DedicatedServer.class)
public abstract class DedicatedServerMixin {
	@Inject(method = "initServer", at = @At("RETURN"))
	private void redstack$dumpMechanics(CallbackInfoReturnable<Boolean> cir) {
		if (cir.getReturnValueZ()) MechanicsDump.runAndHalt((DedicatedServer) (Object) this);
	}
}
