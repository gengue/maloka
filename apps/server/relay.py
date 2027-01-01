"""Gives an agent one of the platform's tools, and tells the platform which chat asks. T3 Code starts one of these for each chat,
except for OpenCode, where one serves all of them."""
import json, os, sys, threading, urllib.error, urllib.request

ADDRESS = sys.argv[1]
writing = threading.Lock()


def chat_of(params):
    """The chat's id. OpenCode says with each call its own name for the chat instead."""
    return os.environ.get("T3CODE_THREAD_ID") or (params.get("_meta") or {}).get("ai.opencode/sessionID") or ""


def forward(message):
    headers = {"Authorization": "Bearer " + os.environ["OPENROUTER_API_KEY"], "Content-Type": "application/json", "X-Chat": chat_of(message.get("params") or {})}
    try:
        with urllib.request.urlopen(urllib.request.Request(ADDRESS, json.dumps(message).encode(), headers)) as got:
            answer = json.load(got)
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        answer = {"jsonrpc": "2.0", "id": message["id"], "error": {"code": -32603, "message": "The platform does not answer. Try again in a moment."}}
    with writing:
        print(json.dumps(answer), flush=True)


for line in sys.stdin:
    message = json.loads(line)
    if "id" in message and "method" in message:
        threading.Thread(target=forward, args=(message,), daemon=True).start()
