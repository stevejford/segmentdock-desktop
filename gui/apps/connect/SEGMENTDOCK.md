# SegmentDock mobile relay

Uses the existing v107 tunnel, one-time pairing code and hashed phone session protocol. Independent D1 database and Durable Objects are deployed in the SegmentDock Cloudflare account. No upstream Cloudroom credentials or storage are used.

Deploy with `wrangler deploy --config wrangler.segmentdock.jsonc` after the connect package tests and typecheck pass. Apply the two existing D1 migrations to segmentdock-connect. Routing is maintained separately: wildcard visitor subdomains under www.segmentdock.com and only the exact relay control paths on www.segmentdock.com. The apex website and its container application are not redeployed.

The desktop launcher sets CLOUDROOM_CONNECT_URL=https://www.segmentdock.com. The normal phoneCode RPC registers the signed-in SegmentDock workspace and creates a short-lived code. Pair using its returned URL, then install that paired origin as the SegmentDock mobile PWA. The setup page or original Cloudroom PWA is a separate installation.

Rollback: restore the saved zone routes/DNS snapshot and desktop launcher; leave the separate relay database intact to preserve sessions. Never copy a SegmentDock grant to an upstream relay.
