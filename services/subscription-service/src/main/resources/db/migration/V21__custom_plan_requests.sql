CREATE TABLE subscription_schema.plan_request (
    id UUID PRIMARY KEY,
    customer_identity_id UUID NOT NULL,
    customer_first_name VARCHAR(100) NOT NULL,
    customer_area VARCHAR(160),
    delivery_address_id UUID NOT NULL,
    billing_period VARCHAR(30) NOT NULL CHECK (billing_period IN ('WEEKLY','FORTNIGHTLY','MONTHLY')),
    status VARCHAR(30) NOT NULL CHECK (status IN ('WAITING','READY_TO_PAY','STARTED','REJECTED','CANCELLED','EXPIRED')),
    close_reason VARCHAR(40) CHECK (close_reason IN ('CHEF_REJECTED','CUSTOMER_CANCELLED','CUSTOMER_TIMEOUT','PAYMENT_TIMEOUT')),
    currency VARCHAR(3) NOT NULL DEFAULT 'INR',
    pay_by TIMESTAMPTZ,
    start_date DATE,
    group_id UUID,
    enrollment_key VARCHAR(120) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_at TIMESTAMPTZ,
    CONSTRAINT ux_plan_request_enrollment UNIQUE (customer_identity_id, enrollment_key)
);
CREATE UNIQUE INDEX ux_plan_request_one_open ON subscription_schema.plan_request (customer_identity_id)
    WHERE status IN ('WAITING','READY_TO_PAY');
CREATE INDEX ix_plan_request_ready ON subscription_schema.plan_request (pay_by) WHERE status = 'READY_TO_PAY';

CREATE TABLE subscription_schema.plan_request_meal (
    id UUID PRIMARY KEY,
    request_id UUID NOT NULL REFERENCES subscription_schema.plan_request(id),
    iso_day_of_week SMALLINT NOT NULL CHECK (iso_day_of_week BETWEEN 1 AND 6),
    meal_slot_code VARCHAR(40) NOT NULL CHECK (meal_slot_code IN ('BREAKFAST','LUNCH','DINNER')),
    chef_identity_id UUID NOT NULL,
    kitchen_id UUID NOT NULL,
    kitchen_name VARCHAR(200) NOT NULL,
    menu_item_id UUID NOT NULL,
    item_name VARCHAR(200) NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
    unit_price NUMERIC(10,2) NOT NULL CHECK (unit_price >= 0),
    status VARCHAR(30) NOT NULL CHECK (status IN ('WAITING_CHEF','ACCEPTED','SUGGESTED','SWAP_ASKED','REJECTED','REPLACED')),
    answer_by TIMESTAMPTZ,
    replacement_used BOOLEAN NOT NULL DEFAULT FALSE,
    suggestion_used BOOLEAN NOT NULL DEFAULT FALSE,
    replaces_meal_id UUID REFERENCES subscription_schema.plan_request_meal(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_plan_request_meal_request ON subscription_schema.plan_request_meal (request_id);
CREATE INDEX ix_plan_request_meal_chef ON subscription_schema.plan_request_meal (chef_identity_id, status);
CREATE INDEX ix_plan_request_meal_due ON subscription_schema.plan_request_meal (answer_by)
    WHERE status IN ('WAITING_CHEF','SUGGESTED','SWAP_ASKED','REJECTED');

CREATE TABLE subscription_schema.plan_request_suggestion (
    id UUID PRIMARY KEY,
    meal_id UUID NOT NULL REFERENCES subscription_schema.plan_request_meal(id),
    menu_item_id UUID,
    item_name VARCHAR(200),
    unit_price NUMERIC(10,2),
    iso_day_of_week SMALLINT CHECK (iso_day_of_week BETWEEN 1 AND 6),
    meal_slot_code VARCHAR(40) CHECK (meal_slot_code IN ('BREAKFAST','LUNCH','DINNER')),
    swap_with_meal_id UUID REFERENCES subscription_schema.plan_request_meal(id),
    note VARCHAR(200),
    status VARCHAR(30) NOT NULL CHECK (status IN ('WAITING_CUSTOMER','WAITING_OTHER_CHEF','ACCEPTED','DECLINED','EXPIRED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_plan_request_suggestion_changes CHECK (menu_item_id IS NOT NULL OR iso_day_of_week IS NOT NULL),
    CONSTRAINT ck_plan_request_suggestion_slot_pair CHECK ((iso_day_of_week IS NULL) = (meal_slot_code IS NULL)),
    CONSTRAINT ck_plan_request_suggestion_dish CHECK ((menu_item_id IS NULL) = (unit_price IS NULL) AND (menu_item_id IS NULL) = (item_name IS NULL))
);
CREATE UNIQUE INDEX ux_plan_request_suggestion_open ON subscription_schema.plan_request_suggestion (meal_id)
    WHERE status IN ('WAITING_CUSTOMER','WAITING_OTHER_CHEF');

CREATE TABLE subscription_schema.plan_request_event (
    id UUID PRIMARY KEY,
    request_id UUID NOT NULL REFERENCES subscription_schema.plan_request(id),
    meal_id UUID,
    actor_identity_id UUID,
    actor_role VARCHAR(20) NOT NULL CHECK (actor_role IN ('CUSTOMER','CHEF','SYSTEM')),
    action VARCHAR(40) NOT NULL,
    detail JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_plan_request_event_request ON subscription_schema.plan_request_event (request_id, created_at);
