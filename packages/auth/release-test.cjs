'use strict';

// Both markers must match. A customer's name containing "test" is never enough
// to suppress integrations or make that customer eligible for cleanup.
const LEAD_PREFIX = 'ROBIN_RELEASE_TEST_';
const EMAIL_DOMAIN = '@release-test.invalid';

function isReleaseTestUser(user) {
  return String(user?.lead_id || '').startsWith(LEAD_PREFIX)
    && String(user?.email || '').toLowerCase().endsWith(EMAIL_DOMAIN);
}

// Presentation filtering is separate from the strict identity check above.
// Names and ordinary email addresses never identify a fixture by themselves.
function isTestRecord(record) {
  return isReleaseTestUser(record) || record?.is_test === true
    || record?.source_payload?.source === 'release_test'
    || [record?.contract_data, record?.source_payload, record?.payment_data]
      .some(metadata => metadata?.simulated === true || metadata?.is_test === true);
}

// Used before pagination so hidden accounts cannot inflate table totals.
const VISIBLE_USER_FILTER = `and(or(lead_id.is.null,email.is.null,lead_id.not.like.${LEAD_PREFIX}*,email.not.ilike.*${EMAIL_DOMAIN}),or(contract_data->>simulated.is.null,contract_data->>simulated.neq.true),or(contract_data->>is_test.is.null,contract_data->>is_test.neq.true))`;

module.exports = { LEAD_PREFIX, EMAIL_DOMAIN, isReleaseTestUser, isTestRecord, VISIBLE_USER_FILTER };
