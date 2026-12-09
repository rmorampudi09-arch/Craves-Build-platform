-- M28e payment offers (additive; every existing promotion keeps taking any payment through the empty defaults).
-- payment_methods: UPI, CARD, NETBANKING, WALLET (empty = any). upi_apps: staff app codes such as PHONEPE (empty = any UPI app).
-- card_networks and card_bin_prefixes (4 to 8 leading card digits, a bank's range): empty = any card.
ALTER TABLE adv_promotions.promotion
    ADD COLUMN payment_methods    text[] NOT NULL DEFAULT '{}' CHECK (payment_methods <@ ARRAY['UPI', 'CARD', 'NETBANKING', 'WALLET']::text[]),
    ADD COLUMN upi_apps           text[] NOT NULL DEFAULT '{}' CHECK (cardinality(upi_apps) <= 20),
    ADD COLUMN card_networks      text[] NOT NULL DEFAULT '{}' CHECK (card_networks <@ ARRAY['VISA', 'MASTERCARD', 'RUPAY', 'AMEX', 'DINERS']::text[]),
    ADD COLUMN card_bin_prefixes  text[] NOT NULL DEFAULT '{}' CHECK (cardinality(card_bin_prefixes) <= 200);

-- What the customer said at reserve, kept only for payment-limited offers; checkout and Finance compare it with the real payment.
-- Never a full card number: the first 6 to 8 digits at most. The app and card digits are cleared when the person is erased.
ALTER TABLE adv_promotions.redemption
    ADD COLUMN payment_method        varchar(10) CHECK (payment_method IN ('UPI', 'CARD', 'NETBANKING', 'WALLET')),
    ADD COLUMN payment_upi_app       varchar(30),
    ADD COLUMN payment_card_network  varchar(10) CHECK (payment_card_network IN ('VISA', 'MASTERCARD', 'RUPAY', 'AMEX', 'DINERS')),
    ADD COLUMN payment_card_bin      varchar(8) CHECK (payment_card_bin ~ '^[0-9]{6,8}$');
