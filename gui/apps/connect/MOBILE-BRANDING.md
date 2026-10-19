# SegmentDock mobile branding

Connect serves immutable, public installation icons for registered app origins at existing icon paths with `?v=segmentdock-four-v2`. Unknown handles still return 404. Port visitors, WebSockets, private APIs and pairing/session authentication retain their existing routes. Only GET and HEAD retrieve owned asset bytes.

`mobileManifest` preserves the desktop launch URL, scope, display and other installation metadata, while selecting SegmentDock names, approved orange theme, dark background and owned icons. Phone installation no longer waits for an active desktop to restart into the branded SPA. The in-app interface still follows the desktop version. Pairing/offline pages use the same brand without changing their forms, refresh or status. Their decorative logo uses the public website asset at https://segmentdock.com/brand/icon-192.png so the apex pairing page needs no new public icon endpoint.

Approved four-mascot 192/512 icons and 180px Apple icon came from `outputs/segmentdock-brand`. Maskable and monochrome bytes came from desktop commit 6435206dcd4614265bb36995622c208fc913adb6. Public PNG data is embedded in `mobile-brand-assets.ts`, with byte counts and SHA-256 metadata. No credentials are embedded. Change the version when changing bytes; never replace an already published immutable version.

Tests verify approved PNG hashes/dimensions, stable manifest version, registered-origin routing, HEAD and existing authentication boundaries. Device installation/reopen is separate acceptance. No Worker bindings, migrations, domains or credentials change.

For older active desktop versions, the relay versions only the HTML manifest link and its existing inline head metadata assignment. It does not rewrite application bundles, themes, forms or other links. Existing CSP remains intact; hash-restricted scripts are left unchanged and existing nonces are preserved. The head rewrite is bounded to64KiB per inline script. Manifest/document upstream reads request identity encoding and use a new cache namespace so old compressed cache entries cannot bypass branding. Unexpected compressed documents remain untouched instead of risking broken HTML. The app interface still waits for its normal desktop release activation.

Version 2 uses orange #F6821F and opaque dark backgrounds for full-color and maskable mascot assets, removing the transparent corner cutouts exposed by Android launchers.
