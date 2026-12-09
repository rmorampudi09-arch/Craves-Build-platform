package in.craves.advanced.platform.module;

import in.craves.advanced.platform.security.CurrentUser;
import in.craves.advanced.platform.security.Roles;
import java.util.List;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.info.BuildProperties;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/advanced")
public class FeatureStatusController {
    public record FeatureFlag(String id, boolean enabled, boolean available) { }

    private final ModuleRuntime runtime;
    private final String buildTime;

    public FeatureStatusController(ModuleRuntime runtime, ObjectProvider<BuildProperties> build) {
        this.runtime = runtime;
        BuildProperties info = build.getIfAvailable();
        this.buildTime = info == null || info.getTime() == null ? null : info.getTime().toString();
    }

    /** Public: lets the apps show or hide each feature. No internals. X-Craves-Build-Time lets the live smoke wait for a new release. */
    @GetMapping("/features")
    public ResponseEntity<List<FeatureFlag>> features() {
        List<FeatureFlag> flags = runtime.statuses().values().stream().filter(status -> !status.id().equals("platform"))
                .map(status -> new FeatureFlag(status.id(), status.enabled(), status.state() != ModuleRuntime.State.FAILED
                        && status.state() != ModuleRuntime.State.DISABLED))
                .toList();
        var response = ResponseEntity.ok().cacheControl(CacheControl.noStore());
        if (buildTime != null) response.header("X-Craves-Build-Time", buildTime);
        return response.body(flags);
    }

    /** Staff: per-module schema, state and last migration error. */
    @GetMapping("/modules")
    public List<ModuleRuntime.Status> modules() {
        CurrentUser.requireAnyRole(Roles.PLATFORM_ADMIN, Roles.OPERATIONS_ADMIN, Roles.AUDIT_ADMIN);
        return List.copyOf(runtime.statuses().values());
    }
}
