# Browser capture crash recovery, 19 November 2026

Systemd has native SegmentDock main-process SIGTRAP dumps on 13, 15, 16 and 19 November. The two latest dumps are PID 157066 at 02:49:07 AEDT and PID 3555283 at 02:54:51 AEDT. Both have the same native stack location. No matching kernel OOM kill was found.

The installed Electron 44.3.0 binary has ELF build ID `ad64cfad6193d78f80800238299c6101c9772d7b`. Its matching official Breakpad symbols identify the stack as:

1. `electron::api::WebContents::CapturePage`
2. `content::WebContentsImpl::IncrementCapturerCount`
3. `content::WebContentsViewAura::OnCapturerCountChanged`
4. `aura::WindowTreeHost::CreateVideoCaptureLock`
5. `views::DesktopWindowTreeHostPlatform::OnVideoCaptureLockCreated`
6. `ui::WaylandToplevelWindow::OnSequencePoint`
7. `ui::WaylandWindow::MaybeApplyLatestStateRequest`

This proves that the recorded main-process crashes occur in native Wayland screenshot capture. It does not prove that every reported computer-use failure has this cause. Extracted core files were deleted after diagnosis; no memory dump is included in the repository.

## Changes

- Upgrade Electron to the upstream GUI v157 dependency, 44.11.2.
- Default Linux launches to X11 when `DISPLAY` is available, using XWayland on this machine. Explicit platform switches are preserved. The installed launcher's former explicit Wayland switch must therefore be changed when activating the candidate.
- Keep native capture and hidden-page frame pumping. A trial that bypassed native capture on Wayland avoided that path but timed out on hidden pages; it was discarded.
- Import upstream's fresh CDP screenshot preference for controlled pages, with composited-frame fallback.
- Import broker isolation: agents cannot capture/control personal tabs, and saved browser cookies may only be imported into the personal profile. Reconnecting a lease checks its original grant, including after the controller creates more pages. Closing an already-closed tab/control lease is idempotent.
- Add bounded local crash metadata in `last-crash.json`, and an unclean-exit marker in `desktop-running.json`. Renderer/GPU/utility exits record the process kind, reason, exit code, version and time. They do not record URLs, chat content, cookies or credentials.

## Separate server crash

`process-server-uncaughtException-2026-11-15T13-06-39-787Z-8e8b4f2a-0f2e-4a15-8f18-76dee6045b5d.json` reports `SQLITE_BUSY: database is locked` while interrupting pending interactions after host disconnection. The delayed cleanup callback previously allowed that exception to escape the timer and terminate the server.

Disconnect cleanup now retries only SQLite busy/locked failures, at 250, 500 and 1000 ms. A new host connection can cancel these retries through the existing hub timers. Exhausted/non-transient failures are logged and do not escape the timer. This does not resend user messages or weaken connection authentication.

## Verification

- Desktop suite after browser isolation: 359 passed, six skipped; desktop typecheck passed.
- Real Electron 44.11.2 capture smoke: 42 captures, visible and hidden tabs, resize and closure. X11 passed. Wayland also passed the short stress test, as did 44.3.0; the intermittent crash is not proven resolved merely by upgrading Electron. X11 avoids the identified Wayland path.
- `pnpm --filter @cloudroom/desktop smoke:browser-capture` repeats the isolated X11 check. `--platform=wayland` explicitly tests native Wayland.
- Real migrated SQLite tests exercise a competing writer, recovery after unlocking, cancellation after reconnect and bounded persistent-lock failure. Existing host runtime-status fan-out tests are included.

The full GUI v157 merge remains separate from this recovery batch. It has 130 conflicts in an isolated checkout and is not ready to replace the user's application. Do not describe this batch as a completed v157 migration.
