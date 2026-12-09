-- M28d dish offers, buy X get Y and free delivery (additive; every existing promotion keeps working exactly as before).
-- menu_item_ids: empty = every dish of the promotion's kitchens; otherwise only these dishes count towards the minimum and the discount.
-- BUY_X_GET_Y: for every buy_quantity + free_quantity units of the chosen dishes, the cheapest free_quantity units are free.
-- FREE_DELIVERY: the discount is the order's delivery fee as checkout sends it, capped by max_discount_paise when set.
-- The constraint names are the ones PostgreSQL gave V1's unnamed checks (checked on PostgreSQL 16); a different name fails this
-- migration loudly (the new revision never becomes healthy and the release rolls back) instead of keeping the old checks.
ALTER TABLE adv_promotions.promotion
    DROP CONSTRAINT promotion_discount_kind_check,
    DROP CONSTRAINT promotion_check1;
ALTER TABLE adv_promotions.promotion
    ALTER COLUMN discount_kind TYPE varchar(13),
    ADD COLUMN menu_item_ids  uuid[]   NOT NULL DEFAULT '{}' CHECK (cardinality(menu_item_ids) <= 50),
    ADD COLUMN buy_quantity   integer  CHECK (buy_quantity BETWEEN 1 AND 20),
    ADD COLUMN free_quantity  integer  CHECK (free_quantity BETWEEN 1 AND 20),
    ADD CONSTRAINT promotion_discount_kind_check CHECK (discount_kind IN ('PERCENT', 'FLAT', 'BUY_X_GET_Y', 'FREE_DELIVERY')),
    ADD CONSTRAINT promotion_kind_terms CHECK (
           (discount_kind = 'PERCENT' AND percent_off IS NOT NULL AND flat_paise IS NULL)
        OR (discount_kind = 'FLAT' AND flat_paise IS NOT NULL AND percent_off IS NULL AND max_discount_paise IS NULL)
        OR (discount_kind = 'BUY_X_GET_Y' AND percent_off IS NULL AND flat_paise IS NULL AND cardinality(menu_item_ids) >= 1)
        OR (discount_kind = 'FREE_DELIVERY' AND percent_off IS NULL AND flat_paise IS NULL AND max_discount_paise IS NOT NULL
            AND cardinality(menu_item_ids) = 0)),
    ADD CONSTRAINT promotion_quantities_for_buy_x_get_y CHECK (
        (discount_kind = 'BUY_X_GET_Y') = (buy_quantity IS NOT NULL) AND (discount_kind = 'BUY_X_GET_Y') = (free_quantity IS NOT NULL));
