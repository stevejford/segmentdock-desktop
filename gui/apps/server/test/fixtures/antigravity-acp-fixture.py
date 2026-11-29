#!/usr/bin/python3
import json
import os
from pathlib import Path
import sys
import time

SESSION = "12345678-1234-4234-8234-123456789abc"
CONFIG = [
    {"id": "model", "category": "model", "currentValue": "gemini-4-neon", "options": [{"value": "gemini-4-neon"}]},
    {"id": "thought_level", "category": "thought_level", "currentValue": "high", "options": [{"value": "high"}]},
]

def send(frame):
    print(json.dumps({"jsonrpc": "2.0", **frame}), flush=True)

def update(**values):
    send({"method": "session/update", "params": {"sessionId": SESSION, "update": values}})

if "--version" in sys.argv:
    print("1.5.14")
    raise SystemExit
if os.environ.get("SEGMENTDOCK_EXPECT_GOOGLE_ADC"):
    assert os.environ.get("AGY_ADC_AUTH") == "true"
    assert os.environ.get("GOOGLE_CLOUD_PROJECT") == "fixture-project"
    assert os.environ.get("GOOGLE_CLOUD_QUOTA_PROJECT") == "fixture-project"
    assert os.environ.get("GOOGLE_CLOUD_LOCATION") == "global"
    assert "GEMINI_API_KEY" not in os.environ
    credential = Path(os.environ["GOOGLE_APPLICATION_CREDENTIALS"])
    assert json.loads(credential.read_text())["project_id"] == "fixture-project"
if sys.argv[1:] == ["models"]:
    print("gemini-4-neon-low\tGemini 4 Neon\ngemini-4-neon-high\tGemini 4 Neon\ngemini-4-carbon\tGemini 4 Carbon")
    raise SystemExit
for line in sys.stdin:
    frame = json.loads(line)
    method = frame.get("method")
    if "id" not in frame:
        continue
    if method == "initialize":
        result = {"protocolVersion": 1, "agentCapabilities": {"loadSession": True, "sessionCapabilities": {"resume": {}}}}
    elif method in {"session/new", "session/load", "session/resume", "session/set_config_option"}:
        result = {"sessionId": SESSION, "configOptions": CONFIG}
    elif method == "session/prompt":
        text = "".join(part.get("text", "") for part in frame["params"]["prompt"])
        if text == "/compact":
            update(sessionUpdate="usage_update", used=128, size=524288)
        elif "structured quota fixture" in text:
            send({"id": frame["id"], "error": {
                "code": -32000,
                "message": "Authentication required",
                "data": {"details": "RESOURCE_EXHAUSTED (code 429). Resets in 45m."},
            }})
            continue
        elif "quota fixture" in text:
            update(sessionUpdate="agent_message_chunk", content={
                "type": "text", "text": "⚠ Individual quota reached. Resets in 45m."
            })
        else:
            update(sessionUpdate="usage_update", used=2048, size=524288)
            time.sleep(0.8)
            update(sessionUpdate="agent_message_chunk", content={"type": "text", "text": "fixture completed"})
        result = {"stopReason": "end_turn"}
    else:
        result = {}
    send({"id": frame["id"], "result": result})
