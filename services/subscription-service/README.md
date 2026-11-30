# Craves Subscription Service

Spring Boot 3 / Java 21 service for Craves prepaid meal subscription foundations.

## Purpose

This module replaces the temporary Azure Container Apps quickstart placeholder for `ca-craves-subscription-service-p` with a real Craves service.

The MVP foundation covers:

```text
Subscription plans
Customer subscription records
Subscription lifecycle status tracking
Health/metrics endpoints
Craves JWT validation
Flyway migration into subscription_schema
```

## Important business-rule note

This module intentionally does not invent final product rules for:

```text
subscription pricing strategy
unused meal credits
chef payout calculation
holiday handling
refund/cancellation cutoffs
automatic renewal mandates
```

Those remain Product/Finance/Operations decisions.

## Main endpoints

```text
GET   /actuator/health
GET   /api/v1/subscriptions/plans
GET   /api/v1/subscriptions/plans/{planId}
POST  /api/v1/admin/subscription-plans
GET   /api/v1/admin/subscription-plans
PATCH /api/v1/admin/subscription-plans/{planId}/status
POST  /api/v1/subscriptions
GET   /api/v1/subscriptions
GET   /api/v1/subscriptions/{subscriptionId}
PATCH /api/v1/subscriptions/{subscriptionId}/pause
PATCH /api/v1/subscriptions/{subscriptionId}/cancel
PATCH /api/v1/admin/subscriptions/{subscriptionId}/status/{status}
```

## Custom plan requests

A customer builds a plan of their own: chosen dishes for chosen days and slots (Monday to Saturday; breakfast, lunch, dinner), one chef per meal, for 1, 2 or 4 weeks. Each chef accepts, suggests a change or rejects their own meals; the customer answers swaps and the price is fixed when the request is sent. Release 1 stops at READY_TO_PAY; payment is release 2. Keep the switch off in production until release 2 and the app are out.

Environment variables (default in brackets):

```text
CRAVES_SUBSCRIPTION_CUSTOM_PLANS_ENABLED=false           switch; off = every route below except plan-requests/config answers 404 CUSTOM_PLANS_DISABLED
CRAVES_SUBSCRIPTION_CUSTOM_PLANS_CHEF_ANSWER_HOURS=24
CRAVES_SUBSCRIPTION_CUSTOM_PLANS_CUSTOMER_ANSWER_HOURS=24
CRAVES_SUBSCRIPTION_CUSTOM_PLANS_PAY_HOURS=24
CRAVES_SUBSCRIPTION_CUSTOM_PLANS_SWEEP_ENABLED=true      deadline worker (CustomPlanDeadlineWorker)
CRAVES_NOTIFICATION_INTERNAL_BASE_URL=                   notification-service base URL for notices (empty = no notices)
CRAVES_NOTIFICATION_INTERNAL_KEY=                        internal access value for notification-service
```

The sweep runs whenever the feature is on; switch it off only to stop deadline handling in an emergency.

Notices are sent on a small background queue (2 threads, 200 queued) with 2 s connect and 5 s read timeouts. If the queue is full a notice is dropped with a warning. Internal-auth callers (`CRAVES_INTERNAL_AUTH_*`) are unchanged.

New routes (must be published on the production gateway):

```text
Customer
GET   /api/v1/subscriptions/plan-requests/config
GET   /api/v1/subscriptions/plan-requests/eligible-chefs
POST  /api/v1/subscriptions/plan-requests
GET   /api/v1/subscriptions/plan-requests/mine
GET   /api/v1/subscriptions/plan-requests/{requestId}
POST  /api/v1/subscriptions/plan-requests/{requestId}/meals/{mealId}/suggestion/answer
POST  /api/v1/subscriptions/plan-requests/{requestId}/meals/{mealId}/replace
POST  /api/v1/subscriptions/plan-requests/{requestId}/cancel

Chef
GET   /api/v1/chef/plan-requests
GET   /api/v1/chef/plan-requests/{requestId}
POST  /api/v1/chef/plan-requests/{requestId}/meals/{mealId}/accept
GET   /api/v1/chef/plan-requests/{requestId}/meals/{mealId}/week
POST  /api/v1/chef/plan-requests/{requestId}/meals/{mealId}/suggest
POST  /api/v1/chef/plan-requests/{requestId}/swaps/{suggestionId}/answer
POST  /api/v1/chef/plan-requests/{requestId}/meals/{mealId}/reject
```

## Environment variables

These are passed from Azure DevOps pipeline / Container App environment. Do not paste secret values into chat.

```text
SERVER_PORT=8080
SPRING_PROFILES_ACTIVE=prod
SPRING_DATASOURCE_URL=$(POSTGRES_BUSINESS_DB_URL)
SPRING_DATASOURCE_USERNAME=$(POSTGRES_BUSINESS_DB_USER)
SPRING_DATASOURCE_PASSWORD=$(POSTGRES_BUSINESS_DB_PASSWORD)
CRAVES_JWT_VERIFICATION_PEM_BASE64=$(CRAVES_JWT_VERIFICATION_PEM_BASE64)
CRAVES_JWT_ISSUER=https://api.craves.in/auth
CRAVES_JWT_AUDIENCE=craves-api
```

## Local run

```bash
mvn -B clean package
java -jar target/subscription-service-0.1.0-SNAPSHOT.jar
```

Local PostgreSQL must contain `craves_business_db`. Flyway creates `subscription_schema` and the initial tables.

## Azure deployment

Use `azure-pipelines-subscription-service.yml`.

Important: the existing Container App placeholder currently used target port 80. This pipeline updates ingress target port to 8080 to match Spring Boot services.
