package in.craves.integration.payout;

import in.craves.integration.fleet.money.FleetCashfreePayouts;
import java.time.Duration;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

/** Runs the automatic Cashfree payouts that are switched on: chefs (chefs-enabled), riders (riders-enabled), or both. */
@Configuration
@EnableScheduling
@ConditionalOnProperty(name="craves.cashfree.payouts.enabled",havingValue="true")
public class CashfreePayoutWorker {
    private static final Logger LOG=LoggerFactory.getLogger(CashfreePayoutWorker.class);
    private final CashfreeTransfers transfers;private final ObjectProvider<CashfreeChefPayouts> chefs;private final ObjectProvider<FleetCashfreePayouts> riders;private final ObjectProvider<CashfreeFirstRupee> firstRupees;
    private volatile Instant resumeAt=Instant.EPOCH,recheckAt=Instant.EPOCH;
    public CashfreePayoutWorker(CashfreeTransfers transfers,ObjectProvider<CashfreeChefPayouts> chefs,ObjectProvider<FleetCashfreePayouts> riders,ObjectProvider<CashfreeFirstRupee> firstRupees) {
        this.transfers=transfers;this.chefs=chefs;this.riders=riders;this.firstRupees=firstRupees;
    }
    @Scheduled(scheduler = in.craves.integration.config.WorkerSchedulingConfiguration.PAYOUT_SCHEDULER, fixedDelayString="${craves.cashfree.payouts.poll-interval-ms:300000}")
    public void tick() {
        if(!transfers.ready() || Instant.now().isBefore(resumeAt)) return;
        try {
            var chef=chefs.getIfAvailable();var rider=riders.getIfAvailable();var first=firstRupees.getIfAvailable();
            // An empty Cashfree balance stops everything for an hour instead of asking again every few minutes.
            // Real payouts first; the one rupee for a newly saved account after them.
            if((chef!=null && !chef.run()) || (rider!=null && !rider.run()) || (first!=null && !firstRupee(first))) resumeAt=Instant.now().plus(Duration.ofHours(1));
            // Once an hour: has a bank returned anything already recorded paid?
            if(Instant.now().isAfter(recheckAt)) {recheckAt=Instant.now().plus(Duration.ofHours(1));if(chef!=null) chef.recheck();if(rider!=null) rider.recheck();}
        } catch(RuntimeException e) {LOG.error("CRAVES_ALERT alert=CASHFREE_PAYOUT_TICK_FAILED {}",e.getClass().getSimpleName());}
    }
    /** A fault in the one-rupee sends must never stop the hourly recheck of real payouts that follows. */
    private static boolean firstRupee(CashfreeFirstRupee first) {
        try {return first.run();}
        catch(RuntimeException e) {LOG.error("CRAVES_ALERT alert=CASHFREE_FIRST_RUPEE_RUN_FAILED {}",e.getClass().getSimpleName());return true;}
    }
}
