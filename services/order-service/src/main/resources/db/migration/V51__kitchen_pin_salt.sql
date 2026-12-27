-- Customers see a kitchen 100 m from where it really is, because chefs cook at home. The direction comes from this random value
-- and the kitchen's id. It must never change (every pin would move, and two pins give the real place away) or leave the server.
CREATE TABLE IF NOT EXISTS order_schema.kitchen_pin_salt (
    only_row BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (only_row),
    salt UUID NOT NULL DEFAULT gen_random_uuid()
);

INSERT INTO order_schema.kitchen_pin_salt DEFAULT VALUES ON CONFLICT DO NOTHING;
