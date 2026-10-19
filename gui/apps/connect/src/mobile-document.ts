import { MOBILE_BRAND_VERSION } from "./mobile-brand-assets.js";

function permitsInline(policy: string | null, nonce: string | null): boolean {
  if (!policy) return true;
  const directives = policy.split(";").map(value => value.trim().split(/\s+/));
  const source = ["script-src-elem", "script-src", "default-src"].map(name => directives.find(value => value[0]?.toLowerCase() === name)).find(Boolean);
  if (!source) return true;
  if (nonce && source.includes(`'nonce-${nonce}'`)) return true;
  return source.includes("'unsafe-inline'") && !source.some(value => /^'(?:nonce-|sha(?:256|384|512)-)/.test(value));
}

export function mobileDocument(response: Response, origin: string): Response {
  if (response.status !== 200 || !response.headers.get("content-type")?.toLowerCase().startsWith("text/html")) return response;
  if (response.headers.get("content-encoding") && response.headers.get("content-encoding") !== "identity") return response;
  const headers = new Headers(response.headers);
  headers.delete("content-length"); headers.delete("content-encoding"); headers.delete("etag"); headers.delete("last-modified");
  headers.set("cache-control", "no-store");
  const policies = (headers.get("content-security-policy") ?? "").split(",").filter(Boolean);
  let script = "", active = false, overflow = false;
  return new HTMLRewriter()
    .on('meta[http-equiv]', { element(element) { if (element.getAttribute("http-equiv")?.toLowerCase() !== "content-security-policy") return; const value = element.getAttribute("content"); if (value) policies.push(value); } })
    .on('link[rel="manifest"]', { element(element) {
      const value = element.getAttribute("href"); if (!value) return;
      let url: URL; try { url = new URL(value, origin); } catch { return; }
      if (url.origin !== new URL(origin).origin) return;
      url.searchParams.set("v", MOBILE_BRAND_VERSION); element.setAttribute("href", url.href);
    } })
    .on("head script:not([src])", {
      element(element) { script = ""; overflow = false; active = policies.every(policy => permitsInline(policy, element.getAttribute("nonce"))); },
      text(chunk) {
        if (!active || overflow) return;
        script += chunk.text; chunk.remove();
        if (script.length > 65536) { chunk.before(script, { html: true }); script = ""; overflow = true; return; }
        if (chunk.lastInTextNode) {
          if (/getElementById\(["']app-manifest["']\)/.test(script)) {
            script = script.replace(/\.webmanifest\?v=room(?=["'])/g, `.webmanifest?v=${MOBILE_BRAND_VERSION}`);
            script += `;(function(){var link=document.getElementById("app-manifest");if(!link)return;function version(){try{var url=new URL(link.href,location.href);if(url.origin!==location.origin)return;if(url.searchParams.get("v")==="${MOBILE_BRAND_VERSION}")return;url.searchParams.set("v","${MOBILE_BRAND_VERSION}");link.href=url.href;}catch{}}new MutationObserver(version).observe(link,{attributes:true,attributeFilter:["href"]});version();})();`;
          }
          chunk.after(script, { html: true }); script = "";
        }
      },
    })
    .transform(new Response(response.body, { status: response.status, statusText: response.statusText, headers }));
}
