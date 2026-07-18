# Product Service fixture

This fixture models the six-intent proposal dataset. `ground-truth.json` identifies required edges, independent changes, and same-function overlap. The checked-in service represents the post-I-006 workspace with the deliberate TC-04 cache-invalidation defect.

The automated integration suite creates isolated copies and records intents at real `begin`/`end` boundaries. It verifies direct/transitive blocking, cascade preservation of an independent DTO, deterministic repair with the `CacheMetrics` contract intact, validation-before-apply, rollback, stale-plan rejection, and corrupt-object fail-closed behavior.
