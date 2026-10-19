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

it.each(["", `/_core/${"a".repeat(64)}`])(
  "uses bearer-routed preview upgrades with Core base path %s",
  (prefix) => {
    const result = spawnSync(
      "python3",
      [
        "-B",
        "-c",
        String.raw`
import importlib.util, sys, threading, types
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

spec = importlib.util.spec_from_file_location('preview', sys.argv[1])
preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preview)
prefix = sys.argv[2]
seen = []

class Edge(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass
    def do_GET(self):
        seen.append((self.path, self.headers.get('User-Agent'), self.headers.get('Authorization'), self.headers.get('X-Cloudroom-Token'), self.headers.get('Upgrade')))
        if self.path != '/v1/previews/5173/tunnel?device=fixture':
            self.send_error(404)
            return
        self.connection.sendall(b'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\npreview-bytes')

server = ThreadingHTTPServer(('127.0.0.1', 0), Edge)
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()
try:
    relay = preview.Relay.__new__(preview.Relay)
    relay.core = types.SimpleNamespace(url='http://127.0.0.1:' + str(server.server_port) + prefix + '/', headers={'Authorization': 'Bearer fixture', 'X-Cloudroom-Token': 'fixture'})
    relay.port, relay.device = 5173, 'fixture'
    remote, data = relay.connect('websocket')
    try:
        while len(data) < len(b'preview-bytes'):
            remote.settimeout(2)
            chunk = remote.recv(4096)
            assert chunk, 'Preview tunnel dropped bytes'
            data += chunk
        assert data == b'preview-bytes'
    finally:
        remote.close()
    assert seen == [('/v1/previews/5173/tunnel?device=fixture', 'Cloudroom/107', 'Bearer fixture', 'fixture', 'websocket')]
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
        prefix,
      ],
      {
        encoding: "utf8",
        timeout: 10_000,
      },
    );
    expect(result.status, result.stderr).toBe(0);
  },
);

it("retains separate sandbox preview ports when the helper restarts in a different discovery order", () => {
  const result = spawnSync(
    "python3",
    [
      "-B",
      "-c",
      String.raw`
import importlib.util, json, pathlib, sys, tempfile, types

spec = importlib.util.spec_from_file_location('preview', sys.argv[1])
preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preview)

class Core:
    sandbox = True
    def __init__(self, handle):
        self.url = 'https://gateway.example.invalid/_core/' + handle
        self.key = (self.url, 'fixture')
    def request(self, path, body=None):
        if path == '/device':
            return {'tunnel': True}
        if path == '':
            return {'previews': [{'port': 5173, 'generation': 'fixture'}]}
        assert path == '/report'
        return {'accepted': True}

first, second = Core('a' * 64), Core('b' * 64)
assert preview.port_name(first, 5173) != preview.port_name(second, 5173)
assert preview.port_name(types.SimpleNamespace(sandbox=False), 5173) == '5173'
assert preview.port_name(types.SimpleNamespace(sandbox=True, url='https://unique.example.invalid'), 5173) == 'unique.example.invalid:5173'
assert preview.port_name(types.SimpleNamespace(sandbox=True, url='https://unique.example.invalid:9443'), 5173) != 'unique.example.invalid:5173'

preview.identity = lambda _: 'fixture'
preview.signal.signal = lambda *_: None
preview.MacJobs = lambda _: types.SimpleNamespace(serve=lambda: None)
preview.Tunnel.healthy = lambda _: True
def stop(_):
    raise KeyboardInterrupt()
preview.time.sleep = stop

with tempfile.TemporaryDirectory(prefix='preview-port-identity-') as temporary:
    folder = pathlib.Path(temporary)
    preview.save(folder / 'config.json', {'device': 'f' * 32})
    preview.save(folder / 'ports.json', {'gateway.example.invalid:5173': 4000})
    preview.cores = lambda _: [first, second]
    preview.run(folder)
    ports = preview.private_json(folder / 'ports.json')
    a, b = ports[preview.port_name(first, 5173)], ports[preview.port_name(second, 5173)]
    assert 1024 <= a <= 65535 and 1024 <= b <= 65535 and a != b
    assert a != 4000 and b != 4000
    assert ports['gateway.example.invalid:5173'] == 4000
    preview.cores = lambda _: [second, first]
    preview.run(folder)
    restored = preview.private_json(folder / 'ports.json')
    assert restored[preview.port_name(first, 5173)] == a
    assert restored[preview.port_name(second, 5173)] == b
    assert restored['gateway.example.invalid:5173'] == 4000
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
      timeout: 15_000,
    },
  );
  expect(result.status, result.stderr).toBe(0);
});
