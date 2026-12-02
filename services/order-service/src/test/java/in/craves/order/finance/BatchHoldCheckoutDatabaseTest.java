package in.craves.order.finance;
import in.craves.order.advanced.BatchHoldCheckout;
import in.craves.order.advanced.BatchHoldCheckoutAspect;
import in.craves.order.exception.OrderApiException;
import in.craves.order.web.ApiDtos.CheckoutRequest;
import in.craves.order.web.ApiDtos.CheckoutResponse;
import java.math.BigDecimal;
import java.util.Map;
import java.util.UUID;
import java.lang.reflect.Constructor;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;
import static org.junit.jupiter.api.Assertions.*;

/** M24b: re-runs the existing checkout safety contract with the batch-hold aspect outermost, then the bind, confirm-after-payment and release paths on PostgreSQL. */
@org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable(named="LEDGER_TEST_JDBC_URL",matches=".+")
class BatchHoldCheckoutDatabaseTest extends FinancialCheckoutDatabaseTest {
 static final String HOLDS="http://adv/internal/v1/kitchen-capacity/holds/";
 MockRestServiceServer server;BatchHoldCheckout holds;final UUID hold=UUID.randomUUID();
 @Override void registerAdditionalOwners(){
  var builder=RestClient.builder().baseUrl("http://adv");server=MockRestServiceServer.bindTo(builder).build();var client=builder.build();
  try{Constructor<BatchHoldCheckout> c=BatchHoldCheckout.class.getDeclaredConstructor(RestClient.class,String.class,org.springframework.jdbc.core.JdbcTemplate.class,org.springframework.transaction.support.TransactionTemplate.class);
   c.setAccessible(true);holds=c.newInstance(client,"s3cret",jdbc,tx);}catch(Exception e){throw new IllegalStateException(e);}
  context.getEnvironment().getPropertySources().addFirst(new org.springframework.core.env.MapPropertySource("batch-hold-test",Map.of("CRAVES_ADVANCED_CHECKOUT_BATCH_HOLDS_ENABLED","true")));
  context.registerBean(BatchHoldCheckout.class,()->holds);context.registerBean(BatchHoldCheckoutAspect.class);
  var web=new MockHttpServletRequest();web.addHeader("Authorization","Bearer customer-token");RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(web));
 }
 @AfterEach void clearRequest(){RequestContextHolder.resetRequestAttributes();}
 void expectBind(){server.expect(requestTo(HOLDS+hold+"/bind")).andExpect(method(HttpMethod.POST)).andExpect(header("X-Craves-Internal-Secret","s3cret"))
  .andExpect(jsonPath("$.personId").value(customer.toString())).andExpect(jsonPath("$.orderId").exists()).andExpect(jsonPath("$.menuItemId").value(menu.toString()))
  .andExpect(jsonPath("$.maxPortions").value(1)).andExpect(jsonPath("$.holdMinutes").value(40)).andRespond(withSuccess("{\"id\":\""+hold+"\",\"status\":\"HELD\"}",MediaType.APPLICATION_JSON));}
 void expectFinish(String action,String status,UUID order){server.expect(requestTo(HOLDS+hold+"/"+action)).andExpect(method(HttpMethod.POST)).andExpect(header("X-Craves-Internal-Secret","s3cret"))
  .andExpect(jsonPath("$.personId").value(customer.toString())).andExpect(jsonPath("$.orderId").value(order.toString()))
  .andRespond(withSuccess("{\"id\":\""+hold+"\",\"status\":\""+status+"\"}",MediaType.APPLICATION_JSON));}
 CheckoutResponse checkoutWithHold()throws Exception{return orders.checkout(actor,new CheckoutRequest(address,"Batch hold test",null,json.readTree("[{\"holdId\":\""+hold+"\",\"menuItemId\":\""+menu+"\"}]")));}
 CheckoutResponse bound()throws Exception{expectBind();var value=checkoutWithHold();server.verify();server.reset();return value;}
 String state(){return jdbc.queryForObject("SELECT state FROM order_schema.batch_hold_checkout",String.class);}
 void markPaid(UUID checkout)throws Exception{var mark=BatchHoldCheckout.class.getDeclaredMethod("markPaid",org.springframework.jdbc.core.JdbcTemplate.class,UUID.class);mark.setAccessible(true);mark.invoke(null,jdbc,checkout);}
 void age(String interval){jdbc.execute("ALTER TABLE order_schema.batch_hold_checkout DISABLE TRIGGER batch_hold_checkout_guard");
  jdbc.update("UPDATE order_schema.batch_hold_checkout SET created_at=now()-interval '"+interval+"'");
  jdbc.execute("ALTER TABLE order_schema.batch_hold_checkout ENABLE TRIGGER batch_hold_checkout_guard");}

 @Test void checkoutOnlyBindsTheHoldToItsChefOrderAndConfirmsNothingBeforePayment()throws Exception{
  var value=bound(); // server.verify(): exactly one bind, no confirm
  assertEquals(new BigDecimal("433.47"),value.grandTotal());assertEquals(1,count("checkout"));assertEquals(0,count("cart_item"));assertEquals("RESERVED",state());
  assertEquals(value.orders().getFirst().id(),jdbc.queryForObject("SELECT chef_order_id FROM order_schema.batch_hold_checkout WHERE hold_id=? AND checkout_id=? AND customer_id=? AND menu_item_id=?",UUID.class,hold,value.id(),customer,menu));
  // Unpaid and inside the window: the worker has nothing to do.
  markPaid(value.id());assertEquals("RESERVED",state());assertFalse(holds.runOne());assertEquals("RESERVED",state());
 }
 @Test void paidCheckoutConfirmsTheHoldOnce()throws Exception{
  var value=bound();jdbc.update("UPDATE order_schema.checkout SET status='PAID' WHERE id=?",value.id());markPaid(value.id());assertEquals("CONFIRMING",state());
  expectFinish("confirm","CONFIRMED",value.orders().getFirst().id());
  assertTrue(holds.runOne());server.verify();assertEquals("CONFIRMED",state());
  server.reset();markPaid(value.id());assertFalse(holds.runOne());server.verify();assertEquals("CONFIRMED",state()); // a repeated paid callback confirms nothing again
 }
 @Test void aPaidCheckoutWhosePaidHookWasLostIsStillConfirmedAndFailuresRetryOrGoToReview()throws Exception{
  var value=bound();jdbc.update("UPDATE order_schema.checkout SET status='PAID' WHERE id=?",value.id());
  server.expect(requestTo(HOLDS+hold+"/confirm")).andRespond(withServerError());
  assertTrue(holds.runOne());server.verify();server.reset();assertEquals("CONFIRMING",state());
  jdbc.update("UPDATE order_schema.batch_hold_checkout SET next_attempt_at=now()");
  server.expect(requestTo(HOLDS+hold+"/confirm")).andRespond(withStatus(HttpStatus.UNAUTHORIZED));
  assertTrue(holds.runOne());server.verify();server.reset();assertEquals("CONFIRMING",state()); // our own secret refused: retried, not sent to review
  jdbc.update("UPDATE order_schema.batch_hold_checkout SET next_attempt_at=now()");
  server.expect(requestTo(HOLDS+hold+"/confirm")).andRespond(withStatus(HttpStatus.CONFLICT).contentType(MediaType.APPLICATION_JSON).body("{\"code\":\"HOLD_EXPIRED\"}"));
  assertTrue(holds.runOne());server.verify();assertEquals("REVIEW",state());
  assertEquals("HOLD_EXPIRED",jdbc.queryForObject("SELECT last_code FROM order_schema.batch_hold_checkout",String.class));assertFalse(holds.runOne());
 }
 @Test void aCheckoutLeftUnpaidPastTheWindowReleasesTheHold()throws Exception{
  var value=bound();age("29 minutes");assertFalse(holds.runOne());assertEquals("RESERVED",state());
  age("31 minutes");expectFinish("release","RELEASED",value.orders().getFirst().id());
  assertTrue(holds.runOne());server.verify();assertEquals("RELEASED",state());assertFalse(holds.runOne());
  // The checkout is cancelled with its hold, so no new payment can be started for portions that are gone.
  assertEquals("CANCELLED",jdbc.queryForObject("SELECT status FROM order_schema.checkout WHERE id=?",String.class,value.id()));
  assertEquals("CANCELLED",jdbc.queryForObject("SELECT status FROM order_schema.customer_order WHERE id=?",String.class,value.orders().getFirst().id()));
  assertThrows(Exception.class,()->jdbc.update("UPDATE order_schema.batch_hold_checkout SET state='RESERVED'"));
  assertThrows(Exception.class,()->jdbc.update("DELETE FROM order_schema.batch_hold_checkout"));
  // Paid after its portions went back: never confirmed silently, staff are told.
  jdbc.update("UPDATE order_schema.checkout SET status='PAID' WHERE id=?",value.id());markPaid(value.id());
  var sweep=holds.getClass().getDeclaredField("nextLatePaymentSweep");sweep.setAccessible(true);sweep.setLong(holds,System.nanoTime());
  server.reset();assertFalse(holds.runOne());server.verify();assertEquals("REVIEW",state());
  assertEquals("PAID_AFTER_RELEASE",jdbc.queryForObject("SELECT last_code FROM order_schema.batch_hold_checkout",String.class));
 }
 @Test void aCancelledCheckoutReleasesTheHold()throws Exception{
  var value=bound();jdbc.update("UPDATE order_schema.checkout SET status='CANCELLED' WHERE id=?",value.id());
  expectFinish("release","RELEASED",value.orders().getFirst().id());
  assertTrue(holds.runOne());server.verify();assertEquals("RELEASED",state());
 }
 @Test void refusedHoldRollsBackCheckoutSnapshotsAndKeepsCart()throws Exception{
  server.expect(requestTo(HOLDS+hold+"/bind")).andRespond(withStatus(HttpStatus.CONFLICT).contentType(MediaType.APPLICATION_JSON).body("{\"code\":\"HOLD_EXPIRED\"}"));
  server.expect(requestTo(HOLDS+hold+"/release")).andRespond(withStatus(HttpStatus.CONFLICT));
  assertEquals("BATCH_HOLD_HOLD_EXPIRED",assertThrows(OrderApiException.class,this::checkoutWithHold).code());server.verify();
  assertEquals(0,count("checkout"));assertEquals(0,count("customer_order"));assertEquals(0,count("order_financial_snapshot"));assertEquals(0,count("finance_source_outbox"));assertEquals(0,count("batch_hold_checkout"));assertEquals(1,count("cart_item"));
 }
 @Test void aRollbackAfterTheBindGivesTheHoldBack()throws Exception{
  expectBind();server.expect(requestTo(HOLDS+hold+"/release")).andExpect(jsonPath("$.personId").value(customer.toString())).andRespond(withSuccess("{}",MediaType.APPLICATION_JSON));
  tx.executeWithoutResult(s->{try{checkoutWithHold();}catch(Exception e){throw new IllegalStateException(e);}s.setRollbackOnly();});
  server.verify();assertEquals(0,count("checkout"));assertEquals(0,count("batch_hold_checkout"));
 }
 @Test void checkoutWithoutHoldsNeverCallsTheAdvancedService(){checkout();server.verify();assertEquals(0,count("batch_hold_checkout"));}
}
