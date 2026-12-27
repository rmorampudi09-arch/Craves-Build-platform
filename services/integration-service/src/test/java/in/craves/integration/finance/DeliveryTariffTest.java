package in.craves.integration.finance;

import static org.junit.jupiter.api.Assertions.*;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class DeliveryTariffTest {
    // Synthetic test prices, not Craves commercial defaults.
    static DeliveryTariff tariff(DeliveryTariff.Increment increment) {
        return new DeliveryTariff("20.00","2","10.00","10",DeliveryTariff.DistanceBasis.STRAIGHT_LINE,increment);
    }
    @Test void explicitBaseIncludedDistanceAndProRata() {
        var t=tariff(DeliveryTariff.Increment.PRO_RATA);
        assertEquals("20.00",t.quote("0","18").beforeTax());
        assertEquals("20.00",t.quote("2","18").beforeTax());
        assertEquals("25.00",t.quote("2.5","18").beforeTax());
        assertEquals("4.50",t.quote("2.5","18").gst());
        assertEquals("29.50",t.quote("2.5","18").total());
    }
    @Test void startedKilometreIsExplicitAndMaximumIsEnforced() {
        var t=tariff(DeliveryTariff.Increment.STARTED_KILOMETRE);
        assertEquals("30.00",t.quote("2.001","0").beforeTax());
        assertEquals("100.00",t.quote("10","0").beforeTax());
        assertThrows(IllegalArgumentException.class,()->t.quote("10.001","0"));
    }
    @Test void exactPaiseRoundingAndNoImplicitPrices() {
        var t=new DeliveryTariff("0.00","0","1.00","10",DeliveryTariff.DistanceBasis.STRAIGHT_LINE,DeliveryTariff.Increment.PRO_RATA);
        assertEquals("0.01",t.quote("0.005","0").beforeTax());
        assertThrows(IllegalArgumentException.class,()->new DeliveryTariff("1.001","0","1.00","10",t.distanceBasis(),t.increment()));
        assertThrows(IllegalArgumentException.class,()->new DeliveryTariff("1.00","11","1.00","10",t.distanceBasis(),t.increment()));
        assertThrows(NullPointerException.class,()->new DeliveryTariff("1.00","0","1.00","10",null,t.increment()));
        for(String invalid:new String[]{"-1","NaN","1e2","1.0001",""})assertThrows(IllegalArgumentException.class,()->t.quote(invalid,"0"));
    }
    @Test void geometryUsesVerifiedCoordinatesAndNeverPretendsToBeRoadDistance() {
        var t=tariff(DeliveryTariff.Increment.PRO_RATA);var zero=BigDecimal.ZERO;
        assertEquals("0.000",t.between(zero,zero,zero,zero,"18").distanceKm());
        assertEquals("1.113",t.between(zero,zero,zero,new BigDecimal("0.01"),"18").distanceKm());
        assertEquals("1.106",t.between(zero,zero,new BigDecimal("0.01"),zero,"18").distanceKm());
        assertThrows(IllegalArgumentException.class,()->t.between(null,zero,zero,zero,"18"));
        assertThrows(IllegalArgumentException.class,()->t.between(new BigDecimal("91"),zero,zero,zero,"18"));
        var road=new DeliveryTariff("20.00","2","10.00","10",DeliveryTariff.DistanceBasis.ROAD_ROUTE,t.increment());
        assertThrows(IllegalStateException.class,()->road.between(zero,zero,zero,zero,"18"));
    }
    @Test void roadTariffPricesTheMeasuredRoadMetresToThePaisaTheRiderIsPaid() {
        // The rider's card pays base + round-half-up(metres beyond the base x paise per km / 1000) (FleetPay.kmPay).
        // A road tariff with the same three numbers must give the same paise for the same metres.
        var road=new DeliveryTariff("40.00","3","7.00","10",DeliveryTariff.DistanceBasis.ROAD_ROUTE,DeliveryTariff.Increment.PRO_RATA);var zero=BigDecimal.ZERO;
        assertEquals("40.00",road.byRoad(zero,zero,zero,zero,(a,b,c,d)->0,"5").beforeTax());
        assertEquals("40.00",road.byRoad(zero,zero,zero,zero,(a,b,c,d)->3000,"5").beforeTax());
        assertEquals("40.01",road.byRoad(zero,zero,zero,zero,(a,b,c,d)->3001,"5").beforeTax()); // 0.7 paise rounds up to 1
        assertEquals("40.04",road.byRoad(zero,zero,zero,zero,(a,b,c,d)->3005,"5").beforeTax()); // 3.5 paise rounds up to 4
        var quote=road.byRoad(zero,zero,zero,zero,(a,b,c,d)->4929,"5");
        assertEquals("4.929",quote.distanceKm());assertEquals("53.50",quote.beforeTax()); // 1929 m: 1350.3 paise, 1350
        assertEquals("2.68",quote.gst());assertEquals("56.18",quote.total());
        assertEquals(DeliveryTariff.DistanceBasis.ROAD_ROUTE,quote.distanceBasis());
        assertThrows(IllegalArgumentException.class,()->road.byRoad(zero,zero,zero,zero,(a,b,c,d)->10001,"5"));
        assertThrows(IllegalArgumentException.class,()->road.byRoad(zero,zero,zero,zero,(a,b,c,d)->-1,"5"));
        assertThrows(IllegalArgumentException.class,()->road.byRoad(null,zero,zero,zero,(a,b,c,d)->3000,"5"));
        assertThrows(IllegalStateException.class,()->tariff(DeliveryTariff.Increment.PRO_RATA).byRoad(zero,zero,zero,zero,(a,b,c,d)->3000,"5"));
    }
    @Test void ownerApprovedTariffBillsPartialKilometresAndStopsAtTen() {
        // Owner's 2026-09-17 commercial instruction, supplied as policy data, never a production fallback.
        var t=new DeliveryTariff("40.00","4","9.00","10",DeliveryTariff.DistanceBasis.STRAIGHT_LINE,DeliveryTariff.Increment.PRO_RATA);
        assertEquals("40.00",t.quote("0","0").beforeTax());
        assertEquals("40.00",t.quote("4","0").beforeTax());
        assertEquals("40.01",t.quote("4.001","0").beforeTax());
        assertEquals("44.50",t.quote("4.5","0").beforeTax());
        assertEquals("49.00",t.quote("5","0").beforeTax());
        assertEquals("94.00",t.quote("10","0").beforeTax());
        assertThrows(IllegalArgumentException.class,()->t.quote("10.001","0"));
    }
}
