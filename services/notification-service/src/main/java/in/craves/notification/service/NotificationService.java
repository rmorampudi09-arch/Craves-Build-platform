package in.craves.notification.service;

import in.craves.notification.api.AppNoticePageResponse;
import in.craves.notification.api.AppNoticeResponse;
import in.craves.notification.api.CreateNotificationRequest;
import in.craves.notification.api.NotificationRequestResponse;
import in.craves.notification.api.UnreadCountResponse;
import in.craves.notification.domain.AppNoticeCursor;
import in.craves.notification.domain.NotificationChannel;
import in.craves.notification.domain.NotificationStatus;
import in.craves.notification.repository.NotificationRepository;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class NotificationService {
    private static final String EMAIL_KEY_SUFFIX = "-email";
    private static final String SMS_KEY_SUFFIX = "-sms";
    private static final String PUSH_KEY_SUFFIX = "-push";
    private static final Pattern CHANNEL_AND_INBOX = Pattern.compile(":IN_APP(:[A-Z]+)?$");
    private static final int MAX_INBOX_PAGE_SIZE = 100;
    private static final int MAX_CURSOR_LENGTH = 512;
    private static final Set<String> INBOX_ROLES = Set.of("CHEF", "CUSTOMER");

    private final NotificationRepository repository;
    private final ImportantEmailPolicyProperties importantEmailPolicy;
    private final SmsPolicyProperties smsPolicy;
    private final PushPolicyProperties pushPolicy;

    /** SMS and push stay off. */
    public NotificationService(
        NotificationRepository repository,
        ImportantEmailPolicyProperties importantEmailPolicy
    ) {
        this(repository, importantEmailPolicy, new SmsPolicyProperties(), new PushPolicyProperties());
    }

    @org.springframework.beans.factory.annotation.Autowired
    public NotificationService(
        NotificationRepository repository,
        ImportantEmailPolicyProperties importantEmailPolicy,
        SmsPolicyProperties smsPolicy,
        PushPolicyProperties pushPolicy
    ) {
        this.repository = repository;
        this.importantEmailPolicy = importantEmailPolicy;
        this.smsPolicy = smsPolicy;
        this.pushPolicy = pushPolicy;
    }

    @Transactional
    public NotificationRequestResponse create(CreateNotificationRequest request) {
        NotificationRequestResponse response = repository.findByRequestKey(request.requestKey())
            .orElseGet(() -> createNew(request));
        NotificationChannel channel = request.channel() == null
            ? NotificationChannel.IN_APP
            : request.channel();
        if (importantEmailPolicy.shouldFanOut(request, channel)) {
            createImportantEmailCopy(request);
        }
        if (smsPolicy.shouldFanOut(request, channel)) {
            createSmsCopy(request);
        }
        return response;
    }

    /** Handbook 082: the same event as a transactional SMS; the text comes from its DLT template, never from title or body. */
    private void createSmsCopy(CreateNotificationRequest request) {
        String smsRequestKey = suffixedKey(request.requestKey(), SMS_KEY_SUFFIX);
        if (repository.findByRequestKey(smsRequestKey).isPresent()) {
            return;
        }
        createNew(new CreateNotificationRequest(
            smsRequestKey,
            request.sourceService(),
            request.eventType(),
            request.userId(),
            request.userRole(),
            NotificationChannel.SMS,
            request.templateCode(),
            null,
            request.title(),
            request.body(),
            request.targetType(),
            request.targetId(),
            request.payload(),
            request.priority()
        ));
    }

    private void createImportantEmailCopy(CreateNotificationRequest request) {
        String emailRequestKey = emailRequestKey(request.requestKey());
        if (repository.findByRequestKey(emailRequestKey).isPresent()) {
            return;
        }
        CreateNotificationRequest emailRequest = new CreateNotificationRequest(
            emailRequestKey,
            request.sourceService(),
            request.eventType(),
            request.userId(),
            request.userRole(),
            NotificationChannel.EMAIL,
            emailTemplateCode(request.templateCode()),
            null,
            request.title(),
            request.body(),
            request.targetType(),
            request.targetId(),
            request.payload(),
            request.priority()
        );
        createNew(emailRequest);
    }

    private NotificationRequestResponse createNew(CreateNotificationRequest request) {
        UUID requestId = UUID.randomUUID();
        NotificationChannel channel = request.channel() == null ? NotificationChannel.IN_APP : request.channel();
        if (channel == NotificationChannel.SMS && !smsPolicy.accepts(request)) {
            throw new ResponseStatusException(
                HttpStatus.BAD_REQUEST,
                smsPolicy.isEnabled()
                    ? "No SMS template is configured for this event"
                    : "Transactional SMS is not enabled; Firebase Phone Authentication remains the OTP channel"
            );
        }
        NotificationStatus initialStatus = channel == NotificationChannel.IN_APP
            ? NotificationStatus.SENT
            : NotificationStatus.PENDING;
        CreateNotificationRequest normalized = normalizeChannel(request, channel);
        NotificationRequestResponse created = repository.insertRequest(requestId, normalized, initialStatus);
        if (channel == NotificationChannel.IN_APP) {
            repository.createAppNotice(created.id(), normalized);
            repository.insertAttempt(
                created.id(),
                channel,
                "craves-in-app",
                1,
                NotificationStatus.SENT,
                null
            );
            if (pushPolicy.shouldFanOut(normalized, channel)) {
                repository.queuePushCopy(created.id(), pushRequestKey(request.requestKey()));
            }
        }
        return repository.findByRequestKey(request.requestKey()).orElse(created);
    }

    public List<AppNoticeResponse> appNotices(UUID userId, int limit, String role) {
        return repository.findAppNotices(userId, limit, normalizeRole(role));
    }

    public AppNoticePageResponse appNoticePage(
        UUID userId,
        int limit,
        String encodedCursor,
        boolean unreadOnly,
        String role
    ) {
        validatePageSize(limit);
        AppNoticeCursor cursor = decodeCursor(encodedCursor);
        List<AppNoticeResponse> fetched = repository.findAppNoticesPage(
            userId,
            limit + 1,
            cursor,
            unreadOnly,
            normalizeRole(role)
        );
        boolean hasMore = fetched.size() > limit;
        List<AppNoticeResponse> notices = hasMore
            ? List.copyOf(fetched.subList(0, limit))
            : List.copyOf(fetched);
        String nextCursor = null;
        if (hasMore && !notices.isEmpty()) {
            AppNoticeResponse last = notices.get(notices.size() - 1);
            nextCursor = AppNoticeCursorCodec.encode(
                new AppNoticeCursor(last.createdAt(), last.id())
            );
        }
        return new AppNoticePageResponse(notices, nextCursor, hasMore);
    }

    public UnreadCountResponse unreadCount(UUID userId, String role) {
        return new UnreadCountResponse(repository.countUnreadAppNotices(userId, normalizeRole(role)));
    }

    @Transactional
    public void markRead(UUID userId, UUID noticeId) {
        repository.markRead(userId, noticeId);
    }

    @Transactional
    public void markAllRead(UUID userId, String role) {
        repository.markAllRead(userId, normalizeRole(role));
    }

    /** null (parameter absent) means no filter; anything else must be CHEF or CUSTOMER, any case. */
    private static String normalizeRole(String role) {
        if (role == null) {
            return null;
        }
        String upper = role.strip().toUpperCase(Locale.ROOT);
        if (!INBOX_ROLES.contains(upper)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "role must be CHEF or CUSTOMER");
        }
        return upper;
    }

    private static void validatePageSize(int limit) {
        if (limit <= 0 || limit > MAX_INBOX_PAGE_SIZE) {
            throw new ResponseStatusException(
                HttpStatus.BAD_REQUEST,
                "limit must be between 1 and 100"
            );
        }
    }

    private static AppNoticeCursor decodeCursor(String encodedCursor) {
        if (encodedCursor == null || encodedCursor.isBlank()) {
            return null;
        }
        if (encodedCursor.length() > MAX_CURSOR_LENGTH) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "cursor is invalid");
        }
        try {
            return AppNoticeCursorCodec.decode(encodedCursor);
        } catch (IllegalArgumentException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "cursor is invalid", ex);
        }
    }

    private static String emailRequestKey(String requestKey) {
        return suffixedKey(requestKey, EMAIL_KEY_SUFFIX);
    }

    /**
     * Auth tells one event once per inbox, and some also as its own push, with keys that end in :IN_APP:CUSTOMER, :IN_APP:CHEF and
     * :PUSH. One phone serves both inboxes, so they all share the :PUSH key and it rings once.
     */
    private static String pushRequestKey(String requestKey) {
        Matcher auth = CHANNEL_AND_INBOX.matcher(requestKey);
        return auth.find() ? auth.replaceFirst(":PUSH") : suffixedKey(requestKey, PUSH_KEY_SUFFIX);
    }

    private static String suffixedKey(String requestKey, String suffix) {
        String normalized = requestKey.trim();
        int maximumBaseLength = 160 - suffix.length();
        if (normalized.length() > maximumBaseLength) {
            normalized = normalized.substring(0, maximumBaseLength);
        }
        return normalized + suffix;
    }

    private static String emailTemplateCode(String templateCode) {
        if (templateCode == null || templateCode.isBlank()) {
            return null;
        }
        if (templateCode.endsWith("_IN_APP")) {
            return templateCode.substring(0, templateCode.length() - "_IN_APP".length()) + "_EMAIL";
        }
        return templateCode + "_EMAIL";
    }

    private static CreateNotificationRequest normalizeChannel(
        CreateNotificationRequest request,
        NotificationChannel channel
    ) {
        return new CreateNotificationRequest(
            request.requestKey(),
            request.sourceService(),
            request.eventType(),
            request.userId(),
            request.userRole(),
            channel,
            request.templateCode(),
            request.address(),
            request.title(),
            request.body(),
            request.targetType(),
            request.targetId(),
            request.payload(),
            request.priority()
        );
    }
}
