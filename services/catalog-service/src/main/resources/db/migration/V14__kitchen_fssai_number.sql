-- The chef's FSSAI number as the desk verified it in user-chef, shown on the kitchen's public page.
ALTER TABLE catalog_schema.kitchen_profile ADD COLUMN fssai_number varchar(14);
