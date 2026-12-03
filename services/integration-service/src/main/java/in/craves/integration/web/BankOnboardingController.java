package in.craves.integration.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.integration.payout.bank.BankOnboardingModels;
import in.craves.integration.payout.bank.BankOnboardingService;
import in.craves.integration.security.CravesPrincipal;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
public class BankOnboardingController {
    private final BankOnboardingService service;
    private final ObjectMapper json;
    private final in.craves.integration.payout.bank.IfscLookupClient branches;
    public BankOnboardingController(BankOnboardingService service,ObjectMapper json,in.craves.integration.payout.bank.IfscLookupClient branches) {this.service=service;this.json=json;this.branches=branches;}
    private record LookupWindow(long start,int count) {}
    private final java.util.Map<java.util.UUID,LookupWindow> lookups=new java.util.HashMap<>();
    private synchronized void allowLookup(java.util.UUID actor) {
        long now=System.currentTimeMillis();
        lookups.entrySet().removeIf(entry -> now-entry.getValue().start()>=60000);
        var window=lookups.get(actor);
        if(window==null && lookups.size()>=10000 || window!=null && window.count()>=20)
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,"Too many bank lookups. Retry in one minute.");
        lookups.put(actor,window==null?new LookupWindow(now,1):new LookupWindow(window.start(),window.count()+1));
    }
    @GetMapping("/api/v1/chef-onboarding/bank/ifsc/{ifsc}")
    public ResponseEntity<in.craves.integration.payout.bank.IfscLookupClient.Branch> lookup(@AuthenticationPrincipal CravesPrincipal actor,@PathVariable String ifsc) {
        if(actor==null || actor.identityId()==null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED,"Sign in before bank lookup");
        allowLookup(actor.identityId());
        return ResponseEntity.ok().header("Cache-Control","private, no-store").body(branches.lookup(ifsc));
    }
    @GetMapping("/api/v1/chef-onboarding/bank")
    public ResponseEntity<BankOnboardingModels.Status> status(@AuthenticationPrincipal CravesPrincipal actor) {
        return ResponseEntity.ok().header("Cache-Control","no-store").body(service.status(actor));
    }
    @PostMapping("/api/v1/chef-onboarding/bank")
    public ResponseEntity<BankOnboardingModels.Status> submit(@AuthenticationPrincipal CravesPrincipal actor,@RequestBody byte[] body) {
        var request=bounded(body,BankOnboardingModels.Submission.class);
        return ResponseEntity.ok().header("Cache-Control","no-store").body(service.submit(actor,request));
    }
    /** Same body as saving; saves nothing. Answers with the bank's name for the account or UPI ID, for the chef to confirm. */
    @PostMapping("/api/v1/chef-onboarding/bank/name")
    public ResponseEntity<in.craves.integration.payout.CashfreePayeeVerifier.Shown> name(@AuthenticationPrincipal CravesPrincipal actor,@RequestBody byte[] body) {
        return ResponseEntity.ok().header("Cache-Control","private, no-store").body(service.bankName(actor,bounded(body,BankOnboardingModels.Submission.class)));
    }
    @GetMapping("/api/v1/admin/finance/bank-onboarding")
    public BankOnboardingService.Controls controls(@AuthenticationPrincipal CravesPrincipal actor) {return service.controls(actor);}
    @PostMapping("/api/v1/admin/finance/bank-onboarding")
    public BankOnboardingService.Controls configure(@AuthenticationPrincipal CravesPrincipal actor,@RequestBody byte[] body) {
        return service.configure(actor,bounded(body,BankOnboardingService.ControlChange.class));
    }
    private <T>T bounded(byte[] body,Class<T> type) {
        if(body==null || body.length>8192) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE,"Bank request too large");
        try {return json.readerFor(type).with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).readValue(body);}
        catch(Exception e) {throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Invalid bank request");}
    }
}
