package in.craves.userchef.email;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import in.craves.userchef.exception.ApiException;
import in.craves.userchef.security.CurrentUser;
import in.craves.userchef.service.AuthInternalClient;
import in.craves.userchef.service.BlobDocumentStorageService;
import in.craves.userchef.service.ChefApplicationService;
import in.craves.userchef.service.CustomerProfileService;
import in.craves.userchef.service.NotificationInternalClient;
import in.craves.userchef.web.ApiDtos;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

@EnabledIfEnvironmentVariable(named="EMAIL_TEST_DB_URL",matches=".+")
class AuthEmailProjectionDbTest {
    DriverManagerDataSource data;JdbcTemplate jdbc;TransactionTemplate tx;AuthEmailProjectionService projection;AuthInternalClient auth;
    CustomerProfileService profiles;ChefApplicationService chefs;NotificationInternalClient notifications;
    BlobDocumentStorageService storage;
    final Instant verifiedAt=Instant.now().minusSeconds(30).truncatedTo(ChronoUnit.MICROS);
    @BeforeEach void disposableDatabaseOnly() {
        String url=System.getenv("EMAIL_TEST_DB_URL");
        assertTrue("true".equals(System.getenv("GITHUB_ACTIONS")) || "true".equalsIgnoreCase(System.getenv("TF_BUILD")),"Destructive suite must run in disposable CI");
        assertEquals("true",System.getenv("EMAIL_TEST_DISPOSABLE"));
        assertTrue(url.matches("jdbc:postgresql://(?:localhost|127\\.0\\.0\\.1):[0-9]+/craves_email_test"));
        var admin=new JdbcTemplate(new DriverManagerDataSource(url,System.getenv("EMAIL_TEST_DB_USER"),System.getenv("EMAIL_TEST_DB_PASSWORD")));
        admin.execute("CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public");
        resetPublicExplorerFixture(admin);
        admin.execute("DROP SCHEMA IF EXISTS email_userchef_test CASCADE");admin.execute("CREATE SCHEMA email_userchef_test");
        data=new DriverManagerDataSource(url+"?currentSchema=email_userchef_test,public",System.getenv("EMAIL_TEST_DB_USER"),System.getenv("EMAIL_TEST_DB_PASSWORD"));jdbc=new JdbcTemplate(data);
        flyway(null).migrate();tx=new TransactionTemplate(new DataSourceTransactionManager(data));projection=new AuthEmailProjectionService(jdbc);
        auth=mock(AuthInternalClient.class);notifications=mock(NotificationInternalClient.class);profiles=new CustomerProfileService(jdbc,auth,projection);
        storage=mock(BlobDocumentStorageService.class);
        chefs=new ChefApplicationService(jdbc,storage,auth,notifications,projection);
    }
    Flyway flyway(String target) {
        var config=Flyway.configure().dataSource(data).schemas("email_userchef_test").defaultSchema("email_userchef_test").locations("classpath:db/migration");
        if(target!=null)config.target(target);return config.load();
    }
    @Test void cleanUpgradeReplayDoNotInventVerificationFromLegacyProfile() {
        flyway(null).validate();assertEquals(0,flyway(null).migrate().migrationsExecuted);
        resetPublicExplorerFixture(jdbc);
        jdbc.execute("DROP SCHEMA email_userchef_test CASCADE");jdbc.execute("CREATE SCHEMA email_userchef_test");assertEquals(10,flyway("10").migrate().migrationsExecuted);
        UUID id=UUID.randomUUID();insertProfile(id,"legacy-unverified@example.test");assertEquals(17,flyway(null).migrate().migrationsExecuted);flyway(null).validate();
        assertEquals(0,flyway(null).migrate().migrationsExecuted);assertEquals(0,jdbc.queryForObject("SELECT count(*) FROM auth_email_projection",Integer.class));
        assertEquals("legacy-unverified@example.test",profiles.getProfile(user(id)).email());
        // V11, V11.1, V12, V13 and the additive V14, V15, V16, V17, V18, V19, V20, V21, V22, V23, V24, V25 and V26 must upgrade and replay safely.
        assertEquals(27,jdbc.queryForObject("SELECT count(*) FROM flyway_schema_history WHERE success AND version IS NOT NULL",Integer.class));
        assertNotNull(jdbc.queryForObject("SELECT to_regclass('email_userchef_test.chef_onboarding_draft')::text",String.class));
        assertEquals(0,jdbc.queryForObject("SELECT count(*) FROM chef_onboarding_draft",Integer.class));
        assertNotNull(jdbc.queryForObject("SELECT to_regclass('public.admin_explorer_audit')::text",String.class));
        assertNotNull(jdbc.queryForObject("SELECT to_regclass('public.admin_explorer_admission')::text",String.class));
    }
    private static void resetPublicExplorerFixture(JdbcTemplate database) {
        // V11 deliberately uses public. Drop only its fixture objects, preserving public PostGIS under the strict disposable DB guard.
        database.execute("DROP TABLE IF EXISTS public.admin_explorer_admission CASCADE");
        database.execute("DROP TABLE IF EXISTS public.admin_explorer_audit CASCADE");
        database.execute("DROP FUNCTION IF EXISTS public.reject_admin_explorer_audit_mutation()");
    }

    @Test void customAddressLabelsPersistThroughCreateUpdateDefaultRecommendationAndDelete() {
        var owner = user(UUID.randomUUID());
        var stranger = user(UUID.randomUUID());
        var home = tx.execute(ignored -> profiles.addAddress(owner, address("HOME", false)));
        var custom = tx.execute(ignored -> profiles.addAddress(owner, address("  Mom's House  ", false)));
        assertEquals("Mom's House", custom.addressLabel());
        assertEquals("Mom's House", profiles.getAddress(owner, custom.id()).addressLabel());
        assertEquals("Mom's House", profiles.getAddressForInternal(owner.identityId(), custom.id()).addressLabel());
        assertTrue(home.isDefault());
        assertFalse(custom.isDefault());

        var updated = tx.execute(ignored -> profiles.updateAddress(owner, custom.id(), address("Office annex", true)));
        assertEquals("Office annex", updated.addressLabel());
        assertTrue(updated.isDefault());
        assertFalse(profiles.getAddress(owner, home.id()).isDefault());
        assertEquals(custom.id(), profiles.listAddresses(owner).getFirst().id());
        assertEquals(404, assertThrows(ApiException.class, () -> profiles.getAddress(stranger, custom.id())).getStatus());
        assertThrows(ApiException.class, () -> tx.execute(ignored -> profiles.updateAddress(stranger, custom.id(), address("Other owner", true))));
        assertThrows(ApiException.class, () -> tx.executeWithoutResult(ignored -> profiles.deleteAddress(stranger, custom.id())));

        tx.executeWithoutResult(ignored -> profiles.deleteAddress(owner, home.id()));
        var recommended = profiles.recommendLocation(owner, new java.math.BigDecimal("17.4483"), new java.math.BigDecimal("78.3915"), 100);
        assertEquals("Office annex", recommended.selectedSavedAddress().addressLabel());
        assertEquals(custom.id(), recommended.selectedSavedAddress().id());
        assertEquals("WORK", tx.execute(ignored -> profiles.updateAddress(owner, custom.id(), address("WORK", true))).addressLabel());
        assertEquals("OTHER", tx.execute(ignored -> profiles.updateAddress(owner, custom.id(), address("OTHER", true))).addressLabel());
        assertEquals("x".repeat(80), tx.execute(ignored -> profiles.updateAddress(owner, custom.id(), address("x".repeat(80), true))).addressLabel());
        for (String invalid : new String[] {null, "  ", "x".repeat(81)}) {
            assertEquals(400, assertThrows(ApiException.class, () -> tx.execute(ignored -> profiles.updateAddress(owner, custom.id(), address(invalid, true)))).getStatus());
        }
        tx.executeWithoutResult(ignored -> profiles.deleteAddress(owner, custom.id()));
        assertTrue(profiles.listAddresses(owner).isEmpty());
        assertThrows(ApiException.class, () -> profiles.getAddressForInternal(owner.identityId(), custom.id()));
    }

    @Test void addressLabelMigrationPreservesExistingRowsAndRejectsInvalidDatabaseWrites() {
        resetPublicExplorerFixture(jdbc);
        jdbc.execute("DROP SCHEMA email_userchef_test CASCADE");
        jdbc.execute("CREATE SCHEMA email_userchef_test");
        flyway("12").migrate();
        var owner = user(UUID.randomUUID());
        var home = tx.execute(ignored -> profiles.addAddress(owner, address("HOME", true)));
        var work = tx.execute(ignored -> profiles.addAddress(owner, address("WORK", false)));
        var old = tx.execute(ignored -> profiles.addAddress(owner, address("OTHER", false)));
        // Isolate the address-label migration, then verify the new onboarding migration preserves the same rows.
        assertEquals(1, flyway("13").migrate().migrationsExecuted);
        assertEquals(13, flyway(null).migrate().migrationsExecuted);
        flyway(null).validate();
        assertEquals(0, flyway(null).migrate().migrationsExecuted);
        assertEquals(home, profiles.getAddress(owner, home.id()));
        assertEquals(work, profiles.getAddress(owner, work.id()));
        assertEquals(old, profiles.getAddress(owner, old.id()));
        assertEquals(3, profiles.listAddresses(owner).size());
        var named = tx.execute(ignored -> profiles.updateAddress(owner, old.id(), address("Mom's House", true)));
        assertEquals("Mom's House", named.addressLabel());
        assertEquals(named, profiles.getAddress(owner, old.id()));
        assertEquals(named, profiles.getAddressForInternal(owner.identityId(), old.id()));
        assertTrue(named.isDefault());
        assertFalse(profiles.getAddress(owner, home.id()).isDefault());
        assertEquals(80, jdbc.queryForObject("SELECT character_maximum_length FROM information_schema.columns WHERE table_schema='email_userchef_test' AND table_name='customer_address' AND column_name='address_label'", Integer.class));
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM information_schema.columns WHERE table_schema='email_userchef_test' AND table_name='customer_address' AND column_name='address_name'", Integer.class));
        for (String invalid : new String[] {"", "   ", " untrimmed ", "x".repeat(81)}) {
            assertThrows(org.springframework.dao.DataIntegrityViolationException.class,
                () -> jdbc.update("UPDATE customer_address SET address_label=? WHERE id=?", invalid, old.id()));
        }
    }

    @Test void persistedChefReadinessIsOwnerScopedReadOnlyAndUsesOnlyApprovedModernEvidence() {
        UUID owner = UUID.randomUUID();
        UUID app = insertChef(owner, "verified@example.test");
        when(auth.requireVerifiedEmail(owner, "verified@example.test")).thenReturn("verified@example.test");
        var readiness = new in.craves.userchef.service.ChefApplicationReadinessService(chefs, auth);
        for (String legacy : List.of("AADHAAR_CARD", "PAN_CARD")) {
            insertEvidence(app, owner, legacy, "APPROVED");
        }
        assertEquals(0, readiness.getReadiness(user(owner)).uploadedDocumentCount());
        assertFalse(readiness.getReadiness(user(owner)).approvalReady());
        for (String type : List.of("APPLICANT_PHOTO", "GOVERNMENT_ID_FRONT", "GOVERNMENT_ID_BACK", "TAX_ID_CARD")) {
            insertEvidence(app, owner, type, "UPLOADED");
        }
        assertEquals(4, readiness.getReadiness(user(owner)).uploadedDocumentCount());
        assertEquals(0, readiness.getReadiness(user(owner)).approvedDocumentCount());
        jdbc.update("UPDATE chef_kyc_document SET status='APPROVED' WHERE application_id=?", app);
        jdbc.update("UPDATE chef_kyc_document SET status='REJECTED', review_reason='Upload a legible copy' WHERE application_id=? AND document_type='TAX_ID_CARD'", app);
        var rejected = readiness.getReadiness(user(owner));
        assertFalse(rejected.approvalReady());
        assertEquals(3, rejected.approvedDocumentCount());
        assertTrue(rejected.documents().stream().anyMatch(item -> "Upload a legible copy".equals(item.rejectionReason())));
        jdbc.update("UPDATE chef_kyc_document SET status='APPROVED', review_reason=NULL WHERE application_id=?", app);
        assertTrue(readiness.getReadiness(user(owner)).approvalReady());
        var other = readiness.getReadiness(user(UUID.randomUUID()));
        assertEquals(ApiDtos.ChefApplicationStatus.NOT_SUBMITTED, other.applicationStatus());
        assertEquals(0, other.uploadedDocumentCount());
        assertEquals("PENDING", jdbc.queryForObject("SELECT status FROM chef_application WHERE id=?", String.class, app));
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM notification_outbox", Integer.class));
        verify(auth, never()).grantChefRole(any(), any());
        verifyNoInteractions(storage, notifications);
        var outage = new ApiException(503, "EMAIL_AUTHORITY_UNAVAILABLE", "Unavailable");
        doThrow(outage).when(auth).requireVerifiedEmail(owner, "verified@example.test");
        assertSame(outage, assertThrows(ApiException.class, () -> readiness.getReadiness(user(owner))));
    }

    private void insertEvidence(UUID app, UUID owner, String type, String status) {
        jdbc.update("INSERT INTO chef_kyc_document(id,application_id,identity_id,document_type,original_file_name,blob_container,blob_name,content_type,file_size_bytes,status) VALUES (?,?,?,?,'synthetic.png','documents',?,'image/png',20,?)",
            UUID.randomUUID(), app, owner, type, "kyc/" + owner + "/" + type, status);
    }

    private ApiDtos.CustomerAddressRequest address(String label, boolean isDefault) {
        return new ApiDtos.CustomerAddressRequest(label, "Test Customer", "+919876543210", "Flat 101", null, null,
            "Madhapur", "Hyderabad", "Hyderabad", "Telangana", "500081",
            new java.math.BigDecimal("17.4483"), new java.math.BigDecimal("78.3915"), isDefault);
    }
    @Test void eventBeforeProfileCreationIsRetainedAndAppliedOnNullEmailProfileWrite() {
        UUID id=UUID.randomUUID();receive(event(id,1,"verified@example.test"),"a");
        assertEquals(0,jdbc.queryForObject("SELECT count(*) FROM customer_profile",Integer.class));
        var response=tx.execute(ignored->profiles.upsertProfile(user(id),new ApiDtos.CustomerProfileRequest("Test","User",null)));
        assertEquals("verified@example.test",response.email());verifyNoInteractions(auth);
    }
    @Test void replacementSynchronizesExistingCustomerAndChefWithoutChangingBusinessStatus() {
        UUID id=UUID.randomUUID();insertProfile(id,"old@example.test");UUID app=insertChef(id,"old@example.test");
        receive(event(id,1,"new@example.test"),"b");assertEquals("new@example.test",profiles.getProfile(user(id)).email());
        assertEquals("new@example.test",chefs.getMyApplication(user(id)).email());assertEquals("PENDING",jdbc.queryForObject("SELECT status FROM chef_application WHERE id=?",String.class,app));
    }
    @Test void duplicatesStaleConflictingEventsAndImmutableReceipts() {
        UUID id=UUID.randomUUID();var first=event(id,2,"new@example.test");assertEquals("APPLIED",receive(first,"c").status());
        assertEquals("DUPLICATE",receive(first,"c").status());assertThrows(ApiException.class,()->receive(first,"d"));
        var old=event(id,1,"old@example.test");assertEquals("STALE",receive(old,"e").status());assertEquals("new@example.test",projection.projectedEmail(id));
        assertEquals("DUPLICATE",receive(event(id,2,"new@example.test"),"f").status());
        assertThrows(ApiException.class,()->receive(event(id,2,"conflict@example.test"),"1"));
        assertEquals(3,jdbc.queryForObject("SELECT count(*) FROM auth_email_projection_receipt",Integer.class));
        assertThrows(RuntimeException.class,()->jdbc.update("DELETE FROM auth_email_projection_receipt WHERE event_id=?",first.eventId()));
        assertThrows(RuntimeException.class,()->jdbc.update("UPDATE auth_email_projection SET email_revision=1 WHERE identity_id=?",id));
    }
    @Test void concurrentRevisionsConvergeWithoutCrossIdentityWrites() throws Exception {
        UUID id=UUID.randomUUID(),other=UUID.randomUUID();insertProfile(id,"old@example.test");insertProfile(other,"other@example.test");
        try(var executor=Executors.newFixedThreadPool(2)) {
            var a=executor.submit(()->receive(event(id,1,"first@example.test"),"2"));var b=executor.submit(()->receive(event(id,2,"second@example.test"),"3"));
            a.get(10,TimeUnit.SECONDS);b.get(10,TimeUnit.SECONDS);
        }
        assertEquals("second@example.test",profiles.getProfile(user(id)).email());assertEquals("other@example.test",profiles.getProfile(user(other)).email());
    }
    @Test void concurrentNewProfileAndProjectionCannotLoseLatestEmail() throws Exception {
        UUID id=UUID.randomUUID();CountDownLatch entered=new CountDownLatch(1),release=new CountDownLatch(1);
        when(auth.requireVerifiedEmail(id,"old@example.test")).thenAnswer(ignored->{entered.countDown();assertTrue(release.await(5,TimeUnit.SECONDS));return "old@example.test";});
        try(var executor=Executors.newFixedThreadPool(2)) {
            var create=executor.submit(()->tx.execute(ignored->profiles.upsertProfile(user(id),new ApiDtos.CustomerProfileRequest("Test","User","old@example.test"))));
            assertTrue(entered.await(5,TimeUnit.SECONDS));var update=executor.submit(()->receive(event(id,2,"latest@example.test"),"4"));
            release.countDown();create.get(10,TimeUnit.SECONDS);update.get(10,TimeUnit.SECONDS);
        } finally {release.countDown();}
        assertEquals("latest@example.test",profiles.getProfile(user(id)).email());
    }
    @Test void arbitraryProfileEmailIsRejectedWhileOmittedEmailPreservesExistingCanonical() {
        UUID id=UUID.randomUUID();insertProfile(id,"verified@example.test");
        when(auth.requireVerifiedEmail(id,"unverified@example.test")).thenThrow(ApiException.conflict("EMAIL_VERIFICATION_REQUIRED","Verify email"));
        assertThrows(ApiException.class,()->tx.execute(ignored->profiles.upsertProfile(user(id),new ApiDtos.CustomerProfileRequest("Test","User","unverified@example.test"))));
        assertEquals("verified@example.test",tx.execute(ignored->profiles.upsertProfile(user(id),new ApiDtos.CustomerProfileRequest("Test","User",null))).email());
    }
    @Test void chefSubmissionUsesAuthenticatedOwnerAndRequiresAuthVerification() {
        UUID id=UUID.randomUUID();when(auth.requireVerifiedEmail(id,"verified@example.test")).thenReturn("verified@example.test");
        var response=tx.execute(ignored->chefs.submitApplication(user(id),application("verified@example.test")));
        assertEquals(id,response.identityId());assertEquals("verified@example.test",response.email());verify(auth).requireVerifiedEmail(id,"verified@example.test");
        UUID missing=UUID.randomUUID();when(auth.requireVerifiedEmail(missing,"unverified@example.test")).thenThrow(ApiException.conflict("EMAIL_VERIFICATION_REQUIRED","Verify email"));
        assertThrows(ApiException.class,()->tx.execute(ignored->chefs.submitApplication(user(missing),application("unverified@example.test"))));
        assertEquals(0,jdbc.queryForObject("SELECT count(*) FROM chef_application WHERE identity_id=?",Integer.class,missing));
    }
    @Test void chefApprovalRechecksCanonicalEmailBeforeGrantOrStatusChange() {
        UUID id=UUID.randomUUID();UUID app=insertChef(id,"old@example.test");CurrentUser admin=new CurrentUser(UUID.randomUUID(),"ci-admin","+910000000002",List.of("CHEF_ADMIN"));
        when(auth.requireVerifiedEmail(id,"old@example.test")).thenThrow(ApiException.conflict("EMAIL_VERIFICATION_REQUIRED","Verify email"));
        assertThrows(ApiException.class,()->tx.execute(ignored->chefs.approve(admin,app)));verify(auth,never()).grantChefRole(any(),any());
        assertEquals("PENDING",jdbc.queryForObject("SELECT status FROM chef_application WHERE id=?",String.class,app));verifyNoInteractions(notifications);
    }
    @Test void wrongRoleCannotApproveBeforeAnyEmailLookup() {
        UUID id=UUID.randomUUID();UUID app=insertChef(id,"verified@example.test");
        assertEquals(403,assertThrows(ApiException.class,()->tx.execute(ignored->chefs.approve(user(UUID.randomUUID()),app))).getStatus());verifyNoInteractions(auth);
    }
    @Test void concurrentUploadsOfSameEvidenceTypeSerializeWithoutDuplicateRows() throws Exception {
        UUID id=UUID.randomUUID();UUID app=insertChef(id,"verified@example.test");
        var entered=new CountDownLatch(1);var release=new CountDownLatch(1);
        var calls=new java.util.concurrent.atomic.AtomicInteger();
        when(storage.uploadKycDocument(eq(id),eq(ApiDtos.KycDocumentType.GOVERNMENT_ID_FRONT),any())).thenAnswer(invocation->{
            int n=calls.incrementAndGet();if(n==1){entered.countDown();assertTrue(release.await(5,TimeUnit.SECONDS));}
            return new BlobDocumentStorageService.StoredDocument("documents","kyc/"+id+"/synthetic-"+n,"synthetic.pdf","application/pdf",20);
        });
        var file=new org.springframework.mock.web.MockMultipartFile("file","synthetic.pdf","application/pdf",new byte[20]);
        try(var executor=Executors.newFixedThreadPool(2)) {
            var first=executor.submit(()->tx.execute(s->chefs.uploadDocument(user(id),ApiDtos.KycDocumentType.GOVERNMENT_ID_FRONT,file)));
            assertTrue(entered.await(5,TimeUnit.SECONDS));
            var second=executor.submit(()->tx.execute(s->chefs.uploadDocument(user(id),ApiDtos.KycDocumentType.GOVERNMENT_ID_FRONT,file)));
            release.countDown();var one=first.get(10,TimeUnit.SECONDS);var two=second.get(10,TimeUnit.SECONDS);
            assertEquals(one.id(),two.id());assertEquals(2,calls.get());
        } finally {release.countDown();}
        assertEquals(1,jdbc.queryForObject("SELECT count(*) FROM chef_kyc_document WHERE application_id=?",Integer.class,app));
        assertEquals("kyc/"+id+"/synthetic-2",jdbc.queryForObject("SELECT blob_name FROM chef_kyc_document WHERE application_id=?",String.class,app));
    }
    @Test void approvedDocumentsAndApplicationsCannotBeOverwrittenAndOtherOwnerCannotSeeEvidence() {
        UUID id=UUID.randomUUID();UUID app=insertChef(id,"verified@example.test");
        UUID document=UUID.randomUUID();
        jdbc.update("INSERT INTO chef_kyc_document(id,application_id,identity_id,document_type,original_file_name,blob_container,blob_name,content_type,file_size_bytes,status) VALUES (?,?,?,'GOVERNMENT_ID_FRONT','synthetic.pdf','documents',?,'application/pdf',20,'APPROVED')",document,app,id,"kyc/"+id+"/synthetic");
        var file=new org.springframework.mock.web.MockMultipartFile("file","synthetic.pdf","application/pdf",new byte[20]);
        assertThrows(ApiException.class,()->tx.execute(s->chefs.uploadDocument(user(id),ApiDtos.KycDocumentType.GOVERNMENT_ID_FRONT,file)));
        UUID other=UUID.randomUUID();insertChef(other,"other@example.test");assertTrue(chefs.listMyApplicationEvidence(user(other)).isEmpty());
        jdbc.update("UPDATE chef_application SET status='APPROVED' WHERE id=?",app);
        assertThrows(ApiException.class,()->tx.execute(s->chefs.uploadDocument(user(id),ApiDtos.KycDocumentType.TAX_ID_CARD,file)));
        verifyNoInteractions(storage);
    }
    private AuthEmailProjectionService.Receipt receive(AuthEmailProjectionService.Event event,String token){return tx.execute(ignored->projection.receive(event,token.repeat(64)));}
    private AuthEmailProjectionService.Event event(UUID id,long revision,String email){return new AuthEmailProjectionService.Event(UUID.randomUUID(),id,email,true,revision,verifiedAt);}
    private CurrentUser user(UUID id){return new CurrentUser(id,"ci-user","+910000000001",List.of("CUSTOMER"));}
    private void insertProfile(UUID id,String email){jdbc.update("INSERT INTO customer_profile(id,identity_id,registered_phone_number,first_name,last_name,email) VALUES (?,?,?,'Test','User',?)",UUID.randomUUID(),id,"+910000000001",email);}
    private UUID insertChef(UUID id,String email){UUID app=UUID.randomUUID();jdbc.update("INSERT INTO chef_application(id,identity_id,phone_number,email,first_name,last_name,address_line1,city,state) VALUES (?,?,?,?,'Test','Chef','Test','Hyderabad','Telangana')",app,id,"+910000000001",email);return app;}
    private ApiDtos.ChefApplicationRequest application(String email){return new ApiDtos.ChefApplicationRequest(email,"Test","Chef","Test",null,null,"Hyderabad","Telangana",null,null,null);}
}
