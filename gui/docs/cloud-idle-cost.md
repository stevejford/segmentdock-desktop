# Cloud allocation follows cloud work

Opening SegmentDock or using a Local thread no longer asks the website to warm spare cloud sandboxes. Service startup does not prewarm a recent cloud project. The existing `POST /api/v1/cloudroom/account/activity` endpoint still validates its empty body and returns `{ "ok": true }`, but performs no cloud allocation or credential synchronization.

Explicit cloud project setup, opening or typing in a cloud thread, sending cloud work, and opening its terminal retain their normal setup and wake paths. Background discovery can still list awake sandboxes without waking sleeping ones. Existing work and previews are not interrupted by this desktop change.

The website remains responsible for determining when an idle sandbox can be checkpointed and stopped. Removing desktop prewarm requests does not itself prove that existing provider resources have stopped or stopped accruing charges.
