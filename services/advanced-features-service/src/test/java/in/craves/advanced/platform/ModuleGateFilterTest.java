package in.craves.advanced.platform;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import in.craves.advanced.platform.module.ModuleGateFilter;
import in.craves.advanced.platform.module.ModuleRuntime;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class ModuleGateFilterTest {
    @Test
    void moduleIsLookedUpByTheDecodedPath() throws Exception {
        ModuleRuntime runtime = mock(ModuleRuntime.class);
        new ModuleGateFilter(runtime).doFilter(new MockHttpServletRequest("GET", "/api/v1/%61dvanced/promotions/x"),
            new MockHttpServletResponse(), (req, res) -> { });
        verify(runtime).moduleFor("/api/v1/advanced/promotions/x");
    }
}
