#!/usr/bin/env python3
"""Real Core HTTP/process checks against an OMP 18.5 ACP/CLI contract fixture.

No installed OMP profile, network, provider credentials, or inference is used.
"""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
import uuid

from core_e2e import Service, run, until

MODELS = [
    {"provider": "fixture", "id": "first", "selector": "fixture/first", "thinking": ["off", "auto", "high", "max"]},
    {"provider": "other", "id": "second", "selector": "other/second", "thinking": None},
]
REMOVED = ("OMP_PROFILE", "PI_PROFILE", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME",
           "PI_CODING_AGENT_SESSION_DIR", "PI_CONFIG_FILES")


def omp():
    home = Path(os.environ["HOME"])
    agent = home / ".omp/agent"
    assert os.environ["PI_CONFIG_DIR"] == ".omp"
    assert os.environ["PI_CODING_AGENT_DIR"] == str(agent)
    assert not any(key in os.environ for key in REMOVED)
    with (home / "invocations").open("a") as out:
        out.write(json.dumps(sys.argv[1:]) + "\n")
    if sys.argv[1:] == ["models", "ls", "--json"]:
        mode = (home / "catalog-mode").read_text() if (home / "catalog-mode").exists() else "valid"
        if mode == "failed": return 1
        if mode == "oversized":
            print("x" * (1024 * 1024 + 1))
        else:
            print(json.dumps({"models": [] if mode == "empty" else MODELS, "private": "CATALOG-PRIVATE-CANARY"}))
        return 0
    assert sys.argv[1:] == ["acp"]
    native, path, selected, thinking = None, None, "fixture/first", "auto"

    def emit(value):
        print(json.dumps(value), flush=True)

    def options():
        return {"configOptions": [
            {"id": "model", "currentValue": selected, "options": [{"value": m["selector"]} for m in MODELS]},
            {"id": "thinking", "currentValue": thinking,
             "options": [{"value": v} for v in (["off", "auto", "high", "max"] if selected == "fixture/first" else ["off", "auto"])]},
        ]}

    for line in sys.stdin:
        value = json.loads(line)
        method, params = value["method"], value.get("params", {})
        result = {}
        if method == "initialize":
            result = {"protocolVersion": 1, "agentCapabilities": {"loadSession": True}, "agentInfo": {"name": "omp", "version": "18.5.0"}}
        elif method in ("session/new", "session/load"):
            if method == "session/new":
                native = str(uuid.uuid4())
                directory = agent / "sessions/--fixture-cwd--"
                directory.mkdir(parents=True, exist_ok=True)
                path = directory / ("2026-10-19T00-00-00-000Z_" + native + ".jsonl")
                path.write_text(json.dumps({"type": "title", "title": "Fixture"}) + "\n" + json.dumps({"type": "session", "version": 3, "id": native, "cwd": params["cwd"]}) + "\n")
            else:
                native = params["sessionId"]
                matches = list((agent / "sessions").glob("*/*_" + native + ".jsonl"))
                assert len(matches) == 1
                path = matches[0]
                for entry in map(json.loads, path.read_text().splitlines()):
                    if entry["type"] == "selection": selected, thinking = entry["model"], entry["thinking"]
                # Native load replays history; Core already has its ACP records.
                emit({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": native, "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "REPLAY-MUST-NOT-APPEAR"}}}})
            result = {"sessionId": native, **options()}
            if (home / "wrong-id").exists() and method == "session/load": result["sessionId"] = str(uuid.uuid4())
        elif method == "session/set_config_option":
            assert params["sessionId"] == native
            if not (home / "refuse-selection").exists():
                if params["configId"] == "model": selected = params["value"]
                elif params["configId"] == "thinking": thinking = params["value"]
                else: raise AssertionError("unexpected option")
            with path.open("a") as out: out.write(json.dumps({"type": "selection", "model": selected, "thinking": thinking}) + "\n")
            result = options()
        elif method == "session/prompt":
            assert params["sessionId"] == native
            with path.open("a") as out: out.write(json.dumps({"type": "prompt", "content": params["prompt"]}) + "\n")
            emit({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": native, "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "fixture reply"}}}})
            result = {"stopReason": "end_turn"}
        elif method == "session/cancel":
            continue
        else:
            raise AssertionError("unexpected ACP method " + method)
        if "id" in value: emit({"jsonrpc": "2.0", "id": value["id"], "result": result})
    return 0


class OmpCloud(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix="cloudroom-omp-")
        self.root = Path(self.directory.name)
        self.home, self.state, self.repo = [self.root / name for name in ("home", "state", "repo")]
        self.agent = self.home / ".omp/agent"
        self.agent.mkdir(parents=True)
        (self.home / ".local/bin").mkdir(parents=True)
        (self.home / ".local/bin/omp").symlink_to(Path(__file__).resolve())
        self.state.mkdir()
        self.repo.mkdir()
        run("git", "init", "--quiet", str(self.repo))
        self.state.joinpath("environment").write_text("\n".join(key + "=/outside-unrelated-profile" for key in (*REMOVED, "PI_CONFIG_DIR", "PI_CODING_AGENT_DIR")))
        self.env = {"PATH": "/usr/local/bin:/usr/bin:/bin", "CLOUDROOM_UNPROTECTED_TEST_MODE": "1",
                    "CLOUDROOM_LISTEN": "127.0.0.1:0", "CLOUDROOM_TOKEN": "fixture-" + "x" * 40,
                    "CLOUDROOM_STATE_DIR": str(self.state), "CLOUDROOM_REPOSITORY": str(self.repo),
                    "CLOUDROOM_LOCAL_HISTORY": "1", "CLOUDROOM_STORE": "fixture",
                    "CLOUDROOM_ACCOUNT_HOME": str(self.home), "CLOUDROOM_HARNESS": "omp"}
        self.service = Service(self.env, self.root / "core.log")
        self.addCleanup(self.directory.cleanup)
        self.addCleanup(self.service.stop)
        self.service.start()
        self.api = self.service.request

    def restart(self):
        self.service.stop()
        self.service.start()

    def session(self, key="start", model="fixture/first", reasoning="high"):
        body = {"request_id": key, "harness": "omp"}
        if model is not None: body["model"] = model
        if reasoning is not None: body["reasoning"] = reasoning
        sid = self.api("POST", "/v1/sessions", body, 202)["session_id"]
        until(lambda: self.service.session(sid)["state"] == "idle", "OMP initialized", 10)
        return sid

    def prompt(self, sid, key):
        body = {"request_id": key, "text": "fixture prompt " + key}
        self.api("POST", f"/v1/sessions/{sid}/prompts", body, 202)
        until(lambda: self.service.session(sid)["receipts"][key]["state"] == "completed", "OMP prompt", 10)
        self.api("POST", f"/v1/sessions/{sid}/prompts", body, 202)

    def selected_model(self, sid):
        return next(s["model"] for s in self.api("GET", "/v1/sessions")["sessions"] if s["session_id"] == sid)

    def catalog(self):
        return self.api("GET", "/v1/capabilities")["harnesses"][0]

    def test_native_catalog_projection_and_no_empty_fallback(self):
        catalog = self.catalog()
        self.assertEqual(catalog["id"], "omp")
        self.assertEqual(catalog["models"], [
            {"model": "fixture/first", "reasoning_levels": ["none", "high", "max"]},
            {"model": "other/second", "reasoning_levels": ["none"]},
        ])
        self.assertFalse(catalog["provider_selection"])
        self.assertFalse(catalog["service_tier"])
        self.assertFalse(catalog["compact"])
        self.assertNotIn("CATALOG-PRIVATE-CANARY", json.dumps(catalog))
        self.assertNotIn("reasoning_levels", catalog)
        for mode, expected in [("empty", []), ("failed", None), ("oversized", None)]:
            (self.home / "catalog-mode").write_text(mode)
            self.restart()
            self.assertEqual(self.catalog()["models"], expected)
        self.service.stop()
        (self.home / ".local/bin/omp").unlink()
        self.service.start()
        self.assertEqual(self.api("GET", "/v1/capabilities")["harnesses"], [])

    def test_selected_model_effort_request_and_native_identity_survive_restart(self):
        sid = self.session(model="other/second", reasoning="none")
        first = self.service.session(sid)
        self.assertEqual(self.selected_model(sid), "other/second")
        self.assertEqual(first["reasoning"], "none")
        native_path = Path(first["native_path"])
        self.prompt(sid, "once")
        self.restart()
        until(lambda: self.service.session(sid)["state"] == "idle", "same OMP session restored", 10)
        self.assertEqual(self.service.session(sid)["native_id"], first["native_id"])
        self.assertEqual(self.service.session(sid)["native_path"], str(native_path))
        self.assertEqual(self.selected_model(sid), "other/second")
        self.prompt(sid, "after")
        entries = list(map(json.loads, native_path.read_text().splitlines()))
        self.assertEqual(len([e for e in entries if e["type"] == "prompt"]), 2)
        self.assertIn({"type": "selection", "model": "other/second", "thinking": "off"}, entries)
        self.assertNotIn("REPLAY-MUST-NOT-APPEAR", json.dumps(self.service.records(sid)))
        self.api("POST", f"/v1/sessions/{sid}/prompts", {"request_id": "different-effort", "text": "no", "reasoning": "high"}, 409)
        self.assertTrue(self.api("POST", "/v1/drain", {"hold": True})["drained"])
        self.api("POST", "/v1/sessions", {"request_id": "blocked", "harness": "omp"}, 409)

    def test_default_records_actual_native_model_and_rejects_unoffered_choices(self):
        sid = self.session(model=None, reasoning=None)
        self.assertEqual(self.selected_model(sid), "fixture/first")
        for model, reasoning in [("invented/model", "high"), ("other/second", "high"), ("fixture/first", "auto")]:
            self.api("POST", "/v1/sessions", {"request_id": "invalid", "harness": "omp", "model": model, "reasoning": reasoning}, 409)
        self.assertEqual(self.api("GET", "/v1/sessions")["total"], 1)

    def test_unconfirmed_native_selection_never_accepts_a_prompt(self):
        (self.home / "refuse-selection").touch()
        self.api("POST", "/v1/sessions", {"request_id": "refused", "harness": "omp", "model": "other/second", "reasoning": "none"}, 202)
        until(lambda: self.service.session("cr_refused")["receipts"]["refused"]["state"] == "failed", "OMP refuses selection", 10)
        for path in (self.agent / "sessions").glob("*/*.jsonl"):
            self.assertFalse(any(e["type"] == "prompt" for e in map(json.loads, path.read_text().splitlines())))

    def test_missing_or_replaced_native_history_never_creates_a_new_session(self):
        sid = self.session()
        first = self.service.session(sid)
        path = Path(first["native_path"])
        original = path.read_text()
        self.service.stop()
        path.unlink()
        self.service.start()
        self.assertEqual(self.service.session(sid)["state"], "process_lost")
        self.assertEqual(self.service.session(sid)["native_id"], first["native_id"])
        self.service.stop()
        path.write_text(original.replace(first["native_id"], str(uuid.uuid4())))
        self.service.start()
        self.assertEqual(self.service.session(sid)["state"], "process_lost")
        self.assertEqual(len(list((self.agent / "sessions").glob("*/*.jsonl"))), 1)

    def test_unsafe_or_changed_native_identity_fails_closed(self):
        sid = self.session()
        second = self.session("second")
        original = self.service.session(sid)
        second_native = self.service.session(second)["native_id"]
        path = Path(original["native_path"])
        self.service.stop()
        outside = self.root / "unrelated"
        outside.write_text(path.read_text())
        path.unlink()
        path.symlink_to(outside)
        (self.home / "wrong-id").touch()
        self.service.start()
        self.assertEqual(self.service.session(sid)["state"], "process_lost")
        until(lambda: self.service.session(second).get("startup_error"), "wrong native identity rejected", 10)
        self.assertEqual(self.service.session(second)["native_id"], second_native)
        self.assertEqual(self.service.session(sid)["native_id"], original["native_id"])
        self.assertEqual(outside.read_text(), path.read_text())


if __name__ == "__main__":
    if sys.argv[1:] == ["acp"] or sys.argv[1:] == ["models", "ls", "--json"]:
        sys.exit(omp())
    unittest.main()
