import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("identifies preview discovery and Core requests to the edge while preserving authentication failures", () => {
  const result = spawnSync(
    "python3",
    [
      "-B",
      "-c",
      `
import importlib.util, json, sys, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

spec = importlib.util.spec_from_file_location('preview', sys.argv[1])
preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preview)
seen = []

class Edge(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass
    def handle_control(self):
        if self.headers.get('User-Agent') != 'Cloudroom/107':
            self.send_error(403)
            return
        if self.headers.get('Authorization') != 'Bearer fixture':
            self.send_error(401)
            return
        body = json.loads(self.rfile.read(int(self.headers['Content-Length']))) if self.command == 'POST' else None
        seen.append((self.command, self.path, body))
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(b'{"ok":true}')
    do_POST = handle_control
    do_GET = handle_control

server = ThreadingHTTPServer(('127.0.0.1', 0), Edge)
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()
base = 'http://127.0.0.1:' + str(server.server_port)
try:
    headers = {'Authorization': 'Bearer fixture'}
    assert preview.control(base + '/api/desktop/sandboxes', {'action': 'awake'}, 'POST', headers) == {'ok': True}
    assert preview.control(base + '/v1/previews', None, 'GET', headers) == {'ok': True}
    try:
        preview.control(base + '/v1/previews', None, 'GET', {'Authorization': 'Bearer wrong'})
        raise AssertionError('Invalid credentials were accepted')
    except preview.ControlError as error:
        assert error.code == 401
    assert seen == [('POST', '/api/desktop/sandboxes', {'action': 'awake'}), ('GET', '/v1/previews', None)]
finally:
    server.shutdown()
    server.server_close()
    thread.join()
`,
      fileURLToPath(
        new URL(
          "../../src/assets/cloudroom-preview/client.py",
          import.meta.url,
        ),
      ),
    ],
    {
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  expect(result.status, result.stderr).toBe(0);
});
