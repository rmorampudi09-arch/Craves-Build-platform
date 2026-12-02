package in.craves.order.finance;

import in.craves.order.exception.OrderApiException;
import in.craves.order.launchpolicy.LaunchPolicyCheckoutAspect;
import in.craves.order.launchpolicy.LaunchPolicyModels.LaunchPolicyResponse;
import in.craves.order.launchpolicy.LaunchPolicyService;
import in.craves.order.service.CatalogClient.CatalogMenuItem;
import in.craves.order.service.CustomerAddressClient;
import in.craves.order.service.CustomerAddressClient.CustomerAddress;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.core.env.MapPropertySource;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** The launch policy holds for what checkout stored, not only for what the cart and address were a moment before. */
@org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable(named="LEDGER_TEST_JDBC_URL",matches=".+")
class LaunchPolicyRecheckDatabaseTest extends FinancialCheckoutDatabaseTest {
 @Override void registerAdditionalOwners(){
  context.getEnvironment().getPropertySources().addFirst(new MapPropertySource("launch-policy-test",Map.of("craves.launch-policy.enforcement-enabled","true")));
  var policies=mock(LaunchPolicyService.class);
  when(policies.requireActive()).thenReturn(new LaunchPolicyResponse(null,"Test",new BigDecimal("100.00"),5000,0,60,"INR",true,null,Instant.now(),Instant.now()));
  context.registerBean(LaunchPolicyService.class,()->policies);context.registerBean(LaunchPolicyCheckoutAspect.class);
 }
 @Test void addressMovedOutOfTheServiceAreaBetweenCheckAndCheckoutRollsBack(){
  var addresses=context.getBean(CustomerAddressClient.class);var near=addresses.getActiveOwnedAddress(customer,address);
  var far=new CustomerAddress(address,customer,"Home","Test customer","9000000001","Test dropoff",null,null,"Test area","Hyderabad","Telangana","500001",new BigDecimal("18.41"),new BigDecimal("78.41"),true,true,Instant.now(),Instant.now());
  when(addresses.getActiveOwnedAddress(customer,address)).thenReturn(near,far);
  // Inside a caller's transaction there is no prefetch, so the check and the checkout each ask for the address, as before.
  // (With the prefetch the address is asked once for both: CheckoutPrefetchDatabaseTest.)
  assertEquals("DELIVERY_ADDRESS_OUTSIDE_SERVICE_AREA",assertThrows(OrderApiException.class,()->tx.execute(s->checkout())).code());
  assertEquals(0,count("checkout"));assertEquals(0,count("customer_order"));assertEquals(1,count("cart_item"));verifyNoInteractions(notifications);
 }
 @Test void cartRepricedBelowTheMinimumDuringCheckoutRollsBack(){
  when(catalog.getActiveMenuItem(menu)).thenReturn(new CatalogMenuItem(menu,kitchen,"Test meal","Test meal","MEAL","VEG",new BigDecimal("50.00"),"INR",1,20,"MILD",500,false,true,"ACTIVE"));
  assertEquals("MINIMUM_ORDER_NOT_MET",assertThrows(OrderApiException.class,this::checkout).code());
  assertEquals(0,count("checkout"));assertEquals(1,count("cart_item"));
 }
}
