package in.craves.userchef.onboarding;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.userchef.email.AuthEmailProjectionService;
import in.craves.userchef.exception.ApiException;
import in.craves.userchef.security.CurrentUser;
import in.craves.userchef.service.AuthInternalClient;
import in.craves.userchef.service.ChefApplicationService;
import in.craves.userchef.service.SupportCaseService;
import in.craves.userchef.web.ApiDtos.ChefApplicationStatus;
import in.craves.userchef.web.ApiDtos.KycDocumentType;
import in.craves.userchef.web.SupportCaseDtos.CreateSupportCaseRequest;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import static in.craves.userchef.onboarding.ChefOnboardingDtos.*;

@Service
public class ChefOnboardingService {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final ChefApplicationService applications;
    private final AuthInternalClient auth;
    private final AuthEmailProjectionService emailProjection;
    private final SupportCaseService support;
    private final boolean enabled;
    private final boolean bankEnrollmentRequired;
    private final ChefBankEnrollmentClient bank;
    private final in.craves.userchef.service.BlobDocumentStorageService storage;
    public static final String TERMS_VERSION="craves-chef-terms-20261008-v1";
    private final String supportPhone;
    private final String supportEmail;

    public ChefOnboardingService(JdbcTemplate jdbc, ObjectMapper json, ChefApplicationService applications,
        AuthInternalClient auth, AuthEmailProjectionService emailProjection, SupportCaseService support, ChefBankEnrollmentClient bank, in.craves.userchef.service.BlobDocumentStorageService storage,
        @Value("${CRAVES_CHEF_ONBOARDING_V2_ENABLED:false}") boolean enabled,
        @Value("${CRAVES_CHEF_ONBOARDING_BANK_REQUIRED:false}") boolean bankEnrollmentRequired,
        @Value("${CRAVES_ONBOARDING_SUPPORT_PHONE:8367366787}") String supportPhone,
        @Value("${CRAVES_ONBOARDING_SUPPORT_EMAIL:support@craves.in}") String supportEmail) {
        this.jdbc=jdbc; this.json=json; this.applications=applications; this.auth=auth;
        this.emailProjection=emailProjection; this.support=support; this.enabled=enabled;
        this.bankEnrollmentRequired=bankEnrollmentRequired;
        this.bank=bank;this.storage=storage; this.supportPhone=supportPhone; this.supportEmail=supportEmail;
    }

    public State mine(CurrentUser user) {
        requireApplicant(user);
        applications.reopenIfErased(user.identityId());
        // Admins see everyone who signed in to the Chef application, with their sign-in phone, even before any save.
        jdbc.update("INSERT INTO chef_onboarding_visit(identity_id,phone_number) VALUES (?,?) ON CONFLICT (identity_id) " +
            "DO UPDATE SET phone_number=EXCLUDED.phone_number,last_seen_at=now()",user.identityId(),user.phoneNumber());
        var application=applications.getMyApplication(user);
        var draft=find(user.identityId(),false);
        var documents=application.id()==null ? List.<in.craves.userchef.web.ApiDtos.KycDocumentResponse>of()
            : applications.listMyApplicationEvidence(user);
        boolean legacy=application.status()==ChefApplicationStatus.APPROVED && draft!=null && draft.submitted() &&
            draft.reviewedFssai()!=null && Objects.equals(draft.reviewedFssai(),draft.details().fssaiNumber()) &&
            "waiting".equals(ChefOnboardingPolicy.resume(draft.details(),documents,true)) &&
            ChefOnboardingPolicy.required(draft.details()).stream().allMatch(type -> documents.stream()
                .anyMatch(document -> document.documentType()==type && "APPROVED".equals(document.status())));
        Details details=draft==null ? existingDetails(application) : draft.details();
        boolean submitted=draft!=null && draft.submitted() && !"MORE_INFORMATION_REQUIRED".equals(draft.reviewStatus());
        String resume=legacy ? "legacy" : ChefOnboardingPolicy.resume(details,documents,submitted);
        return new State(enabled,legacy,draft==null ? 0 : draft.version(),resume,submitted,
            user.phoneNumber(),details,application,documents,
            details==null ? List.of() : ChefOnboardingPolicy.required(details).stream().map(Enum::name).sorted().toList(),
            supportPhone,supportEmail,progress(draft,application),bankEnrollmentRequired,latestCallback(user.identityId()));
    }

    @Transactional
    public State save(CurrentUser user, SaveRequest request) {
        return saveDetails(user,request,false);
    }

    @Transactional
    public State saveDraft(CurrentUser user, SaveRequest request) { return saveDetails(user,request,true); }

    private State saveDetails(CurrentUser user, SaveRequest request, boolean partial) {
        requireEnabled(); requireApplicant(user);
        if(request==null || request.expectedVersion()==null)
            throw ApiException.badRequest("ONBOARDING_VERSION_REQUIRED","Reload your saved application before continuing.");
        if(partial) ChefOnboardingPolicy.validateDraft(request.details());
        else ChefOnboardingPolicy.validate(request.details());
        lock(user);
        var application=applications.getMyApplication(user);
        var existing=find(user.identityId(),true);
        long version=existing==null ? 0 : existing.version();
        if(request.expectedVersion()!=version)
            throw ApiException.conflict("ONBOARDING_VERSION_CHANGED","Your application changed in another tab. Reload it.");
        if(existing!=null && existing.submitted() && !"MORE_INFORMATION_REQUIRED".equals(existing.reviewStatus()))
            return addFssaiAfterSubmit(user,existing,application,trim(request.details().fssaiNumber()));
        if(application.status()==ChefApplicationStatus.REJECTED && existing!=null && !"MORE_INFORMATION_REQUIRED".equals(existing.reviewStatus()))
            throw ApiException.conflict("APPLICATION_REAPPLY_NOT_ALLOWED","Contact support to reopen this application for correction.");
        Details input=request.details();
        String email=partial ? trim(input.email()) : auth.requireVerifiedEmail(user.identityId(),input.email());
        Details details=new Details(email,trim(input.firstName()),trim(input.lastName()),input.dateOfBirth(),
            trim(input.kitchenName()),trim(input.kitchenDescription()),trim(input.addressLine1()),
            trim(input.addressLine2()),trim(input.landmark()),trim(input.city()),trim(input.state()),
            trim(input.postalCode()),coordinate(input.latitude()),coordinate(input.longitude()),input.proofKind(),trim(input.otherGovernmentId()),
            trim(input.fssaiNumber()),input.language(),
            input.proofKind()==ProofKind.OTHER_GOVERNMENT_ID && Boolean.FALSE.equals(input.proofHasBack()) ? Boolean.FALSE : null,
            existing==null ? panExempt(application) : existing.details().panExempt());
        if(details.proofKind()!=null && !ChefOnboardingPolicy.proofAllowed(details))
            throw ApiException.badRequest("SECOND_ID_REQUIRED","Your PAN card is asked for separately. Here, choose Aadhaar or another government ID, such as Driving Licence, Voter ID or Passport.");
        var docs=application.id()==null ? List.<in.craves.userchef.web.ApiDtos.KycDocumentResponse>of()
            : applications.listMyApplicationEvidence(user);
        if(existing!=null && existing.details().proofKind()!=null && !Objects.equals(existing.details().proofKind(),details.proofKind()) &&
            docs.stream().anyMatch(d -> d.documentType()==KycDocumentType.SELECTED_PROOF_FRONT ||
                d.documentType()==KycDocumentType.SELECTED_PROOF_BACK))
            throw ApiException.conflict("PROOF_CHOICE_LOCKED","The document choice is saved with your uploaded proof. Contact support to change it.");
        if(existing!=null && docs.stream().anyMatch(d -> "APPROVED".equals(d.status()) &&
            (d.documentType()==KycDocumentType.KITCHEN_PHOTO_1 || d.documentType()==KycDocumentType.KITCHEN_PHOTO_2)) &&
            (!Objects.equals(existing.details().kitchenName(),details.kitchenName()) ||
             !Objects.equals(existing.details().addressLine1(),details.addressLine1()) ||
             !Objects.equals(existing.details().city(),details.city()) ||
             !Objects.equals(existing.details().state(),details.state()) ||
             !sameCoordinate(existing.details().latitude(),details.latitude()) ||
             !sameCoordinate(existing.details().longitude(),details.longitude())))
            throw ApiException.conflict("REVIEWED_KITCHEN_LOCKED","Contact support before changing an already reviewed kitchen.");
        if(existing!=null && !"MORE_INFORMATION_REQUIRED".equals(existing.reviewStatus()) && (Objects.equals(existing.reviewedFssai(),existing.details().fssaiNumber()) && existing.reviewedFssai()!=null || docs.stream().anyMatch(d -> d.documentType()==KycDocumentType.FSSAI_LICENSE &&
            "APPROVED".equals(d.status()))) && !Objects.equals(existing.details().fssaiNumber(),details.fssaiNumber()))
            throw ApiException.conflict("REVIEWED_FSSAI_LOCKED","Contact support before changing an approved FSSAI number.");
        UUID applicationId=application.id();
        if(!partial && ChefOnboardingPolicy.kitchenComplete(details)) {
            if(applicationId==null) {
                applicationId=UUID.randomUUID();
                jdbc.update("""
                    INSERT INTO chef_application(id,identity_id,phone_number,email,first_name,last_name,
                        address_line1,address_line2,landmark,city,state,postal_code,latitude,longitude)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                    """,applicationId,user.identityId(),user.phoneNumber(),email,details.firstName(),details.lastName(),
                    details.addressLine1(),details.addressLine2(),details.landmark(),details.city(),details.state(),
                    details.postalCode(),details.latitude(),details.longitude());
            } else {
                jdbc.update("""
                    UPDATE chef_application SET phone_number=?,email=?,first_name=?,last_name=?,address_line1=?,
                        address_line2=?,landmark=?,city=?,state=?,postal_code=?,latitude=?,longitude=?,
                        updated_at=now()
                    WHERE id=? AND status <> 'APPROVED'
                    """,user.phoneNumber(),email,details.firstName(),details.lastName(),details.addressLine1(),
                    details.addressLine2(),details.landmark(),details.city(),details.state(),details.postalCode(),
                    details.latitude(),details.longitude(),applicationId);
            }
        }
        if(existing==null) {
            jdbc.update("INSERT INTO chef_onboarding_draft(identity_id,application_id,details) VALUES (?,?,?::jsonb)",
                user.identityId(),applicationId,encode(details));
        } else {
            jdbc.update("""
                UPDATE chef_onboarding_draft SET details=?::jsonb,application_id=?,submitted=false,
                    version=version+1,updated_at=now() WHERE identity_id=?
                """,encode(details),applicationId,user.identityId());
        }
        audit(user.identityId(),user.identityId(),"DRAFT_SAVED",null);
        return mine(user);
    }

    /** A submitted application is locked, except for the FSSAI number: the Chef adds it later, before a dish goes live. */
    private State addFssaiAfterSubmit(CurrentUser user,Draft existing,in.craves.userchef.web.ApiDtos.ChefApplicationResponse application,String fssai) {
        if(fssai==null || fssai.equals(existing.details().fssaiNumber()) || application.status()==ChefApplicationStatus.REJECTED)
            throw ApiException.conflict("ONBOARDING_ALREADY_SUBMITTED","Check your application status before changing submitted details.");
        if(existing.reviewedFssai()!=null && existing.reviewedFssai().equals(existing.details().fssaiNumber()) ||
            applications.listMyApplicationEvidence(user).stream().anyMatch(d -> d.documentType()==KycDocumentType.FSSAI_LICENSE && "APPROVED".equals(d.status())))
            throw ApiException.conflict("REVIEWED_FSSAI_LOCKED","Contact support before changing an approved FSSAI number.");
        jdbc.update("UPDATE chef_onboarding_draft SET details=jsonb_set(details,'{fssaiNumber}',to_jsonb(?::text)),version=version+1,updated_at=now() WHERE identity_id=?",
            fssai,user.identityId());
        audit(user.identityId(),user.identityId(),"FSSAI_ADDED",null);
        return mine(user);
    }

    @Transactional
    public State submit(CurrentUser user, ChefOnboardingController.SubmitRequest request, String authorization) {
        requireEnabled(); requireApplicant(user); lock(user);
        if(request==null || !request.termsAccepted() || !TERMS_VERSION.equals(request.termsVersion()))
            throw ApiException.badRequest("CHEF_TERMS_REQUIRED","Accept the current Chef Terms before submitting.");
        Long expectedVersion=request.expectedVersion();
        var draft=find(user.identityId(),true);
        if(draft!=null && draft.submitted() && !"MORE_INFORMATION_REQUIRED".equals(draft.reviewStatus()) &&
            expectedVersion!=null && TERMS_VERSION.equals(draft.termsVersion())) {
            Long submittedVersion=jdbc.queryForObject("SELECT max(version) FROM chef_onboarding_action_audit WHERE identity_id=? AND action='SUBMITTED'",Long.class,user.identityId());
            if(submittedVersion!=null && expectedVersion==submittedVersion-1) return mine(user);
        }
        if(draft==null || expectedVersion==null || expectedVersion!=draft.version())
            throw ApiException.conflict("ONBOARDING_VERSION_CHANGED","Reload your application before submitting.");
        var state=mine(user);
        if(state.legacy()) throw ApiException.conflict("CHEF_EXISTING_APPLICATION","Use your existing Chef application.");
        ChefOnboardingPolicy.validate(draft.details());
        auth.requireVerifiedEmail(user.identityId(),draft.details().email());
        var details=draft.details();
        var application=state.application();
        if(application.id()==null || !Objects.equals(details.firstName(),application.firstName()) ||
            !Objects.equals(details.lastName(),application.lastName()) || !Objects.equals(details.email(),application.email()) ||
            application.status()!=ChefApplicationStatus.APPROVED && (!Objects.equals(details.addressLine1(),application.addressLine1()) || !Objects.equals(details.addressLine2(),application.addressLine2()) ||
            !Objects.equals(details.landmark(),application.landmark()) || !Objects.equals(details.city(),application.city()) ||
            !Objects.equals(details.state(),application.state()) || !Objects.equals(details.postalCode(),application.postalCode()) ||
            !sameCoordinate(details.latitude(),application.latitude()) || !sameCoordinate(details.longitude(),application.longitude())))
            throw ApiException.conflict("ONBOARDING_DETAILS_NOT_CONFIRMED","Save your completed application before submitting.");
        if(ChefOnboardingPolicy.required(details).contains(KycDocumentType.TAX_ID_CARD) &&
            !ChefOnboardingPolicy.accepted(state.documents(),KycDocumentType.TAX_ID_CARD))
            throw ApiException.conflict("PAN_CARD_REQUIRED","Add your PAN card before submitting. If you don't see a place for it, update the Craves app or continue your application on craves.in.");
        if(!"review".equals(ChefOnboardingPolicy.resume(draft.details(),state.documents(),false)))
            throw ApiException.conflict("ONBOARDING_INCOMPLETE","Complete the kitchen photos and selected proof before submitting.");
        if(!state.submitted()) {
            UUID enrollment=bankEnrollmentRequired
                ? bank.requireEnrollment(authorization,draft.details().firstName()+" "+draft.details().lastName()) : null;
            jdbc.update("UPDATE chef_onboarding_draft SET submitted=true,review_status='PENDING',correction_reason=NULL,correction_sections=NULL,terms_version=?,terms_accepted_at=now(),bank_enrollment_id=COALESCE(?,bank_enrollment_id),version=version+1,updated_at=now() WHERE identity_id=?",TERMS_VERSION,enrollment,user.identityId());
            jdbc.update("UPDATE chef_application SET status='PENDING',rejection_reason=NULL,reviewed_at=NULL,reviewed_by_identity_id=NULL,submitted_at=now(),updated_at=now() WHERE identity_id=? AND status<>'APPROVED'",user.identityId());
            if(!bankEnrollmentRequired) audit(user.identityId(),user.identityId(),"BANK_ENROLLMENT_DEFERRED","Bank setup is not required for application review; no bank verification or payout activation.");
        }
        audit(user.identityId(),user.identityId(),"SUBMITTED",TERMS_VERSION);
        return mine(user);
    }

    public State review(CurrentUser admin,UUID applicationId) {
        requireAdmin(admin);
        var application=applications.getApplicationForAdmin(admin,applicationId);
        var draft=find(application.identityId(),false);
        var docs=applications.listApplicationEvidenceForAdmin(admin,applicationId);
        Details details=draft==null ? null : draft.details();
        return new State(enabled,!enabled && draft==null,draft==null?0:draft.version(),"review",draft!=null&&draft.submitted(),
            application.phoneNumber(),details,application,docs,
            (draft==null ? (enabled ? java.util.Set.of(KycDocumentType.KITCHEN_PHOTO_1,KycDocumentType.KITCHEN_PHOTO_2,KycDocumentType.FSSAI_LICENSE)
                : java.util.Set.of(KycDocumentType.APPLICANT_PHOTO,KycDocumentType.GOVERNMENT_ID_FRONT,KycDocumentType.GOVERNMENT_ID_BACK,KycDocumentType.TAX_ID_CARD))
                : ChefOnboardingPolicy.required(details)).stream().map(Enum::name).sorted().toList(),
            supportPhone,supportEmail,progress(draft,application),bankEnrollmentRequired,latestCallback(application.identityId()));
    }

    @Transactional
    public Help requestHelp(CurrentUser user,HelpRequest request) {
        requireEnabled(); requireApplicant(user); lock(user);
        var draft=find(user.identityId(),true);
        if(draft==null) throw ApiException.conflict("ONBOARDING_DETAILS_REQUIRED","Save your personal details first.");
        if(request==null || request.requestKey()==null || request.message()==null ||
            request.message().trim().length()<3 || request.message().length()>2000)
            throw ApiException.badRequest("HELP_REQUEST_INVALID","Explain the help you need using 3 to 2000 characters.");
        var same=jdbc.query(HELP+"WHERE identity_id=? AND (request_key=? OR status<>'RESOLVED') ORDER BY created_at DESC LIMIT 1",
            this::mapHelp,user.identityId(),request.requestKey());
        if(!same.isEmpty()) return same.getFirst();
        Details details=draft.details();
        String message="FSSAI application assistance\nName: "+details.firstName()+" "+details.lastName()+
            "\nPhone: "+user.phoneNumber()+"\nEmail: "+details.email()+"\nPreferred language: "+details.language()+
            "\nKitchen: "+Objects.toString(details.kitchenName(),"Not saved")+
            "\nLocation: "+Objects.toString(details.city(),"")+" "+Objects.toString(details.state(),"")+
            "\nRequest: "+request.message().trim();
        var supportCase=support.create(user,new CreateSupportCaseRequest(null,null,"Chef onboarding: FSSAI assistance",message)).supportCase();
        UUID id=UUID.randomUUID();
        jdbc.update("""
            INSERT INTO chef_onboarding_help(id,identity_id,request_key,support_case_id,case_number,phone_number,details,message)
            VALUES (?,?,?,?,?,?,?::jsonb,?)
            """,id,user.identityId(),request.requestKey(),supportCase.id(),supportCase.caseNumber(),user.phoneNumber(),
            encode(details),request.message().trim());
        return jdbc.query(HELP+"WHERE id=?",this::mapHelp,id).getFirst();
    }

    public HelpPage helpRequests(CurrentUser admin,String cursor) {
        requireAdmin(admin);
        List<Help> rows;
        if(cursor==null || cursor.isBlank()) {
            rows=jdbc.query(HELP+"ORDER BY created_at DESC,id DESC LIMIT 101",this::mapHelp);
        } else {
            try {
                if(cursor.length()>120) throw new IllegalArgumentException();
                String[] parts=cursor.split("\\|",-1);
                if(parts.length!=2) throw new IllegalArgumentException();
                java.time.Instant time=java.time.Instant.parse(parts[0]); UUID id=UUID.fromString(parts[1]);
                rows=jdbc.query(HELP+"WHERE (created_at,id)<(?,?) ORDER BY created_at DESC,id DESC LIMIT 101",
                    this::mapHelp,java.sql.Timestamp.from(time),id);
            } catch(IllegalArgumentException ex) {
                throw ApiException.badRequest("HELP_CURSOR_INVALID","Reload the support requests.");
            }
        }
        boolean more=rows.size()>100; List<Help> page=more?rows.subList(0,100):rows;
        Help last=page.isEmpty()?null:page.getLast();
        return new HelpPage(page,more?last.createdAt()+"|"+last.id():null);
    }
    private record DraftRow(UUID identityId,Details details,String reviewStatus,UUID applicationId,Instant startedAt,
        Instant lastActivityAt,String firstName,String lastName,String email,String phone,boolean emailVerified,boolean submitted) {}

    /**
     * Everyone who started the Chef application and has not submitted it (including sent back for changes), and everyone who
     * signed in to it with their phone OTP but saved nothing yet, latest activity first.
     */
    public List<AdminDraft> drafts(CurrentUser admin) {
        requireAdmin(admin);
        return listed(false);
    }

    /**
     * The admin drafts list, plus (when asked) applicants who submitted and are not approved yet. No access check: the
     * admin list checks the caller; the Waitlist sign-up emails run as the service itself.
     */
    public List<DraftApplicant> applicants(boolean includeSubmitted) {
        return listed(includeSubmitted).stream().map(AdminDraft::applicant).toList();
    }

    /** Everyone whose application is not approved yet, with what they saved: the FSSAI desk's working list (it checks the caller). */
    public List<AdminDraft> notApproved() {
        return listed(true);
    }

    private List<AdminDraft> listed(boolean includeSubmitted) { // no transaction: Auth lookups below must not hold a connection
        // shortcut: newest 1000 only; add paging when unsubmitted applicants pass that.
        var rows=jdbc.query("""
            WITH started AS (
                SELECT d.identity_id,d.details,d.review_status,d.application_id,d.created_at AS started_at,d.updated_at AS active_at,
                    a.phone_number AS application_phone,d.submitted
                FROM chef_onboarding_draft d LEFT JOIN chef_application a ON a.id=d.application_id
                WHERE (? OR NOT d.submitted) AND (a.id IS NULL OR a.status<>'APPROVED')
                UNION ALL
                SELECT v.identity_id,NULL,'NOT_STARTED',NULL,v.first_seen_at,v.last_seen_at,NULL,false
                FROM chef_onboarding_visit v
                WHERE NOT EXISTS(SELECT 1 FROM chef_onboarding_draft d WHERE d.identity_id=v.identity_id)
                    AND NOT EXISTS(SELECT 1 FROM chef_application a WHERE a.identity_id=v.identity_id)
            )
            SELECT s.identity_id,s.details,s.review_status,s.application_id,s.started_at,s.active_at,s.submitted,
                COALESCE(NULLIF(s.details->>'firstName',''),p.first_name) AS first_name,
                COALESCE(NULLIF(s.details->>'lastName',''),p.last_name) AS last_name,
                COALESCE(NULLIF(s.details->>'email',''),p.email) AS email,
                COALESCE(s.application_phone,v.phone_number,p.registered_phone_number,(SELECT h.phone_number FROM chef_onboarding_help h
                    WHERE h.identity_id=s.identity_id ORDER BY h.created_at DESC LIMIT 1)) AS phone,
                EXISTS(SELECT 1 FROM auth_email_projection e WHERE e.identity_id=s.identity_id
                    AND lower(e.email)=lower(COALESCE(NULLIF(s.details->>'email',''),p.email))) AS email_verified
            FROM started s
            LEFT JOIN chef_onboarding_visit v ON v.identity_id=s.identity_id
            LEFT JOIN customer_profile p ON p.identity_id=s.identity_id
            ORDER BY s.active_at DESC,s.identity_id LIMIT 1000
            """,(rs,row)->new DraftRow(rs.getObject("identity_id",UUID.class),
                rs.getString("details")==null ? null : decode(rs.getString("details")),rs.getString("review_status"),
                rs.getObject("application_id",UUID.class),rs.getTimestamp("started_at").toInstant(),rs.getTimestamp("active_at").toInstant(),
                rs.getString("first_name"),rs.getString("last_name"),rs.getString("email"),rs.getString("phone"),rs.getBoolean("email_verified"),
                rs.getBoolean("submitted")),includeSubmitted);
        var lookups=new java.util.concurrent.atomic.AtomicInteger();
        // Each row costs a query and often an Auth call: four at a time, so a long list does not load one row after another.
        var pool=new java.util.concurrent.ForkJoinPool(4);
        try { return pool.submit(()->rows.parallelStream().map(r->{
            List<in.craves.userchef.web.ApiDtos.KycDocumentResponse> docs=r.applicationId()==null ? List.of()
                : applications.listApplicationEvidence(r.applicationId());
            String step=r.details()==null ? "signed-in" : ChefOnboardingPolicy.resume(r.details(),docs,
                r.submitted() && !"MORE_INFORMATION_REQUIRED".equals(r.reviewStatus()));
            String phone=r.phone(), firstName=r.firstName(), lastName=r.lastName();
            // Older forms never stored the sign-in phone: Auth has it. shortcut: 200 lookups per load, batch if lists grow.
            if ((phone==null || firstName==null && lastName==null) && lookups.getAndIncrement()<200) {
                var contact=auth.contact(r.identityId());
                if (contact!=null) {
                    if (phone==null) phone=contact.phoneNumber();
                    if (firstName==null && lastName==null && contact.displayName()!=null && !contact.displayName().isBlank()) firstName=contact.displayName();
                }
            }
            Details d=r.details();
            return new AdminDraft(new DraftApplicant(r.identityId(),firstName,lastName,r.email(),r.emailVerified(),phone,step,
                r.reviewStatus(),r.applicationId(),r.startedAt(),r.lastActivityAt(),
                d==null ? null : d.kitchenName(),d==null ? null : d.city(),d==null ? null : d.postalCode()),d);
        }).toList()).join(); }
        finally { pool.shutdown(); }
    }

    @Transactional
    public Help updateHelp(CurrentUser admin,UUID id,HelpStatusRequest request) {
        requireAdmin(admin);
        if(request==null || !java.util.Set.of("OPEN","CONTACTED","RESOLVED").contains(Objects.toString(request.status(),"")))
            throw ApiException.badRequest("HELP_STATUS_INVALID","Choose a valid request status.");
        var rows=jdbc.query(HELP+"WHERE id=? FOR UPDATE",this::mapHelp,id);
        if(rows.isEmpty()) throw ApiException.notFound("HELP_NOT_FOUND","Help request was not found.");
        Help previous=rows.getFirst();
        if(!previous.status().equals(request.status())) {
            if("RESOLVED".equals(previous.status()) && !"RESOLVED".equals(request.status()))
                throw ApiException.conflict("HELP_ALREADY_RESOLVED","Resolved help requests remain in history.");
            jdbc.update("UPDATE chef_onboarding_help SET status=?,reviewed_by=?,reviewed_at=now() WHERE id=?",request.status(),admin.identityId(),id);
            jdbc.update("INSERT INTO chef_onboarding_help_audit(id,help_id,actor_id,old_status,new_status) VALUES (?,?,?,?,?)",
                UUID.randomUUID(),id,admin.identityId(),previous.status(),request.status());
        }
        return jdbc.query(HELP+"WHERE id=?",this::mapHelp,id).getFirst();
    }

    private static Details existingDetails(in.craves.userchef.web.ApiDtos.ChefApplicationResponse application) {
        if(application.id()==null) return null;
        return new Details(application.email(),application.firstName(),application.lastName(),null,null,null,
            application.addressLine1(),application.addressLine2(),application.landmark(),application.city(),
            application.state(),application.postalCode(),application.latitude(),application.longitude(),null,null,null,"en",null,panExempt(application));
    }
    /** A Chef approved before the updated onboarding is already registered. */
    private static Boolean panExempt(in.craves.userchef.web.ApiDtos.ChefApplicationResponse application) {
        return application.status()==ChefApplicationStatus.APPROVED ? Boolean.TRUE : null;
    }

    private void lock(CurrentUser user) {
        emailProjection.lockIdentity(user.identityId());
        applications.reopenIfErased(user.identityId());
        jdbc.query("SELECT id FROM chef_application WHERE identity_id=? FOR UPDATE",(rs,row)->rs.getObject(1,UUID.class),user.identityId());
    }
    private Draft find(UUID identityId,boolean lock) {
        var rows=jdbc.query("SELECT * FROM chef_onboarding_draft WHERE identity_id=?"+(lock?" FOR UPDATE":""),
            (rs,row)->new Draft(decode(rs.getString("details")),rs.getLong("version"),rs.getBoolean("submitted"),rs.getString("review_status"),rs.getString("correction_reason"),rs.getString("fssai_reviewed_number"),rs.getString("terms_version"),
                rs.getString("correction_sections")==null ? List.of() : List.of(rs.getString("correction_sections").split(","))),identityId);
        return rows.isEmpty()?null:rows.getFirst();
    }
    /** Help rows with the applicant's application, so reviewers can open it from the request. */
    private static final String HELP="SELECT h.*,(SELECT a.id FROM chef_application a WHERE a.identity_id=h.identity_id) AS application_id FROM chef_onboarding_help h ";
    private Help mapHelp(ResultSet rs,int row)throws SQLException {
        return new Help(rs.getObject("id",UUID.class),rs.getString("case_number"),rs.getObject("support_case_id",UUID.class),
            rs.getObject("identity_id",UUID.class),decode(rs.getString("details")),rs.getString("phone_number"),
            rs.getString("message"),rs.getString("status"),rs.getTimestamp("created_at").toInstant(),
            rs.getObject("application_id",UUID.class));
    }
    private Details decode(String value) {
        try { return json.readValue(value,Details.class); }
        catch(Exception e) { throw ApiException.conflict("ONBOARDING_STATE_UNAVAILABLE","Your saved details could not be read. Contact support."); }
    }
    private String encode(Details value) {
        try { return json.writeValueAsString(value); }
        catch(Exception e) { throw new IllegalStateException("Cannot encode onboarding details"); }
    }
    /** chef_application stores NUMERIC(9,6); map pins carry 7+ decimals, which made submit fail to confirm the saved kitchen. */
    static java.math.BigDecimal coordinate(java.math.BigDecimal value) {
        return value==null || value.scale()<=6 ? value : value.setScale(6,java.math.RoundingMode.HALF_UP);
    }
    static boolean sameCoordinate(java.math.BigDecimal left,java.math.BigDecimal right) {
        return left==null ? right==null : right!=null && coordinate(left).compareTo(coordinate(right))==0;
    }
    private static String trim(String value) { return value==null || value.isBlank()?null:value.trim(); }
    private void requireEnabled() {
        if(!enabled) throw ApiException.notFound("ONBOARDING_NOT_ENABLED","The new Chef onboarding flow is not enabled.");
    }
    static void requireApplicant(CurrentUser user) {
        if(user==null || user.identityId()==null || user.phoneNumber()==null || !user.hasAnyRole("CUSTOMER","CHEF"))
            throw ApiException.forbidden("APPLICANT_ACCESS_REQUIRED","Sign in with your verified Craves phone number.");
    }
    static void requireAdmin(CurrentUser user) {
        if(user==null || !user.hasAnyRole("PLATFORM_ADMIN","CHEF_ADMIN","COMPLIANCE_ADMIN"))
            throw ApiException.forbidden("ONBOARDING_ADMIN_REQUIRED","Chef onboarding administrator access is required.");
    }
    static void requireEditor(CurrentUser user) {
        if(user==null || !user.hasAnyRole("PLATFORM_ADMIN","CHEF_ADMIN"))
            throw ApiException.forbidden("ONBOARDING_EDITOR_REQUIRED","Chef onboarding editor access is required.");
    }
    private record Draft(Details details,long version,boolean submitted,String reviewStatus,String reason,String reviewedFssai,String termsVersion,List<String> sections) {}
    private CallbackRequest latestCallback(UUID identityId) {
        var rows=jdbc.query("SELECT case_number,status,created_at FROM chef_onboarding_help WHERE identity_id=? ORDER BY created_at DESC,id DESC LIMIT 1",
            (rs,row)->new CallbackRequest(rs.getString("case_number"),rs.getString("status"),rs.getTimestamp("created_at").toInstant()),identityId);
        return rows.isEmpty()?null:rows.getFirst();
    }
    private ReviewProgress progress(Draft draft,in.craves.userchef.web.ApiDtos.ChefApplicationResponse application) {
        String status=application.status()==ChefApplicationStatus.APPROVED?"APPROVED":application.status()==ChefApplicationStatus.REJECTED?"REJECTED":draft==null?"DRAFT":draft.reviewStatus();
        if(draft!=null && "MORE_INFORMATION_REQUIRED".equals(draft.reviewStatus())) status=draft.reviewStatus();
        boolean correctable="DRAFT".equals(status) || "MORE_INFORMATION_REQUIRED".equals(status);
        return new ReviewProgress(status,draft==null?application.rejectionReason():draft.reason(),correctable?"EDIT_APPLICATION":"VIEW_STATUS",
            draft!=null && draft.reviewedFssai()!=null && Objects.equals(draft.reviewedFssai(),draft.details().fssaiNumber()),TERMS_VERSION,
            draft!=null && "MORE_INFORMATION_REQUIRED".equals(status) ? draft.sections() : List.of());
    }
    @Transactional
    public State reviewAction(CurrentUser admin,UUID applicationId,ReviewAction request) {
        requireEnabled();requireAdmin(admin);
        var application=applications.getApplicationForAdmin(admin,applicationId);
        jdbc.query("SELECT id FROM chef_application WHERE id=? FOR UPDATE",(rs,row)->rs.getObject(1,UUID.class),applicationId);
        applications.requireNotErased(applicationId);
        var draft=find(application.identityId(),true);
        if(draft==null || request==null || request.expectedVersion()==null || request.expectedVersion()!=draft.version())
            throw ApiException.conflict("ONBOARDING_VERSION_CHANGED","Reload this application before reviewing.");
        if((application.status()==ChefApplicationStatus.APPROVED && !"VERIFY_FSSAI".equals(request.action())) || !draft.submitted())
            throw ApiException.conflict("APPLICATION_NOT_REVIEWABLE","Only a submitted, unapproved application can be reviewed.");
        String action=Objects.toString(request.action(),"");
        if(!java.util.Set.of("START_REVIEW","REQUEST_INFORMATION","VERIFY_FSSAI").contains(action))
            throw ApiException.badRequest("REVIEW_ACTION_INVALID","Choose a supported review action.");
        String reason=trim(request.reason());
        if(!"START_REVIEW".equals(action) && (reason==null || reason.length()<3 || reason.length()>2000))
            throw ApiException.badRequest("REVIEW_REASON_REQUIRED","Record the correction reason or FSSAI verification evidence using 3 to 2000 characters.");
        String sections=null;
        if("REQUEST_INFORMATION".equals(action)) {
            var chosen=request.sections()==null ? List.<String>of() : request.sections();
            var allowed=ChefOnboardingPolicy.SECTIONS.stream().filter(section -> bankEnrollmentRequired || !"bank".equals(section)).toList();
            if(chosen.isEmpty() || chosen.stream().anyMatch(section -> section==null || !allowed.contains(section)))
                throw ApiException.badRequest("REVIEW_SECTIONS_REQUIRED","Choose the sections the Chef must update.");
            sections=String.join(",",allowed.stream().filter(chosen::contains).toList());
        }
        if(application.status()==ChefApplicationStatus.REJECTED && !"REQUEST_INFORMATION".equals(action))
            throw ApiException.conflict("APPLICATION_REOPEN_REQUIRED","Request corrections before reviewing a rejected application.");
        if(application.status()==ChefApplicationStatus.REJECTED) {
            jdbc.update("INSERT INTO chef_onboarding_action_audit(id,identity_id,actor_id,action,version,reason,snapshot) SELECT ?,d.identity_id,?,'APPLICATION_REOPENED',d.version,?,jsonb_build_object('application',to_jsonb(a),'details',d.details) FROM chef_onboarding_draft d JOIN chef_application a ON a.id=d.application_id WHERE a.id=?",UUID.randomUUID(),admin.identityId(),reason,applicationId);
            jdbc.update("UPDATE chef_application SET status='PENDING',updated_at=now() WHERE id=? AND status='REJECTED'",applicationId);
        }
        if("VERIFY_FSSAI".equals(action)) {
            if(!Objects.equals(request.fssaiNumber(),draft.details().fssaiNumber()) || request.fssaiNumber()==null || !request.fssaiNumber().matches("[0-9]{14}"))
                throw ApiException.conflict("FSSAI_NUMBER_CHANGED","Review the current saved FSSAI number.");
            jdbc.update("UPDATE chef_onboarding_draft SET fssai_reviewed_number=?,fssai_reviewed_by=?,fssai_reviewed_at=now(),fssai_review_evidence=?,version=version+1,updated_at=now() WHERE identity_id=?",request.fssaiNumber(),admin.identityId(),reason,application.identityId());
            // Same outbox as the approval notice (ReviewEventBuffer): the Chef learns that dishes can go live now.
            jdbc.update("INSERT INTO notification_outbox(event_key,event_type,aggregate_type,aggregate_id,user_identity_id,user_role,channel,template_code,title,body,target_type,target_id,payload) " +
                "VALUES (?,'CHEF_FSSAI_VERIFIED','CHEF_APPLICATION',?,?,'CHEF','IN_APP','CHEF_FSSAI_VERIFIED_IN_APP','FSSAI number verified'," +
                "'Craves has verified your FSSAI number. You can now make your dishes live.','CHEF_APPLICATION',?,jsonb_build_object('applicationId',?::text)) ON CONFLICT (event_key) DO NOTHING",
                "chef-fssai-verified-"+applicationId+"-"+request.fssaiNumber(),applicationId,application.identityId(),applicationId,applicationId.toString());
        } else {
            jdbc.update("UPDATE chef_onboarding_draft SET review_status=?,correction_reason=?,correction_sections=?,submitted=CASE WHEN ?='REQUEST_INFORMATION' THEN false ELSE submitted END,version=version+1,updated_at=now() WHERE identity_id=?",
                "START_REVIEW".equals(action)?"UNDER_REVIEW":"MORE_INFORMATION_REQUIRED",reason,sections,action,application.identityId());
        }
        String note=sections==null ? reason : "["+sections+"] "+reason;
        audit(application.identityId(),admin.identityId(),action,note==null || note.length()<=2000 ? note : note.substring(0,2000));
        return review(admin,applicationId);
    }
    public Playback documentPreview(CurrentUser user,UUID id) {
        requireApplicant(user);
        var documents=applications.listMyApplicationEvidence(user);
        var document=documents.stream().filter(d->id.equals(d.id())).findFirst()
            .orElseThrow(()->ApiException.notFound("DOCUMENT_NOT_FOUND","Upload was not found."));
        return storage.previewKycDocument(document.blobName(),document.contentType());
    }
    @Transactional
    public State removeDocument(CurrentUser user,UUID id,Long expectedVersion) {
        requireEnabled();requireApplicant(user);lock(user);
        var draft=find(user.identityId(),true);
        if(draft!=null && draft.submitted() && !"MORE_INFORMATION_REQUIRED".equals(draft.reviewStatus()) &&
            expectedVersion!=null && TERMS_VERSION.equals(draft.termsVersion())) {
            Long submittedVersion=jdbc.queryForObject("SELECT max(version) FROM chef_onboarding_action_audit WHERE identity_id=? AND action='SUBMITTED'",Long.class,user.identityId());
            if(submittedVersion!=null && expectedVersion==submittedVersion-1) return mine(user);
        }
        if(draft==null || expectedVersion==null || expectedVersion!=draft.version())
            throw ApiException.conflict("ONBOARDING_VERSION_CHANGED","Reload your saved application before removing an upload.");
        if(draft.submitted() && !"MORE_INFORMATION_REQUIRED".equals(draft.reviewStatus()))
            throw ApiException.conflict("ONBOARDING_ALREADY_SUBMITTED","Submitted uploads are locked during review.");
        var document=applications.listMyApplicationEvidence(user).stream().filter(d->id.equals(d.id())).findFirst()
            .orElseThrow(()->ApiException.notFound("DOCUMENT_NOT_FOUND","Upload was not found."));
        if("APPROVED".equals(document.status())) throw ApiException.conflict("DOCUMENT_ALREADY_APPROVED","An approved upload cannot be removed.");
        jdbc.update("INSERT INTO chef_onboarding_document_history(id,document_id,identity_id,action,snapshot) SELECT ?,id,identity_id,'REMOVED',to_jsonb(d) FROM chef_kyc_document d WHERE id=? AND identity_id=?",UUID.randomUUID(),id,user.identityId());
        jdbc.update("UPDATE chef_kyc_document SET removed_at=now(),updated_at=now() WHERE id=? AND identity_id=?",id,user.identityId());
        jdbc.update("UPDATE chef_onboarding_draft SET version=version+1,updated_at=now() WHERE identity_id=?",user.identityId());
        audit(user.identityId(),user.identityId(),"UPLOAD_REMOVED",document.documentType().name());
        return mine(user);
    }
    private void audit(UUID identity,UUID actor,String action,String reason) {
        jdbc.update("INSERT INTO chef_onboarding_action_audit(id,identity_id,actor_id,action,version,reason,snapshot) SELECT ?,identity_id,?,?,version,?,details FROM chef_onboarding_draft WHERE identity_id=?",
            UUID.randomUUID(),actor,action,reason,identity);
    }
}

