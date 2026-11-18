# Cloud owner access recovery

The signed-in owner workspace is `677b6562-99c5-4190-9398-19eae0b009bf`. Earlier founder exemptions were attached to different workspace UUIDs. The desktop could authenticate but its Cloud allocation was closed, leaving new chats in a retry loop.

The production configuration now includes this verified workspace in runtime quota exemptions, personal billing exemptions, and the reviewed runtime admissions/policies maps. Existing owner entries and other workspace policies are preserved. Quota exemption does not remove provider capacity, checkpoint, accounting, or safe shutdown controls.

The configuration-only release is Worker version `4470d532-bbba-488e-b8ab-cb2692104d66`. Independent authenticated readback confirmed open admission, `quotaExempt: true`, no allocation expiry, and no remaining-usage cap. Two previously queued chats received Cloud session IDs, delivered their queues, and produced completed assistant replies. The container application configuration was unchanged.

Desktop regression changes classify closed, future, and expired allocations as actionable refusals rather than network failures. Sandbox cooldown retains the original error code and message. Network failures and temporary capacity shortages remain retryable. These desktop changes are staged for the next restart; the running desktop was not interrupted.

Five focused regression tests pass, and the app/server/desktop build and typechecks pass. The broader sandbox suite currently reports three failures: an initial-start timeout, a VM harness expectation, and a fixture still expecting Cloudroom wording instead of SegmentDock. These are not reported as passing.
