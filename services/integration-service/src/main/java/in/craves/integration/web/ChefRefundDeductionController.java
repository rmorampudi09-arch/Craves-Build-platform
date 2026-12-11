package in.craves.integration.web;

import in.craves.integration.payout.ChefRefundResponsibilityService;
import in.craves.integration.security.CravesPrincipal;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** A chef's own refund deductions, for the Earnings page. */
@RestController
public class ChefRefundDeductionController {
    private final ChefRefundResponsibilityService refunds;
    public ChefRefundDeductionController(ChefRefundResponsibilityService refunds) {this.refunds=refunds;}
    @GetMapping("/api/v1/chef/finance/refund-deductions")
    public ResponseEntity<ChefRefundResponsibilityService.ChefDeductions> mine(@AuthenticationPrincipal CravesPrincipal actor) {
        return ResponseEntity.ok().header("Cache-Control","no-store").body(refunds.mine(actor));
    }
}
