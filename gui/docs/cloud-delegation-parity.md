# Cloud child delegation

This targeted desktop port uses released GUI v109 commit `15cc574c8ff29788b7556f7d26bbddf670479b71`, applied to SegmentDock `9e5bee5c0279a6354d8b857ccee3f0c352c65275`. Account selection, quota recovery, branding and the removal of background cloud prewarming remain in place.

The standard agent instructions again describe a separate cloud sandbox as the default and `--shared-sandbox` as an explicit option. Core owns that cloud CLI option and the user's selected original 60-second fallback. This desktop change does not implement or claim live acceptance of the Core timeout.

The restored built-in instructions apply to new sessions, including a new own-sandbox child. Existing provider conversations, accepted start receipts and user custom instructions are not rewritten. An older chat may retain its prior instructions in agent history; the explicit sharing CLI option and the restored Core fallback remain available independently of that history.

An own-sandbox child copies the parent's current Git history and uncommitted work without changing the source index. The copy carries the origin URL and can fall back to a complete bundle if the new sandbox cannot fetch missing history. A parent without Git history sends its files instead. Those files replace the initial project copy, including deletions, while dependencies, build output and `.cloudroom` metadata remain excluded. The child's branch is named after the child after landing. `room-cli files wait` is marked before its first prompt, including Personal projects whose status file sits next to `/code`, and finishes only after the code and branch steps complete.

One deliberate safety difference from v109 remains: Git discovery requires `.git` in the selected project itself. A nested non-Git folder cannot snapshot or reset an unrelated ancestor repository. Git worktrees with a `.git` file remain supported.

The desktop sends `parent_thread` only when both the child's actual Core and the parent's actual Core advertise `relay`, and the parent owns its sandbox. The model catalog's capability cache does not decide this: its catalog sandbox may have no history callback. Checking the parent's connection does not wake it; an unavailable or older parent retains desktop notifications. The accepted first-command metadata selects the notification path: newer Cores report through the authenticated website relay, while older Cores retain desktop notifications. A start rejected before acceptance still reaches the parent. Notification IDs remain deterministic, and a stopped parent's queue stays paused. Shared children retain the original Core event and thread projection path.

The desktop creates only a pending child until Core confirms that it selected that separate child. A refusal leaves `awaiting_core` set and archives that unused child, avoiding a second execution when Core already chose its fallback. Request replay reuses the original child identity and preserves model, reasoning and service tier.

Local checks use synthetic prompts, real migrated SQLite databases, and temporary Bash/Git fixtures. They make no provider or model calls. Remote relay delivery, laptop-off operation and real model delegation still require the combined Core, website and desktop acceptance run.
