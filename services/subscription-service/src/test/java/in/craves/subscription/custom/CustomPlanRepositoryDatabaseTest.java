package in.craves.subscription.custom;

import static org.junit.jupiter.api.Assertions.*;

import in.craves.subscription.custom.CustomPlanModels.MealRow;
import in.craves.subscription.custom.CustomPlanModels.MealStatus;
import in.craves.subscription.custom.CustomPlanModels.NewMeal;
import in.craves.subscription.custom.CustomPlanModels.RequestRow;
import in.craves.subscription.custom.CustomPlanModels.RequestStatus;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.parallel.ResourceLock;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/** SQL behind custom meal plan requests: one open request, conditional moves, one open suggestion per meal. */
@EnabledIfEnvironmentVariable(named="SUBSCRIPTION_TEST_JDBC_URL",matches=".+")
@ResourceLock("disposable-subscription-migration-schema")
class CustomPlanRepositoryDatabaseTest {
    JdbcTemplate db;CustomPlanRepository repository;
    UUID customer=UUID.randomUUID(),address=UUID.randomUUID(),chef=UUID.randomUUID(),kitchen=UUID.randomUUID();
    Instant now=Instant.parse("2026-12-01T10:00:00Z");

    @BeforeEach void setup() {
        assertEquals("true",System.getenv("CRAVES_DISPOSABLE_TEST_DATABASE"));
        String url=System.getenv("SUBSCRIPTION_TEST_JDBC_URL");assertTrue(url.matches("jdbc:postgresql://localhost:[0-9]+/subscription_schema_test"));
        var ds=new DriverManagerDataSource(url,System.getenv("SUBSCRIPTION_TEST_DB_USER"),System.getenv("SUBSCRIPTION_TEST_DB_PASSWORD"));
        db=new JdbcTemplate(ds);
        assertEquals("subscription_schema_test",db.queryForObject("SELECT current_database()",String.class));
        db.execute("DROP SCHEMA IF EXISTS subscription_schema CASCADE");db.execute("DROP TABLE IF EXISTS public.subscription_service_flyway_schema_history");
        Flyway.configure().dataSource(ds).defaultSchema("public").table("subscription_service_flyway_schema_history").locations("classpath:db/migration").load().migrate();
        repository=new CustomPlanRepository(db);
    }

    RequestRow request() {return repository.insertRequest(customer,"Asha","Madhapur",address,"WEEKLY","key-1");}
    NewMeal meal(int day,String slot) {return new NewMeal(day,slot,chef,kitchen,"Asha Kitchen",UUID.randomUUID(),"Dal rice",2,new BigDecimal("85.50"));}
    UUID addMeal(UUID request,int day,String slot,Instant answerBy) {return repository.insertMeal(request,meal(day,slot),answerBy,false,null);}

    @Test void insertedRequestAndMealsReadBack() {
        RequestRow request=request();
        assertEquals(RequestStatus.WAITING,request.status());
        addMeal(request.id(),2,"LUNCH",now);addMeal(request.id(),1,"DINNER",now);
        List<MealRow> meals=repository.liveMeals(request.id());
        assertEquals(2,meals.size());
        assertEquals(1,meals.get(0).isoDayOfWeek());
        assertTrue(meals.stream().allMatch(m->m.status()==MealStatus.WAITING_CHEF));
        assertEquals(new BigDecimal("85.50"),meals.get(0).unitPrice());
        assertEquals(now,meals.get(0).answerBy());
    }

    @Test void mealsOfOneDayReadBackInMealOrder() {
        RequestRow request=request();
        addMeal(request.id(),1,"DINNER",now);addMeal(request.id(),1,"BREAKFAST",now);addMeal(request.id(),1,"LUNCH",now);
        assertEquals(List.of("BREAKFAST","LUNCH","DINNER"),repository.liveMeals(request.id()).stream().map(MealRow::mealSlotCode).toList());
    }

    @Test void moveMealOnlyFromTheExpectedStatus() {
        UUID mealId=addMeal(request().id(),1,"LUNCH",now);
        assertTrue(repository.moveMeal(mealId,MealStatus.WAITING_CHEF,MealStatus.ACCEPTED,null));
        assertFalse(repository.moveMeal(mealId,MealStatus.WAITING_CHEF,MealStatus.ACCEPTED,null));
    }

    @Test void replacedMealIsNotLive() {
        RequestRow request=request();
        UUID mealId=addMeal(request.id(),1,"LUNCH",now);
        assertTrue(repository.moveMeal(mealId,MealStatus.WAITING_CHEF,MealStatus.REJECTED,now));
        assertTrue(repository.moveMeal(mealId,MealStatus.REJECTED,MealStatus.REPLACED,null));
        assertTrue(repository.liveMeals(request.id()).isEmpty());
        assertTrue(repository.findMeal(request.id(),mealId).isPresent());
    }

    @Test void onlyOneOpenSuggestionPerMeal() {
        UUID mealId=addMeal(request().id(),1,"LUNCH",now);
        repository.insertSuggestion(mealId,null,null,null,2,"LUNCH",null,"later?");
        assertThrows(DuplicateKeyException.class,()->repository.insertSuggestion(mealId,null,null,null,3,"LUNCH",null,null));
    }

    @Test void openSuggestionSetCoversAskerAndSwapTarget() {
        RequestRow request=request();
        UUID a=addMeal(request.id(),1,"LUNCH",now),b=addMeal(request.id(),2,"LUNCH",now),c=addMeal(request.id(),3,"LUNCH",now);
        repository.insertSuggestion(a,null,null,null,2,"LUNCH",b,null);
        assertEquals(Set.of(a,b),repository.mealsInAnOpenSuggestion(request.id()));
        assertFalse(repository.mealsInAnOpenSuggestion(request.id()).contains(c));
        assertTrue(repository.openSwapTargeting(b).isPresent());
        assertTrue(repository.openSuggestionForMeal(a).isPresent());
    }

    @Test void suggestionIsFoundOnlyWithinItsRequestAndWaitingMealDeadlineCanMove() {
        RequestRow request=request();
        UUID a=addMeal(request.id(),1,"LUNCH",now),b=addMeal(request.id(),2,"LUNCH",now);
        UUID swap=repository.insertSuggestion(a,null,null,null,2,"LUNCH",b,null);
        repository.moveSuggestion(swap,"WAITING_CUSTOMER","DECLINED");
        assertEquals("DECLINED",repository.findSuggestion(request.id(),swap).orElseThrow().status());
        assertEquals(b,repository.findSuggestion(request.id(),swap).orElseThrow().swapWithMealId());
        assertTrue(repository.findSuggestion(UUID.randomUUID(),swap).isEmpty());
        assertTrue(repository.moveMeal(b,MealStatus.WAITING_CHEF,MealStatus.WAITING_CHEF,now.plusSeconds(60)));
        assertEquals(now.plusSeconds(60),repository.findMeal(request.id(),b).orElseThrow().answerBy());
    }

    @Test void closingExpiresOpenSuggestions() {
        RequestRow request=request();
        UUID mealId=addMeal(request.id(),1,"LUNCH",now);
        UUID suggestion=repository.insertSuggestion(mealId,null,null,null,2,"LUNCH",null,null);
        assertTrue(repository.closeRequest(request.id(),RequestStatus.REJECTED,"CHEF_REJECTED"));
        assertEquals("EXPIRED",db.queryForObject("SELECT status FROM subscription_schema.plan_request_suggestion WHERE id=?",String.class,suggestion));
        assertFalse(repository.closeRequest(request.id(),RequestStatus.REJECTED,"CHEF_REJECTED"));
        assertEquals("CHEF_REJECTED",repository.findRequest(request.id()).orElseThrow().closeReason());
    }

    @Test void overdueListsOnlyWaitingMealsOfOpenRequests() {
        RequestRow open=request();
        UUID late=addMeal(open.id(),1,"LUNCH",now.minusSeconds(60));
        UUID accepted=addMeal(open.id(),2,"LUNCH",now.minusSeconds(60));
        repository.moveMeal(accepted,MealStatus.WAITING_CHEF,MealStatus.ACCEPTED,null);
        addMeal(open.id(),3,"LUNCH",now.plusSeconds(60));
        RequestRow other=repository.insertRequest(UUID.randomUUID(),"Ravi",null,address,"WEEKLY","key-2");
        addMeal(other.id(),1,"LUNCH",now.minusSeconds(60));
        repository.closeRequest(other.id(),RequestStatus.CANCELLED,"CUSTOMER_CANCELLED");
        assertEquals(List.of(late),repository.overdueMeals(now,10).stream().map(MealRow::id).toList());
    }

    @Test void enrollmentKeyFindsTheSameRequest() {
        RequestRow request=request();
        assertEquals(request,repository.findByEnrollmentKey(customer,"key-1").orElseThrow());
        assertTrue(repository.findByEnrollmentKey(customer,"other").isEmpty());
        assertThrows(DuplicateKeyException.class,()->repository.insertRequest(customer,"Asha",null,address,"WEEKLY","key-3"));
    }

    @Test void readyToPayEventsAndChefLookups() {
        RequestRow request=request();
        addMeal(request.id(),1,"LUNCH",now);
        repository.recordEvent(request.id(),null,customer,"CUSTOMER","SENT",null);
        repository.recordEvent(request.id(),null,null,"SYSTEM","TICK","{\"a\":1}");
        assertEquals(List.of(request.id()),repository.requestIdsForChef(chef,10));
        assertEquals(List.of(chef),repository.chefsOf(request.id()));
        assertTrue(repository.markReadyToPay(request.id(),now.minusSeconds(1)));
        assertFalse(repository.markReadyToPay(request.id(),now));
        assertEquals(List.of(request.id()),repository.overduePayments(now,10));
    }

    @Test void applyDishAndApplySlotChangeTheStoredMeal() {
        RequestRow request=request();
        UUID mealId=addMeal(request.id(),1,"LUNCH",now);
        UUID dish=UUID.randomUUID();
        repository.applyDish(mealId,dish,"Veg Biryani",new BigDecimal("190.00"));
        repository.applySlot(mealId,4,"DINNER");
        MealRow meal=repository.findMeal(request.id(),mealId).orElseThrow();
        assertEquals(dish,meal.menuItemId());assertEquals("Veg Biryani",meal.itemName());assertEquals(new BigDecimal("190.00"),meal.unitPrice());
        assertEquals(4,meal.isoDayOfWeek());assertEquals("DINNER",meal.mealSlotCode());
    }

    @Test void markSuggestionUsedIsStored() {
        RequestRow request=request();
        UUID mealId=addMeal(request.id(),1,"LUNCH",now);
        assertFalse(repository.findMeal(request.id(),mealId).orElseThrow().suggestionUsed());
        repository.markSuggestionUsed(mealId);
        assertTrue(repository.findMeal(request.id(),mealId).orElseThrow().suggestionUsed());
    }

    @Test void moveSuggestionOnlyFromTheExpectedStatus() {
        UUID mealId=addMeal(request().id(),1,"LUNCH",now);
        UUID suggestion=repository.insertSuggestion(mealId,null,null,null,2,"LUNCH",null,null);
        assertTrue(repository.moveSuggestion(suggestion,"WAITING_CUSTOMER","ACCEPTED"));
        assertEquals("ACCEPTED",db.queryForObject("SELECT status FROM subscription_schema.plan_request_suggestion WHERE id=?",String.class,suggestion));
        assertFalse(repository.moveSuggestion(suggestion,"WAITING_CUSTOMER","ACCEPTED"));
    }
}
