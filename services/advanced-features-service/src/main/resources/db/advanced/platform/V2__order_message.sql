-- What Order service must be told about an order: an agreed change or a dispute's refund to apply, and in-app notices for the
-- customer or the chef. Written in the same transaction as the decision and sent by OrderMessages until Order service took it.
-- kind: ORDER_CHANGED or DISPUTE_RESOLVED (id: the amendment or dispute), or the notice's name. order_id is the party
-- request for path party-notices. payload holds no text anyone typed; a party notice names the customer's account id. Sent rows go
-- after 30 days.
CREATE TABLE adv_platform.order_message (
    id               uuid         NOT NULL,
    kind             varchar(40)  NOT NULL,
    order_id         uuid         NOT NULL,
    path             varchar(20)  NOT NULL CHECK (path IN ('changes', 'notices', 'party-notices')),
    payload          jsonb        NOT NULL,
    state            varchar(8)   NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING', 'DONE', 'DROPPED', 'REVIEW')),
    attempts         integer      NOT NULL DEFAULT 0,
    next_attempt_at  timestamptz  NOT NULL DEFAULT now(),
    last_code        varchar(80),
    created_at       timestamptz  NOT NULL DEFAULT now(),
    PRIMARY KEY (id, kind)
);
CREATE INDEX order_message_due_idx ON adv_platform.order_message (next_attempt_at) WHERE state = 'PENDING';
CREATE INDEX order_message_order_idx ON adv_platform.order_message (order_id);
