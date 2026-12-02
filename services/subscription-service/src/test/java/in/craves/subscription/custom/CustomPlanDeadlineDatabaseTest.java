package in.craves.subscription.custom;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import in.craves.subscription.custom.CustomPlanModels.KitchenRef;
import in.craves.subscription.custom.CustomPlanModels.MealRow;
import in.craves.subscription.custom.CustomPlanModels.MealStatus;
import in.craves.subscription.custom.CustomPlanModels.NewMeal;
import in.craves.subscription.custom.CustomPlanModels.RequestRow;
import in.craves.subscription.custom.CustomPlanModels.RequestStatus;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.parallel.ResourceLock;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

/** The sweep against a real database: each overdue thing is settled once. */
@EnabledIfEnvironmentVariable(named="SUBSCRIPTION_TEST_JDBC_URL",matches=".+")
@ResourceLock("disposable-subscription-migration-schema")
class CustomPlanDeadlineDatabaseTest {
    JdbcTemplate db;CustomPlanRepository repository;CustomPlanDeadlineService service;CustomPlanEligibility eligibility;
    UUID customer=UUID.randomUUID(),address=UUID.randomUUID(),chef=UUID.randomUUID(),kitchen=UUID.randomUUID();
    // far in the past: the chef service stamps the replacement deadline from the real clock, which must stay after this "now"
    Instant now=Instant.parse("2020-01-02T10:00:00Z");

    @BeforeEach void setup() {
        assertEquals("true",System.getenv("CRAVES_DISPOSABLE_TEST_DATABASE"));
        String url=System.getenv("SUBSCRIPTION_TEST_JDBC_URL");assertTrue(url.matches("jdbc:postgresql://localhost:[0-9]+/subscription_schema_test"));
        var ds=new DriverManagerDataSource(url,System.getenv("SUBSCRIPTION_TEST_DB_USER"),System.getenv("SUBSCRIPTION_TEST_DB_PASSWORD"));
        db=new JdbcTemplate(ds);
        assertEquals("subscription_schema_test",db.queryForObject("SELECT current_database()",String.class));
        db.execute("DROP SCHEMA IF EXISTS subscription_schema CASCADE");db.execute("DROP TABLE IF EXISTS public.subscription_service_flyway_schema_history");
        Flyway.configure().dataSource(ds).defaultSchema("public").table("subscription_service_flyway_schema_history").locations("classpath:db/migration").load().migrate();
        // Owned by Catalog in production; only the columns the sweep reads.
        db.execute("CREATE SCHEMA IF NOT EXISTS catalog_schema");
        db.execute("DROP TABLE IF EXISTS catalog_schema.kitchen_profile");
        db.execute("CREATE TABLE catalog_schema.kitchen_profile (id UUID PRIMARY KEY, identity_id UUID NOT NULL UNIQUE, status VARCHAR(32) NOT NULL)");
        repository=new CustomPlanRepository(db);
        eligibility=mock(CustomPlanEligibility.class);
        when(eligibility.kitchenOf(any())).thenReturn(Optional.of(new KitchenRef(kitchen,"K",chef)));
        when(eligibility.hasRoom(any(),any(),anyInt(),anyString(),anyInt())).thenReturn(true);
        CustomPlanProperties properties=new CustomPlanProperties();
        CustomPlanSwapService swaps=new CustomPlanSwapService(repository,eligibility,properties,mock(CustomPlanNotifier.class));
        CustomPlanChefService chefs=new CustomPlanChefService(properties,repository,eligibility,mock(CustomPlanRequestService.class),swaps,mock(CustomPlanNotifier.class));
        service=new CustomPlanDeadlineService(repository,eligibility,chefs,swaps,properties,mock(CustomPlanNotifier.class),new TransactionTemplate(new DataSourceTransactionManager(ds)));
    }

    @AfterEach void dropForeignTables() {db.execute("DROP SCHEMA IF EXISTS catalog_schema CASCADE");}

    void activeKitchen(UUID identity,String status) {db.update("INSERT INTO catalog_schema.kitchen_profile VALUES (?,?,?)",UUID.randomUUID(),identity,status);}
    UUID addMeal(UUID request,int day,Instant answerBy) {
        return repository.insertMeal(request,new NewMeal(day,"LUNCH",chef,kitchen,"K",UUID.randomUUID(),"Dal",1,new BigDecimal("80.00")),answerBy,false,null);
    }
    int events(UUID request,String action) {
        return db.queryForObject("SELECT count(*) FROM subscription_schema.plan_request_event WHERE request_id=? AND action=?",Integer.class,request,action);
    }

    @Test void sweepTwiceChangesNothingTheSecondTime() {
        activeKitchen(chef,"ACTIVE");
        RequestRow request=repository.insertRequest(customer,"Asha","Madhapur",address,"WEEKLY","key-1");
        UUID mealId=addMeal(request.id(),1,now.minusSeconds(60));
        assertEquals(1,service.settleOverdue(now));
        assertEquals(MealStatus.REJECTED,repository.findMeal(request.id(),mealId).orElseThrow().status());
        assertEquals(0,service.settleOverdue(now));
        assertEquals(1,events(request.id(),"MEAL_REJECTED"));
    }

    @Test void inactiveKitchenMealsAreFoundOnlyForWaitingRequests() {
        UUID gone=UUID.randomUUID();
        activeKitchen(chef,"ACTIVE");activeKitchen(gone,"SUSPENDED");
        RequestRow open=repository.insertRequest(customer,"Asha","Madhapur",address,"WEEKLY","key-1");
        addMeal(open.id(),1,now);
        UUID goneMeal=repository.insertMeal(open.id(),new NewMeal(2,"LUNCH",gone,kitchen,"K",UUID.randomUUID(),"Dal",1,new BigDecimal("80.00")),now,false,null);
        UUID noKitchenMeal=repository.insertMeal(open.id(),new NewMeal(3,"LUNCH",UUID.randomUUID(),kitchen,"K",UUID.randomUUID(),"Dal",1,new BigDecimal("80.00")),now,false,null);
        UUID rejected=repository.insertMeal(open.id(),new NewMeal(4,"LUNCH",gone,kitchen,"K",UUID.randomUUID(),"Dal",1,new BigDecimal("80.00")),now,false,null);
        repository.moveMeal(rejected,MealStatus.WAITING_CHEF,MealStatus.REJECTED,now);
        RequestRow closed=repository.insertRequest(UUID.randomUUID(),"Ravi",null,address,"WEEKLY","key-2");
        repository.insertMeal(closed.id(),new NewMeal(1,"LUNCH",gone,kitchen,"K",UUID.randomUUID(),"Dal",1,new BigDecimal("80.00")),now,false,null);
        repository.closeRequest(closed.id(),RequestStatus.CANCELLED,"CUSTOMER_CANCELLED");
        assertEquals(java.util.Set.of(goneMeal,noKitchenMeal),
            repository.mealsOfInactiveKitchens(10).stream().map(MealRow::id).collect(java.util.stream.Collectors.toSet()));
        assertEquals(1,repository.mealsOfInactiveKitchens(1).size());
    }

    @Test void aLateAcceptChangesNothingAndTheSweepThenSettlesTheMealExactlyOnce() {
        activeKitchen(chef,"ACTIVE");
        var user=new in.craves.subscription.security.CurrentUser(chef,"uid","+911",List.of("CHEF"));
        CustomPlanProperties properties=new CustomPlanProperties();properties.setEnabled(true);
        var clock=java.time.Clock.fixed(now,java.time.ZoneOffset.UTC);
        CustomPlanSwapService swaps=new CustomPlanSwapService(repository,eligibility,properties,mock(CustomPlanNotifier.class),clock);
        CustomPlanRequestService requests=new CustomPlanRequestService(properties,repository,eligibility,
            mock(in.craves.subscription.schedule.PlanCatalogClient.class),null,swaps,mock(CustomPlanNotifier.class),clock);
        CustomPlanChefService chefs=new CustomPlanChefService(properties,repository,eligibility,requests,swaps,mock(CustomPlanNotifier.class),clock);
        TransactionTemplate tx=new TransactionTemplate(new DataSourceTransactionManager(db.getDataSource()));
        RequestRow request=repository.insertRequest(customer,"Asha","Madhapur",address,"WEEKLY","key-1");
        UUID late=addMeal(request.id(),1,now.minusSeconds(1));
        UUID inTime=addMeal(request.id(),2,now.plusSeconds(1));

        var refused=org.junit.jupiter.api.Assertions.assertThrows(in.craves.subscription.exception.ApiException.class,
            ()->tx.executeWithoutResult(s->chefs.accept(request.id(),late,user)));
        assertEquals("MEAL_ALREADY_ANSWERED",refused.getCode());
        assertEquals(MealStatus.WAITING_CHEF,repository.findMeal(request.id(),late).orElseThrow().status());
        tx.executeWithoutResult(s->chefs.accept(request.id(),inTime,user));
        assertEquals(MealStatus.ACCEPTED,repository.findMeal(request.id(),inTime).orElseThrow().status());

        assertEquals(1,service.settleOverdue(now));
        assertEquals(MealStatus.REJECTED,repository.findMeal(request.id(),late).orElseThrow().status());
        assertEquals(0,service.settleOverdue(now));
        assertEquals(1,events(request.id(),"MEAL_REJECTED"));
        // after the sweep the same late accept gets the same answer it got before it
        var after=org.junit.jupiter.api.Assertions.assertThrows(in.craves.subscription.exception.ApiException.class,
            ()->tx.executeWithoutResult(s->chefs.accept(request.id(),late,user)));
        assertEquals("MEAL_ALREADY_ANSWERED",after.getCode());
        assertEquals(MealStatus.ACCEPTED,repository.findMeal(request.id(),inTime).orElseThrow().status());
    }
}
