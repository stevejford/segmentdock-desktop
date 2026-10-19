# SegmentDock Mac test release

The `segmentdock-mac-test` branch builds separate native Intel (`x64`) and Apple Silicon (`arm64`) installers on GitHub macOS runners. The current app requires macOS 13 or newer. An older Mac may be Intel; check Apple menu → About This Mac before choosing a download.

These tester builds use ad-hoc signing and are not Apple-notarized. macOS may require the tester to approve opening the app through its normal security interface. Do not disable Gatekeeper or remove quarantine attributes in install scripts.

The app connects to segmentdock.com, uses a separate `.segmentdock` data folder and disables automatic updating until SegmentDock has a verified release feed. It does not include the developer's accounts, chats, credentials or local settings.

CI verifies the bundle identity, architecture and signature, runs the packaged native dependency checks, and records SHA-256 hashes. Publish only verified installers, their hashes and this signing status to downloads.segmentdock.com. A CI build is not a substitute for the friend's real Mac usability test.
