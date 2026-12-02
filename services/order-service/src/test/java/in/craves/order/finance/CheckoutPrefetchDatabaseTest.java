package in.craves.order.finance;

import in.craves.order.exception.OrderApiException;
import in.craves.order.service.CheckoutOperationService;
import in.craves.order.web.ApiDtos.CartSnapshotItem;
import in.craves.order.web.ApiDtos.CartSnapshotRequest;
import in.craves.order.web.ApiDtos.UpdateCartItemRequest;
import in.craves.order.web.CheckoutOperationDtos.Request;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * Cart validation and checkout ask Catalog and the address service before their transaction (CheckoutPrefetchAspect), with the finance
 * and launch-policy aspects in place: no call may find a transaction (so a pooled connection and the cart lock) open.
 */
@org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable(named="LEDGER_TEST_JDBC_URL",matches=".+")
class CheckoutPrefetchDatabaseTest extends LaunchPolicyRecheckDatabaseTest {
 final List<String> calls=new ArrayList<>(),inTransaction=new ArrayList<>();Runnable onItem=()->{};
 void remote(String name){calls.add(name);if(TransactionSynchronizationManager.isActualTransactionActive())inTransaction.add(name);}
 @Override void registerAdditionalOwners(){
  super.registerAdditionalOwners();context.registerBean(CheckoutOperationService.class);
  var item=catalog.getActiveMenuItem(menu);var pickup=catalog.getKitchen(kitchen);var dropoff=addresses.getActiveOwnedAddress(customer,address);
  doAnswer(call->{remote("item");onItem.run();return item;}).when(catalog).getActiveMenuItem(menu);
  doAnswer(call->{remote("kitchen");return pickup;}).when(catalog).getKitchen(kitchen);
  doAnswer(call->{remote("address");return dropoff;}).when(addresses).getActiveOwnedAddress(customer,address);
 }
 void fresh(){calls.clear();inTransaction.clear();} // setup's addCartItem is not part of this change

 @Test void checkoutAsksCatalogAndTheAddressServiceOnceEachBeforeItsTransaction(){
  fresh();var value=checkout();
  assertEquals(List.of(),inTransaction,"asked while the checkout transaction held a connection");
  assertEquals(List.of("address","item","kitchen"),calls);
  assertEquals(new BigDecimal("433.47"),value.grandTotal());assertEquals(new BigDecimal("369.00"),value.orders().getFirst().items().getFirst().unitPrice());
  assertEquals(1,count("checkout"));assertEquals(1,count("order_financial_snapshot"));assertEquals(0,count("cart_item"));
 }
 @Test void cartValidationAndAQuantityChangeAskCatalogBeforeTakingTheCartLock(){
  fresh();assertEquals(1,orders.validateCart(actor).items().size());
  UUID line=orders.getCart(actor).items().getFirst().id();
  assertEquals(3,orders.updateCartItem(actor,line,new UpdateCartItemRequest(3)).items().getFirst().quantity());
  assertEquals(List.of(),inTransaction);assertEquals(List.of("item","kitchen","item","kitchen"),calls);
  assertEquals(new BigDecimal("1107.00"),orders.getCart(actor).totals().foodSubtotal());
 }
 @Test void aCheckoutOperationAsksBeforeItsOwnTransactionToo(){
  var cart=orders.getCart(actor);fresh();
  var done=context.getBean(CheckoutOperationService.class).execute(actor,UUID.randomUUID(),new Request(address,"Operation",new CartSnapshotRequest(cart.id(),
   cart.items().stream().map(i->new CartSnapshotItem(i.id(),i.quantity(),i.updatedAt())).toList()),null));
  assertEquals(List.of(),inTransaction);assertEquals(List.of("address","item","kitchen"),calls);
  assertEquals("SUCCEEDED",done.status());assertEquals(1,count("checkout"));assertEquals(0,count("cart_item"));
 }
 @Test void theLaunchPolicyCheckAndTheStoredCheckoutUseTheSameSingleAddressAnswer(){
  var near=addresses.getActiveOwnedAddress(customer,address);fresh();
  var far=new in.craves.order.service.CustomerAddressClient.CustomerAddress(address,customer,"Home","Test customer","9000000001","Test dropoff",null,null,"Test area","Hyderabad","Telangana","500001",new BigDecimal("18.41"),new BigDecimal("78.41"),true,true,java.time.Instant.now(),java.time.Instant.now());
  int[] asked={0};doAnswer(call->{remote("address");return asked[0]++==0?near:far;}).when(addresses).getActiveOwnedAddress(customer,address);
  var value=checkout(); // an address that moves a moment later cannot split the check from what is stored
  assertEquals(1,asked[0]);assertEquals(new BigDecimal("17.41"),value.deliveryAddress().latitude().stripTrailingZeros().setScale(2));assertEquals(List.of(),inTransaction);
 }
 @Test void aCartThatChangesAfterThePrefetchIsPrefetchedOnceMoreAndPricedAsItIs(){
  fresh();boolean[] changed={false};
  onItem=()->{if(!changed[0]){changed[0]=true;jdbc.update("UPDATE order_schema.cart_item SET quantity=2");}}; // another request, between prefetch and lock
  var value=checkout();
  assertEquals(new BigDecimal("738.00"),value.foodSubtotal());assertEquals(2,value.orders().getFirst().items().getFirst().quantity());
  assertEquals(List.of("address","item","kitchen","address","item","kitchen"),calls);assertEquals(List.of(),inTransaction);assertEquals(1,count("checkout"));
 }
 @Test void aCartThatKeepsChangingAnswersCartChangedAndWritesNothing(){
  fresh();onItem=()->jdbc.update("UPDATE order_schema.cart_item SET quantity=quantity+1");
  assertEquals("CART_CHANGED",assertThrows(OrderApiException.class,this::checkout).code());
  assertEquals(0,count("checkout"));assertEquals(0,count("customer_order"));assertEquals(1,count("cart_item"));assertEquals(List.of(),inTransaction);
  assertNull(in.craves.order.service.CheckoutPrefetch.current(),"the prefetch must not outlive its call");
 }
}
