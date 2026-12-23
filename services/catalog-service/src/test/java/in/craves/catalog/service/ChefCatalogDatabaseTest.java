package in.craves.catalog.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.catalog.config.CatalogDiscoveryProperties;
import in.craves.catalog.exception.ApiException;
import in.craves.catalog.finance.CatalogFinanceEligibility;
import in.craves.catalog.security.CravesPrincipal;
import in.craves.catalog.service.MediaStorageService.StoredMedia;
import in.craves.catalog.web.ApiDtos.*;
import in.craves.catalog.web.BulkMenuAvailabilityDtos.AvailabilityChange;
import in.craves.catalog.web.BulkMenuAvailabilityDtos.BulkAvailabilityRequest;
import in.craves.catalog.web.FavoriteHomeFeedDtos.ResolveFavoriteHomeRequest;
import in.craves.catalog.web.PublicCatalogBatchDtos.ResolveMenuItemsRequest;
import in.craves.catalog.web.SavedMenuItemDtos.ResolveSavedMenuItemsRequest;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.MockMultipartFile;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** Destructive fixtures only in the dedicated disposable CI service container. */
@EnabledIfEnvironmentVariable(named="CRAVES_CATALOG_DISPOSABLE_DATABASE",matches="true")
class ChefCatalogDatabaseTest {
    JdbcTemplate jdbc; MediaStorageService media; CatalogFinanceEligibility finance; CatalogService catalog;
    NamedParameterJdbcTemplate named;
    final UUID chef=UUID.randomUUID(), kitchen=UUID.randomUUID(), dish=UUID.randomUUID(), dish2=UUID.randomUUID();
    final UUID otherChef=UUID.randomUUID(), otherKitchen=UUID.randomUUID(), otherDish=UUID.randomUUID();
    final CravesPrincipal owner=new CravesPrincipal(chef,"",Set.of("CHEF"));
    final CravesPrincipal stranger=new CravesPrincipal(otherChef,"",Set.of("CHEF"));
    final BigDecimal latitude=new BigDecimal("17.4400000"), longitude=new BigDecimal("78.3900000");
    final MockMultipartFile file=new MockMultipartFile("file","photo.png","image/png",new byte[]{1});
    final ObjectMapper json=new ObjectMapper().findAndRegisterModules();

    @BeforeEach void setup() {
        assertEquals("true",System.getenv("GITHUB_ACTIONS"),"Disposable CI only; never a local production tunnel");
        String url=System.getenv("CATALOG_TEST_JDBC_URL");
        assertEquals("jdbc:postgresql://localhost:5432/catalog_finance_test",url);
        var ds=new DriverManagerDataSource(url,"postgres",System.getenv("CATALOG_TEST_DB_PASSWORD"));
        jdbc=new JdbcTemplate(ds); jdbc.execute("DROP SCHEMA IF EXISTS catalog_schema CASCADE");
        Flyway.configure().dataSource(ds).schemas("catalog_schema").defaultSchema("catalog_schema").locations("classpath:db/migration").load().migrate();
        named=new NamedParameterJdbcTemplate(jdbc);
        media=mock(MediaStorageService.class);
        when(media.uploadKitchenImage(any(),any(),any())).thenAnswer(i->{String blob="public/kitchens/"+i.getArgument(0)+"/"+i.getArgument(1).toString().toLowerCase()+"/"+UUID.randomUUID();return new StoredMedia("media",blob,"image/png",1,"https://media.example/"+blob);});
        when(media.uploadMenuImage(any(),any(),any())).thenAnswer(i->{String blob="public/dishes/"+UUID.randomUUID();return new StoredMedia("media",blob,"image/png",1,"https://media.example/"+blob);});
        when(media.chefAvatarUrl(any())).thenAnswer(i->"https://media.example/public/chef-avatars/"+i.getArgument(0)+".jpg");
        finance=mock(CatalogFinanceEligibility.class);
        when(finance.current()).thenReturn(new CatalogFinanceEligibility.Snapshot(UUID.randomUUID(),Instant.now(),true,UUID.randomUUID(),1,UUID.randomUUID().toString().replace("-","").repeat(2),List.of(chef,otherChef)));
        catalog=new CatalogService(jdbc,media,new CatalogDiscoveryProperties(),finance);
        seed(kitchen,chef,dish,"Chef kitchen"); seedDish(kitchen,dish2);
        seed(otherKitchen,otherChef,otherDish,"Other kitchen");
    }

    void seed(UUID kitchenId,UUID identity,UUID menu,String name) {
        jdbc.update("INSERT INTO catalog_schema.kitchen_profile(id,identity_id,kitchen_name,address_line1,city,state,latitude,longitude,status) VALUES (?,?,?,'Test fixture address','Hyderabad','Telangana',?,?,'ACTIVE')",kitchenId,identity,name,latitude,longitude);
        seedDish(kitchenId,menu);
    }
    void seedDish(UUID kitchenId,UUID menu) {
        jdbc.update("INSERT INTO catalog_schema.menu_item(id,kitchen_id,item_name,category,food_type,price,is_available,status,unit_package_weight_grams,thermobox_required) VALUES (?,?,'Fixture meal','Lunch','VEG',100,true,'ACTIVE',500,false)",menu,kitchenId);
    }
    String status(UUID menu) { return jdbc.queryForObject("SELECT status FROM catalog_schema.menu_item WHERE id=?",String.class,menu); }
    KitchenProfileRequest request(String name,List<String> cuisines,List<String> areas,SocialLinks links) {
        return new KitchenProfileRequest(name,null,null,null,null,"Test fixture address",null,null,null,"Hyderabad","Telangana",null,latitude,longitude,KitchenStatus.ACTIVE,cuisines,areas,links);
    }
    static ApiException rejected(Runnable call) { return assertThrows(ApiException.class,call::run); }

    // ---- kitchen profile: PUT keeps what it does not mention ----

    @Test void oldShapePutKeepsStoredCuisinesAreasSocialLinksPhotosAndSettings() throws Exception {
        catalog.upsertMyKitchen(owner,request("Chef kitchen",List.of("North Indian","Hyderabadi"),List.of("Gachibowli","Madhapur"),new SocialLinks("https://instagram.com/chef",null,null,"https://chef.example")));
        catalog.setChefAvatar(owner,"chef-avatar-01");
        catalog.uploadKitchenPhoto(owner,KitchenPhotoKind.KITCHEN,file);
        catalog.updateKitchenSettings(owner,new KitchenSettings(true,30));
        var before=catalog.getMyKitchen(owner);
        assertEquals(List.of("North Indian","Hyderabadi"),before.cuisines());

        // exactly what craves.in and the 1.30.0 app send: none of the new fields
        var oldShape=json.readValue("{\"kitchenName\":\"Renamed kitchen\",\"addressLine1\":\"Test fixture address\",\"city\":\"Hyderabad\",\"state\":\"Telangana\",\"status\":\"ACTIVE\"}",KitchenProfileRequest.class);
        var after=catalog.upsertMyKitchen(owner,oldShape);

        assertEquals("Renamed kitchen",after.kitchenName());
        assertEquals(before.cuisines(),after.cuisines());
        assertEquals(before.serviceAreas(),after.serviceAreas());
        assertEquals(before.socialLinks(),after.socialLinks());
        assertNotNull(after.chefPhotoUrl()); assertEquals(before.chefPhotoUrl(),after.chefPhotoUrl());
        assertNotNull(after.kitchenPhotoUrl()); assertEquals(before.kitchenPhotoUrl(),after.kitchenPhotoUrl());
        assertEquals(new KitchenSettings(true,30),catalog.getKitchenSettings(owner));
        // explicit nulls are the same as absent
        var nulls=catalog.upsertMyKitchen(owner,request("Renamed again",null,null,null));
        assertEquals(before.cuisines(),nulls.cuisines()); assertEquals(before.socialLinks(),nulls.socialLinks());
    }

    @Test void aNewKitchenWithoutTheNewFieldsStartsWithEmptyValues() throws Exception {
        var newcomer=new CravesPrincipal(UUID.randomUUID(),"",Set.of("CHEF"));
        var created=catalog.upsertMyKitchen(newcomer,request("Brand new",null,null,null));
        assertEquals(List.of(),created.cuisines()); assertEquals(List.of(),created.serviceAreas());
        assertEquals(new SocialLinks(null,null,null,null),created.socialLinks());
        assertNull(created.chefPhotoUrl()); assertNull(created.kitchenPhotoUrl());
        assertEquals(new KitchenSettings(false,null),catalog.getKitchenSettings(newcomer));
    }

    @Test void newFieldsAreStoredTrimmedAndAnExplicitEmptyListOrObjectClears() {
        var saved=catalog.upsertMyKitchen(owner,request("Chef kitchen",List.of(" Biryani ","Andhra"),List.of("Kondapur"),new SocialLinks(" https://instagram.com/chef ","  ",null,null)));
        assertEquals(List.of("Biryani","Andhra"),saved.cuisines());
        assertEquals(List.of("Kondapur"),saved.serviceAreas());
        assertEquals(new SocialLinks("https://instagram.com/chef",null,null,null),saved.socialLinks());

        var cleared=catalog.upsertMyKitchen(owner,request("Chef kitchen",List.of(),null,new SocialLinks(null,null,null,null)));
        assertEquals(List.of(),cleared.cuisines());
        assertEquals(List.of("Kondapur"),cleared.serviceAreas());
        assertEquals(new SocialLinks(null,null,null,null),cleared.socialLinks());
        // the persisted row, read back through a fresh service
        var reloaded=new CatalogService(new JdbcTemplate(jdbc.getDataSource()),media,new CatalogDiscoveryProperties(),finance).getMyKitchen(owner);
        assertEquals(cleared,reloaded);
    }

    @Test void limitsAreEnforcedAtTheBoundaryAndNothingChangesWhenARequestIsRejected() {
        var ten=java.util.stream.IntStream.range(0,10).mapToObj(i->"Cuisine "+i).toList();
        var eleven=java.util.stream.IntStream.range(0,11).mapToObj(i->"Cuisine "+i).toList();
        String forty="x".repeat(40), link200="https://a.example/"+"p".repeat(200-"https://a.example/".length());
        assertEquals(10,catalog.upsertMyKitchen(owner,request("Chef kitchen",ten,null,null)).cuisines().size());
        assertEquals(List.of(forty),catalog.upsertMyKitchen(owner,request("Chef kitchen",null,List.of(forty),null)).serviceAreas());
        assertEquals(link200,catalog.upsertMyKitchen(owner,request("Chef kitchen",null,null,new SocialLinks(link200,null,null,null))).socialLinks().instagram());
        var good=catalog.getMyKitchen(owner);

        for (var bad:List.<KitchenProfileRequest>of(
            request("Changed",eleven,null,null),
            request("Changed",null,eleven,null),
            request("Changed",List.of("x".repeat(41)),null,null),
            request("Changed",null,List.of("   "),null),
            request("Changed",Arrays.asList("ok",null),null,null),
            request("Changed",null,null,new SocialLinks("http://instagram.com/chef",null,null,null)),
            request("Changed",null,null,new SocialLinks(null,"javascript:alert(1)",null,null)),
            request("Changed",null,null,new SocialLinks(null,null,"https://",null)),
            request("Changed",null,null,new SocialLinks(null,null,null,"https://exa mple.com")),
            request("Changed",null,null,new SocialLinks(null,null,null,link200+"p")))) {
            var ex=rejected(()->catalog.upsertMyKitchen(owner,bad));
            assertEquals(400,ex.getStatus()); assertNotNull(ex.getCode());
        }
        assertEquals(good,catalog.getMyKitchen(owner));
    }

    // ---- kitchen photos ----

    @Test void uploadsFillSlotsInOrderThenLock() {
        var first=catalog.uploadKitchenPhoto(owner,KitchenPhotoKind.KITCHEN,file);
        verify(media).uploadKitchenImage(kitchen,KitchenPhotoKind.KITCHEN,file);
        assertTrue(first.kitchenPhotoUrl().startsWith("https://media.example/public/kitchens/"+kitchen+"/kitchen/"));
        assertEquals(List.of(first.kitchenPhotoUrl()),first.kitchenPhotoUrls());
        assertNull(first.chefPhotoUrl());

        var withFace=catalog.setChefAvatar(owner,"chef-avatar-01");
        assertEquals(first.kitchenPhotoUrls(),withFace.kitchenPhotoUrls());

        var second=catalog.uploadKitchenPhoto(owner,KitchenPhotoKind.KITCHEN,file);
        assertEquals(first.kitchenPhotoUrl(),second.kitchenPhotoUrl());
        assertEquals(2,second.kitchenPhotoUrls().size());
        assertEquals(first.kitchenPhotoUrl(),second.kitchenPhotoUrls().get(0));

        var full=rejected(()->catalog.uploadKitchenPhoto(owner,KitchenPhotoKind.KITCHEN,file));
        assertEquals("KITCHEN_PHOTOS_LOCKED",full.getCode()); assertEquals(409,full.getStatus());
        assertEquals("KITCHEN_PHOTOS_LOCKED",rejected(()->catalog.deleteKitchenPhoto(owner,KitchenPhotoKind.KITCHEN)).getCode());
        verify(media,times(2)).uploadKitchenImage(any(),any(),any()); // the locked upload stored nothing
        verify(media,never()).deleteByPublicUrl(second.kitchenPhotoUrls().get(1));
        assertEquals(second.kitchenPhotoUrls(),catalog.getMyKitchen(owner).kitchenPhotoUrls());
        assertTrue(catalog.getMyKitchen(stranger).kitchenPhotoUrls().isEmpty()); // other chef's kitchen untouched
    }

    @Test void clearSlotEmptiesItAndDeletesBlobAfterCommit() {
        catalog.uploadKitchenPhoto(owner,KitchenPhotoKind.KITCHEN,file);
        var full=catalog.uploadKitchenPhoto(owner,KitchenPhotoKind.KITCHEN,file);
        String slot1=full.kitchenPhotoUrls().get(0), slot2=full.kitchenPhotoUrls().get(1);

        catalog.clearKitchenPhotoSlot(kitchen,1);
        verify(media).deleteByPublicUrl(slot1);
        var cleared=catalog.getMyKitchen(owner);
        assertNull(cleared.kitchenPhotoUrl()); assertEquals(List.of(slot2),cleared.kitchenPhotoUrls());

        var refilled=catalog.uploadKitchenPhoto(owner,KitchenPhotoKind.KITCHEN,file); // the chef adds a new photo into slot 1
        assertEquals(2,refilled.kitchenPhotoUrls().size()); assertEquals(slot2,refilled.kitchenPhotoUrls().get(1));
        catalog.clearKitchenPhotoSlot(kitchen,2); catalog.clearKitchenPhotoSlot(kitchen,2); // clearing an empty slot is fine
        verify(media).deleteByPublicUrl(slot2);
        assertEquals(List.of(refilled.kitchenPhotoUrl()),catalog.getMyKitchen(owner).kitchenPhotoUrls());
    }

    @Test void newKitchenImportsRegistrationPhotosOnceAndRegistrationWins() {
        var client=mock(UserChefKitchenPhotoClient.class);
        when(client.fetch(chef,1)).thenReturn(java.util.Optional.of(new UserChefKitchenPhotoClient.Photo(new byte[]{1},"image/png")));
        when(client.fetch(chef,2)).thenReturn(java.util.Optional.of(new UserChefKitchenPhotoClient.Photo(new byte[]{2},"image/jpeg")));
        when(media.storeKitchenImage(any(),anyString(),any(),anyString())).thenAnswer(i->{
            String blob="public/kitchens/"+i.getArgument(0)+"/kitchen/"+i.getArgument(1);
            return new StoredMedia("media",blob,i.getArgument(3),1,"https://media.example/"+blob);
        });
        String chefUpload=catalog.uploadKitchenPhoto(owner,KitchenPhotoKind.KITCHEN,file).kitchenPhotoUrl();
        var importer=new KitchenPhotoImporter(jdbc,
            new org.springframework.transaction.support.TransactionTemplate(new org.springframework.jdbc.datasource.DataSourceTransactionManager(jdbc.getDataSource())),
            media,client,mock(DiscoveryCacheService.class));

        assertTrue(importer.importKitchen(kitchen));
        assertEquals(List.of("https://media.example/public/kitchens/"+kitchen+"/kitchen/registration-1.png",
            "https://media.example/public/kitchens/"+kitchen+"/kitchen/registration-2.jpg"),catalog.getMyKitchen(owner).kitchenPhotoUrls());
        verify(media).deleteByPublicUrl(chefUpload);

        assertFalse(importer.importKitchen(kitchen)); // once per kitchen
        verify(client,times(2)).fetch(any(),anyInt());
        var backfill=importer.backfill(); // only the other kitchen is left; its chef has no approved photos
        assertEquals(1,backfill.checked()); assertEquals(0,backfill.imported()); assertEquals(0,backfill.failed());
        assertEquals(0,importer.backfill().checked());
        assertTrue(catalog.getMyKitchen(stranger).kitchenPhotoUrls().isEmpty());
    }

    @Test void chefFaceCanStillBeRemoved() {
        catalog.setChefAvatar(owner,"chef-avatar-01");
        assertNull(catalog.deleteKitchenPhoto(owner,KitchenPhotoKind.CHEF).chefPhotoUrl());
    }

    @Test void photoRoutesAreChefOnlyAndNeedAKitchen() {
        assertEquals("CHEF_ROLE_REQUIRED",rejected(()->catalog.uploadKitchenPhoto(new CravesPrincipal(chef,"",Set.of("CUSTOMER")),KitchenPhotoKind.KITCHEN,file)).getCode());
        assertEquals("CHEF_ROLE_REQUIRED",rejected(()->catalog.deleteKitchenPhoto(new CravesPrincipal(chef,"",Set.of("CUSTOMER")),KitchenPhotoKind.CHEF)).getCode());
        var newcomer=new CravesPrincipal(UUID.randomUUID(),"",Set.of("CHEF"));
        assertEquals("KITCHEN_PROFILE_REQUIRED",rejected(()->catalog.uploadKitchenPhoto(newcomer,KitchenPhotoKind.KITCHEN,file)).getCode());
        verify(media,never()).uploadKitchenImage(any(),any(),any());
    }

    @Test void aChefPicksASharedFaceAndCanSwitchIt() {
        assertEquals("https://media.example/public/chef-avatars/chef-avatar-04.jpg",catalog.setChefAvatar(owner,"chef-avatar-04").chefPhotoUrl());
        assertEquals("https://media.example/public/chef-avatars/chef-avatar-17.jpg",catalog.setChefAvatar(owner,"chef-avatar-17").chefPhotoUrl());
        verify(media).deleteByPublicUrl("https://media.example/public/chef-avatars/chef-avatar-04.jpg"); // MediaStorageService ignores shared faces
        assertNull(catalog.getMyKitchen(stranger).chefPhotoUrl());
    }

    /** The nearby list needs PostGIS, so it only runs in the CI service container. */
    @Test void bothCustomerKitchenListsCarryTheChefPicture() {
        String face="https://media.example/public/chef-avatars/chef-avatar-04.jpg";
        catalog.setChefAvatar(owner,"chef-avatar-04");
        var nearbyFaces=new HashMap<UUID,String>(); var cityFaces=new HashMap<UUID,String>(); var distanceFaces=new HashMap<UUID,String>();
        new NearbyDiscoveryService(jdbc,new CatalogDiscoveryProperties(),finance).discoverKitchens(latitude,longitude,1000,0,10).kitchens().forEach(k->nearbyFaces.put(k.id(),k.chefPhotoUrl()));
        catalog.discoverKitchens(null,null,"Hyderabad",null,null).kitchens().forEach(k->cityFaces.put(k.id(),k.chefPhotoUrl()));
        catalog.discoverKitchens(latitude,longitude,"Hyderabad",null,null).kitchens().forEach(k->distanceFaces.put(k.id(),k.chefPhotoUrl()));
        for (var faces : List.of(nearbyFaces,cityFaces,distanceFaces)) {
            assertEquals(face,faces.get(kitchen));
            assertTrue(faces.containsKey(otherKitchen)); assertNull(faces.get(otherKitchen)); // a chef who has not picked a face has none
        }
    }

    @Test void unknownFacesRoleAndKitchenAreChecked() {
        assertEquals("CHEF_AVATAR_UNKNOWN",rejected(()->catalog.setChefAvatar(owner,"chef-avatar-19")).getCode());
        assertEquals("CHEF_AVATAR_UNKNOWN",rejected(()->catalog.setChefAvatar(owner,"../kitchens/x")).getCode());
        assertNull(catalog.getMyKitchen(owner).chefPhotoUrl());
        assertEquals("CHEF_ROLE_REQUIRED",rejected(()->catalog.setChefAvatar(new CravesPrincipal(chef,"",Set.of("CUSTOMER")),"chef-avatar-01")).getCode());
        assertEquals("KITCHEN_PROFILE_REQUIRED",rejected(()->catalog.setChefAvatar(new CravesPrincipal(UUID.randomUUID(),"",Set.of("CHEF")),"chef-avatar-01")).getCode());
    }

    @Test void realChefPhotosAreRefused() {
        assertEquals("CHEF_PHOTO_UPLOAD_DISABLED",rejected(()->catalog.uploadKitchenPhoto(owner,KitchenPhotoKind.CHEF,file)).getCode());
        verify(media,never()).uploadKitchenImage(any(),eq(KitchenPhotoKind.CHEF),any());
    }

    // ---- chef settings ----

    @Test void settingsRoundTripAndAreValidated() {
        assertEquals(new KitchenSettings(false,null),catalog.getKitchenSettings(owner));
        assertEquals(new KitchenSettings(true,25),catalog.updateKitchenSettings(owner,new KitchenSettings(true,25)));
        assertEquals(new KitchenSettings(true,25),catalog.getKitchenSettings(owner));
        assertEquals(new KitchenSettings(true,5),catalog.updateKitchenSettings(owner,new KitchenSettings(true,5)));
        assertEquals(new KitchenSettings(true,120),catalog.updateKitchenSettings(owner,new KitchenSettings(true,120)));
        for (var bad:List.of(new KitchenSettings(true,4),new KitchenSettings(true,121),new KitchenSettings(true,0),new KitchenSettings(true,-30),new KitchenSettings(null,30))) {
            var ex=rejected(()->catalog.updateKitchenSettings(owner,bad));
            assertEquals(400,ex.getStatus());
        }
        assertEquals(new KitchenSettings(true,120),catalog.getKitchenSettings(owner));
        assertEquals(new KitchenSettings(false,null),catalog.updateKitchenSettings(owner,new KitchenSettings(false,null)));
        assertEquals(new KitchenSettings(false,null),catalog.getKitchenSettings(stranger));
        assertEquals("CHEF_ROLE_REQUIRED",rejected(()->catalog.getKitchenSettings(new CravesPrincipal(chef,"",Set.of("CUSTOMER")))).getCode());
    }

    @Test void updatingSettingsBumpsUpdatedAtLikeEveryOtherKitchenWrite() {
        jdbc.update("UPDATE catalog_schema.kitchen_profile SET updated_at=now()-interval '1 day' WHERE id=?",kitchen);
        var before=jdbc.queryForObject("SELECT updated_at FROM catalog_schema.kitchen_profile WHERE id=?",java.sql.Timestamp.class,kitchen);
        catalog.updateKitchenSettings(owner,new KitchenSettings(true,20));
        var after=jdbc.queryForObject("SELECT updated_at FROM catalog_schema.kitchen_profile WHERE id=?",java.sql.Timestamp.class,kitchen);
        assertTrue(after.after(before),"updated_at must move forward: "+before+" -> "+after);
    }

    @Test void theInternalKitchenReadExposesSettingsForOrderServiceButThePublicReadDoesNot() throws Exception {
        catalog.upsertMyKitchen(owner,request("Chef kitchen",List.of("Andhra"),List.of("Kondapur"),null));
        catalog.uploadKitchenPhoto(owner,KitchenPhotoKind.KITCHEN,file);
        catalog.updateKitchenSettings(owner,new KitchenSettings(true,45));

        var internal=json.readTree(json.writeValueAsString(catalog.getInternalKitchen(kitchen)));
        assertTrue(internal.get("autoAcceptOrders").asBoolean());
        assertEquals(45,internal.get("defaultPrepMinutes").asInt());
        assertEquals(chef.toString(),internal.get("identityId").asText()); // existing fields unchanged

        var publicRead=catalog.getPublicKitchen(kitchen);
        var publicJson=json.readTree(json.writeValueAsString(publicRead));
        assertFalse(publicJson.has("autoAcceptOrders")); assertFalse(publicJson.has("defaultPrepMinutes"));
        assertEquals("Andhra",publicJson.get("cuisines").get(0).asText());
        assertEquals(publicRead.kitchenPhotoUrl(),publicJson.get("kitchenPhotoUrl").asText());
    }

    // ---- dish archive ----

    @Test void archivingADishHidesItFromEveryCustomerAndChefListButKeepsItsPhotos() {
        catalog.uploadMenuItemImage(owner,dish,file,true); catalog.uploadMenuItemImage(owner,dish,file,false);
        var batch=new PublicMenuBatchResolveService(named,finance);
        var saved=new SavedMenuItemReadService(named,finance);
        var favorites=new FavoriteHomeFeedService(named,finance);
        assertEquals(2,catalog.listMyMenuItems(owner).size());
        assertEquals(2,catalog.getPublicMenuItems(kitchen).size());
        assertEquals(2,favorites.resolve(new ResolveFavoriteHomeRequest(null,List.of(kitchen))).items().getFirst().activeAvailableDishCount());

        catalog.archiveMenuItem(owner,dish);

        assertEquals("ARCHIVED",status(dish));
        assertFalse(jdbc.queryForObject("SELECT is_available FROM catalog_schema.menu_item WHERE id=?",Boolean.class,dish));
        assertEquals(List.of(dish2),catalog.listMyMenuItems(owner).stream().map(MenuItemResponse::id).toList());
        assertEquals(List.of(dish2),catalog.getPublicMenuItems(kitchen).stream().map(MenuItemResponse::id).toList());
        assertEquals("MENU_ITEM_NOT_FOUND",rejected(()->catalog.getPublicMenuItem(dish)).getCode()); // the read a checkout makes
        assertEquals(404,rejected(()->catalog.getPublicMenuItem(dish)).getStatus());
        assertEquals(List.of(dish2),batch.resolve(new ResolveMenuItemsRequest(List.of(dish,dish2))).stream().map(m->m.id()).toList());
        assertTrue(batch.resolve(new ResolveMenuItemsRequest(List.of(dish))).isEmpty());
        var savedRows=saved.resolve(new ResolveSavedMenuItemsRequest(List.of(dish,dish2))).items();
        assertFalse(savedRows.get(0).found()); assertNull(savedRows.get(0).itemName()); assertTrue(savedRows.get(1).found());
        var card=favorites.resolve(new ResolveFavoriteHomeRequest(null,List.of(kitchen))).items().getFirst();
        assertEquals(1,card.activeAvailableDishCount());
        assertEquals(List.of(dish2),card.menuPreview().stream().map(p->p.menuItemId()).toList());

        assertEquals(2,jdbc.queryForObject("SELECT count(*) FROM catalog_schema.menu_item_image WHERE menu_item_id=?",Integer.class,dish));
        verify(media,never()).deleteQuietly(anyString());

        catalog.archiveMenuItem(owner,dish2);
        assertTrue(catalog.discoverKitchens(null,null,"Hyderabad",null,null).kitchens().stream().noneMatch(k->k.id().equals(kitchen)));
        assertTrue(catalog.listMyMenuItems(owner).isEmpty());
    }

    @Test void anArchivedDishCannotBeEditedReopenedPhotographedOrBroughtBack() {
        catalog.archiveMenuItem(owner,dish);
        var revive=new MenuItemRequest("Revived","d","Lunch",FoodType.VEG,new BigDecimal("120.00"),"INR",1,30,SpiceLevel.MILD,500,false,true,MenuItemStatus.ACTIVE);
        assertEquals(404,rejected(()->catalog.updateMenuItem(owner,dish,revive)).getStatus());
        assertEquals(404,rejected(()->catalog.updateAvailability(owner,dish,new AvailabilityRequest(true,"again"))).getStatus());
        assertEquals(404,rejected(()->catalog.uploadMenuItemImage(owner,dish,file,false)).getStatus());
        var bulk=new BulkMenuAvailabilityService(named,finance);
        assertEquals(404,rejected(()->bulk.update(owner,new BulkAvailabilityRequest(List.of(new AvailabilityChange(dish,true,null))))).getStatus());
        assertEquals("ARCHIVED",status(dish));
        catalog.archiveMenuItem(owner,dish); // archiving twice is harmless
        assertEquals("ARCHIVED",status(dish));
    }

    @Test void archiveIsChefOnlyAndOnlyForTheChefsOwnDishes() {
        assertEquals("MENU_ITEM_NOT_FOUND",rejected(()->catalog.archiveMenuItem(stranger,dish)).getCode());
        assertEquals(404,rejected(()->catalog.archiveMenuItem(stranger,dish)).getStatus());
        assertEquals(404,rejected(()->catalog.archiveMenuItem(owner,otherDish)).getStatus());
        assertEquals(404,rejected(()->catalog.archiveMenuItem(owner,UUID.randomUUID())).getStatus());
        assertEquals("CHEF_ROLE_REQUIRED",rejected(()->catalog.archiveMenuItem(new CravesPrincipal(chef,"",Set.of("CUSTOMER")),dish)).getCode());
        var noKitchen=new CravesPrincipal(UUID.randomUUID(),"",Set.of("CHEF"));
        assertEquals("KITCHEN_PROFILE_REQUIRED",rejected(()->catalog.archiveMenuItem(noKitchen,dish)).getCode());
        assertEquals("ACTIVE",status(dish)); assertEquals("ACTIVE",status(otherDish));
        assertEquals(1,catalog.listMyMenuItems(stranger).size());
    }

    @Test void archivedIsNotAStatusAChefCanSetThroughCreateOrUpdate() {
        var archived=new MenuItemRequest("Sneaky","d","Lunch",FoodType.VEG,new BigDecimal("120.00"),"INR",1,30,SpiceLevel.MILD,500,false,true,MenuItemStatus.ARCHIVED);
        assertEquals(400,rejected(()->catalog.createMenuItem(owner,archived)).getStatus());
        assertEquals(400,rejected(()->catalog.updateMenuItem(owner,dish,archived)).getStatus());
        assertEquals("ACTIVE",status(dish));
        assertEquals(2,catalog.listMyMenuItems(owner).size());
    }

    /** Needs PostGIS (migration V3), so it only runs in the CI service container. */
    @Test void theSearchIndexFeedListsEveryDishOnSaleByIdAndNearbyCanBeAskedForGivenDishes() {
        var nearby=new NearbyDiscoveryService(jdbc,new CatalogDiscoveryProperties(),finance);
        var all=nearby.listSellableMenuItems(null);
        assertEquals(Set.of(dish,dish2,otherDish),new HashSet<>(all.stream().map(m->m.id()).toList()));
        assertEquals(0,latitude.compareTo(all.getFirst().kitchenLatitude())); assertEquals(0,longitude.compareTo(all.getFirst().kitchenLongitude()));
        assertEquals(all.subList(1,3),nearby.listSellableMenuItems(all.getFirst().id()));
        assertTrue(nearby.listSellableMenuItems(all.getLast().id()).isEmpty());
        var asked=new DiscoveryCriteria(null,null,null,null,null,null,null,List.of(dish2,UUID.randomUUID()));
        assertEquals(List.of(dish2),nearby.discoverMenuItems(latitude,longitude,1000,asked,null,0,10).menuItems().stream().map(m->m.id()).toList());
        catalog.archiveMenuItem(owner,dish); catalog.updateAvailability(owner,dish2,new AvailabilityRequest(false,"sold out"));
        assertEquals(List.of(otherDish),nearby.listSellableMenuItems(null).stream().map(m->m.id()).toList());
        assertTrue(nearby.discoverMenuItems(latitude,longitude,1000,asked,null,0,10).menuItems().isEmpty());
    }

    /** Needs PostGIS (the nearby queries use geography), so it only runs in the CI service container. */
    @Test void nearbyDiscoveryNeverReturnsAnArchivedDish() {
        var nearby=new NearbyDiscoveryService(jdbc,new CatalogDiscoveryProperties(),finance);
        catalog.archiveMenuItem(owner,dish);
        var meals=nearby.discoverMenuItems(latitude,longitude,1000,0,10).menuItems().stream().map(m->m.id()).toList();
        assertTrue(meals.contains(dish2)); assertFalse(meals.contains(dish));
        assertEquals(1,nearby.discoverKitchens(latitude,longitude,1000,0,10).kitchens().stream().filter(k->k.id().equals(kitchen)).findFirst().orElseThrow().activeMenuItemCount());
        catalog.archiveMenuItem(owner,dish2);
        assertTrue(nearby.discoverKitchens(latitude,longitude,1000,0,10).kitchens().stream().noneMatch(k->k.id().equals(kitchen)));
        assertTrue(nearby.discoverMenuItems(latitude,longitude,1000,0,10).menuItems().stream().noneMatch(m->m.kitchenId().equals(kitchen)));
    }
}
