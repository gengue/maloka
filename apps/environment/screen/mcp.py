"""The assistant's screen tools, over stdio. Each call goes to the service that holds the screen, with the chat it is for."""

import json
import os
import socket
import sys
import threading

SERVICE = os.environ.get("SCREEN_DIR", "/tmp/screen") + "/tools"
writing = threading.Lock()
going = {}


def send(rid, **what):
    with writing:
        print(json.dumps({"jsonrpc": "2.0", "id": rid, **what}), flush=True)


def ask(message, rid=None):
    with socket.socket(socket.AF_UNIX) as s:
        s.connect(SERVICE)
        going[rid] = s
        try:
            s.sendall((json.dumps(message) + "\n").encode())
            return json.loads(s.makefile().readline())
        finally:
            going.pop(rid, None)


def chat_of(params):
    """OpenCode serves every chat from one process, so it says with each call which session it is. The others have a
    process for each chat, with T3 Code's own name for it."""
    meta = params.get("_meta") or {}
    return os.environ.get("T3CODE_THREAD_ID") or meta.get("ai.opencode/sessionID") or meta.get("threadId") or f"process {os.getpid()}"


def answer(rid, method, params):
    if method == "initialize":
        return send(rid, result={"protocolVersion": params.get("protocolVersion", "2025-06-18"), "capabilities": {"tools": {}},
                                 "serverInfo": {"name": "screen", "version": "1"}})
    if method == "ping":
        return send(rid, result={})
    if method not in ("tools/list", "tools/call"):
        return send(rid, error={"code": -32601, "message": f"There is no {method}"})
    try:
        if method == "tools/list":
            return send(rid, result=ask({"list": True}))
        got = ask({"chat": chat_of(params), "tool": params.get("name"), "arguments": params.get("arguments") or {}}, rid)
    except (OSError, ValueError):
        got = {"error": "The screen does not answer. Try again in a moment."}
    content = {"type": "image", "data": got["image"], "mimeType": "image/png"} if "image" in got else {"type": "text", "text": got.get("text") or got.get("error")}
    send(rid, result={"content": [content], "isError": "error" in got})


for line in sys.stdin:
    message = json.loads(line)
    params = message.get("params") or {}
    if message.get("method") == "notifications/cancelled":
        # Closing it is how the service knows that nobody waits for that action anymore.
        if s := going.get(params.get("requestId")):
            s.shutdown(socket.SHUT_RDWR)
    elif "id" in message and "method" in message:
        threading.Thread(target=answer, args=(message["id"], message["method"], params), daemon=True).start()
