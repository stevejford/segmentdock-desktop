# Antigravity ACP error classification

SegmentDock's installed Linux build was based on 55804978. The configured Antigravity command was agy 1.5.14 with the acp argument. PandaCode 0.3.140 documents that Antigravity can return ACP -32000 for sign-in, usage limits, and context failures. Its classifiers and regression fixtures informed these cases.

The installed Electron binary and provider bridge worker loaded each host bundle. A fixture named agy ran the same thread startup and prompt commands for both bundles. A pass means the bridge returned the expected category and omitted the misleading auth prefix on a confirmed limit.

| Scenario | Installed bundle | Patched bundle |
| --- | --- | --- |
| Startup -32000 with RESOURCE_EXHAUSTED and reset text | Sign-in | Usage limit |
| Startup HTTP 429 | Generic | Usage limit |
| Startup depleted credits | Sign-in | Usage limit |
| Startup individual quota | Generic | Usage limit |
| Startup weekly quota | Generic | Usage limit |
| Startup context window limit | Sign-in | Context limit |
| Explicit Google sign-in | Sign-in | Sign-in |
| Unrelated startup -32000 | Generic | Generic |
| Prompt throttling | Generic | Usage limit |
| Prompt depleted credits | Generic | Usage limit |
| Prompt context length failure | Generic | Context limit |
| Unrelated prompt failure | Generic | Generic |

The original passed 3 of 12 cases. The patched bundle passed 12 of 12 and opened an empty session with the installed Antigravity CLI. No inference request was sent during the live check. Bridge tests also cover trailing quota banners, benign examples in assistant prose, and a successful follow-up after a rejected prompt. The error from the user's original failed turn was unavailable, so this evaluation does not establish which upstream failure that turn encountered.

[PandaCode 0.3.140](https://github.com/aicodeking/pandacode/releases/tag/v0.3.140)
