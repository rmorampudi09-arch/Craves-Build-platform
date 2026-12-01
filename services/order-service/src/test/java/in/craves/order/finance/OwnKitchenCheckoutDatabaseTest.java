package in.craves.order.finance;

import in.craves.order.exception.OrderApiException;
import in.craves.order.review.OrderReviewService;
import in.craves.order.review.ReviewMediaAuthorizer;
import in.craves.order.review.ReviewModels.ReviewSubmission;
import in.craves.order.security.CravesPrincipal;
import in.craves.order.service.CustomerAddressClient;
import in.craves.order.service.CustomerAddressClient.CustomerAddress;
import in.craves.order.web.ApiDtos.AddCartItemRequest;
import in.craves.order.web.ApiDtos.CheckoutRequest;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** A chef also holds CUSTOMER: a plain order from their own kitchen is a test order, but nobody else may fund it and it cannot be reviewed. */
@org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable(named="LEDGER_TEST_JDBC_URL",matches=".+")
class OwnKitchenCheckoutDatabaseTest extends FinancialCheckoutDatabaseTest {
 final CravesPrincipal owner=new CravesPrincipal(chef,"",Set.of("CUSTOMER","CHEF"));
 void ownerCart(){
  when(context.getBean(CustomerAddressClient.class).getActiveOwnedAddress(chef,address)).thenReturn(new CustomerAddress(address,chef,"Home","Test chef","9000000002","Test dropoff",null,null,"Test area","Hyderabad","Telangana","500001",new BigDecimal("17.41"),new BigDecimal("78.41"),true,true,Instant.now(),Instant.now()));
  orders.addCartItem(owner,new AddCartItemRequest(menu,1));
 }
 @Test void ownKitchenCheckoutWithAnyBenefitIsRefused()throws Exception{
  ownerCart();var benefit=json.readTree("{}");
  for(var request:List.of(new CheckoutRequest(address,"x",null,null,benefit),new CheckoutRequest(address,"x",benefit),
    new CheckoutRequest(address,"x",null,null,null,null,benefit))){
   assertEquals("OWN_KITCHEN_BENEFIT",assertThrows(OrderApiException.class,()->orders.checkout(owner,request)).code());
  }
  assertEquals(0,count("checkout"));assertEquals(2,count("cart_item"));
  // Another customer's benefit on this kitchen is not this rule's business.
  assertNotNull(orders.checkout(actor,new CheckoutRequest(address,"x",benefit)));
 }
 @Test void plainOwnKitchenOrderWorksButCannotBeReviewed()throws Exception{
  ownerCart();var checkout=orders.checkout(owner,new CheckoutRequest(address,"self test"));var order=checkout.orders().getFirst();
  jdbc.update("UPDATE order_schema.customer_order SET status='READY_FOR_PICKUP',accepted_at=now() WHERE id=?",order.id());
  var event=delivered(checkout);var payload=json.writeValueAsString(event);var delivery=deliveryService();tx.execute(s->delivery.accept(event,payload));
  var reviews=new OrderReviewService(new NamedParameterJdbcTemplate(jdbc),mock(ReviewMediaAuthorizer.class));
  var review=new ReviewSubmission(null,5,null,null,null,null,null,null,"Best food ever",null,null);
  assertEquals("OWN_KITCHEN_REVIEW",assertThrows(OrderApiException.class,()->reviews.createReview(owner,order.id(),review)).code());
  assertEquals(0,count("order_review"));
 }
}
