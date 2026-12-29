-- From now on a Chef application needs a PAN card (TAX_ID_CARD) and a second government ID (the selected proof).
-- Chefs who already registered keep the single proof they gave: panExempt is set here, never by the applicant.
UPDATE chef_onboarding_draft d SET details = d.details || '{"panExempt": true}'::jsonb
WHERE d.submitted OR d.review_status <> 'DRAFT'
    OR EXISTS (SELECT 1 FROM chef_application a WHERE a.id = d.application_id AND a.status = 'APPROVED');

-- Unfinished applications that chose PAN: the file they uploaded becomes their PAN card.
UPDATE chef_kyc_document k SET document_type = 'TAX_ID_CARD', updated_at = now()
WHERE k.document_type = 'SELECTED_PROOF_FRONT' AND k.removed_at IS NULL
    AND EXISTS (SELECT 1 FROM chef_onboarding_draft d WHERE d.application_id = k.application_id
        AND d.details->>'proofKind' = 'PAN' AND d.details->>'panExempt' IS NULL)
    AND NOT EXISTS (SELECT 1 FROM chef_kyc_document t WHERE t.application_id = k.application_id AND t.document_type = 'TAX_ID_CARD');

-- A bank statement is no longer an ID proof: hide the file, the same way as the applicant's own Remove button.
WITH hidden AS (
    UPDATE chef_kyc_document k SET removed_at = now(), updated_at = now()
    WHERE k.document_type IN ('SELECTED_PROOF_FRONT', 'SELECTED_PROOF_BACK') AND k.removed_at IS NULL
        AND EXISTS (SELECT 1 FROM chef_onboarding_draft d WHERE d.application_id = k.application_id
            AND d.details->>'proofKind' IN ('PAN', 'BANK_STATEMENT') AND d.details->>'panExempt' IS NULL)
    RETURNING k.*
)
INSERT INTO chef_onboarding_document_history (id, document_id, identity_id, action, snapshot)
SELECT gen_random_uuid(), id, identity_id, 'REMOVED', to_jsonb(hidden) FROM hidden;

-- They choose the second ID again. The new version makes an open form reload instead of saving the old choice.
UPDATE chef_onboarding_draft SET details = details - 'proofKind' - 'proofHasBack', version = version + 1, updated_at = now()
WHERE details->>'proofKind' IN ('PAN', 'BANK_STATEMENT') AND details->>'panExempt' IS NULL;
