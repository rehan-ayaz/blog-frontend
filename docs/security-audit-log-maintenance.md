# Security log archive fix

The reported burst was reproduced: the production database contains 100
`audit.archive` events at 2026-12-26 12:11:30 UTC and 100 `audit.restore` events
at 13:29:35 UTC. Each bulk operation previously inserted one management event
per affected record. Those events were then protected from ordinary archive
actions in both the UI and API.

Bulk archive and restore now produce one summary event containing the affected
record IDs/count. Repeating a completed operation creates no extra event.
Management events can be moved to Deleted records and restored by administrators;
their original database rows remain intact during ordinary archive/restore.
The table shows the summary's affected-record count.

Database Optimizer includes a separate Archived Security Logs action. It requires
administrator access, an explicit confirmation and a matching eligible count.
It removes at most 1,000 records per run, only if the original event is older
than 90 days AND its archive marker is older than 30 days. Active/recent records
remain. Clean All excludes this operation. The cleanup is transactional, rejects
unreviewed foreign-key cascades/delete triggers, and writes one cleanup receipt
with the removed IDs. There is no automatic log deletion.

Validation used mocked authorization/privacy regressions and an actual uniquely
named disposable local PostgreSQL database. It verified a 100-record operation
creates one event, retry idempotency, management-event archive/restore, protected
recent/active records, count mismatch rollback, unknown cascading relationships,
the 1,000-row cap and unchanged application content. The fixture database was
removed after testing. No production records were changed by these tests.
