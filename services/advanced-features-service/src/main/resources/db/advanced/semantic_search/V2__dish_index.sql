-- E09: our own dish search index. What a search needs to know of every dish that Catalog has on sale; DishIndexer keeps it equal to Catalog and
-- every replica searches its own copy in memory. It can be emptied at any time: the next run fills it again.
-- The kitchen's place is for the distance filter only and never goes into an answer or a log.
CREATE TABLE adv_semantic_search.dish (
    dish_id       uuid              PRIMARY KEY,
    kitchen_name  text,
    item_name     text,
    description   text,
    category      text,
    food_type     text,
    spice_level   text,
    price_paise   bigint,
    latitude      double precision  NOT NULL,
    longitude     double precision  NOT NULL,
    content_hash  char(64)          NOT NULL,
    text_hash     char(64),         -- the text and model the embedding was made from
    embedding     real[],           -- null until the text is embedded
    CHECK ((text_hash IS NULL) = (embedding IS NULL))
);
