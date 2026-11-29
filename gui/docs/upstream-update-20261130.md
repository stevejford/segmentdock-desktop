# Antigravity fixes from Cloudroom v176

Cloudroom v176 and Core 0.1.133 are published at upstream commit 3a76642c.

This backport brings over Antigravity's native local compaction outcomes and complete quota-notice handling. It recognizes the individual and third-party quota reply formats while preserving the existing structured ACP error classification. An empty or failed compaction leaves the context meter intact. The configured agy 1.5.14 completed /compact in a fresh, isolated session through the packaged provider worker. The 362-test ACP bridge suite and its typecheck passed against SegmentDock’s main branch plus these changes. A separate live CLI request to Gemini 4 Neon returned the expected reply using the existing Google sign-in.

Hosted context reporting and compaction are tracked in the separate SegmentDock Cloud integration branch.

[Cloudroom v176 release](https://github.com/davidondrej/cloudroom/releases/tag/gui-v176)
