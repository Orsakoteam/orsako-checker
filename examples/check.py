# Checks whether your reasons for holding something are still true.
# Needs Python 3.8 or newer and nothing else. Run: python3 check.py reasons.json
# The first run writes an id next to each reason. It holds the day the reason started, so leave it there.
# Ends with code 0 when every reason holds, 1 when one does not, 2 when the check itself failed.
import json
import os
import sys
import urllib.request

ORSAKO = os.environ.get("ORSAKO_URL", "https://orsako.com/mcp")


def check_reasons(reasons):
    # New reasons go in full. The ones checked before go as the id they got then.
    fresh = [r for r in reasons if not r.get("id")]
    known = [r for r in reasons if r.get("id")]
    arguments = {"reasons": fresh, "ids": [r["id"] for r in known]}
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "check_reasons", "arguments": arguments}}
    headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
    request = urllib.request.Request(ORSAKO, json.dumps(body).encode(), headers)
    with urllib.request.urlopen(request, timeout=60) as response:
        answer = json.load(response)
    if "error" in answer:
        raise RuntimeError(answer["error"]["message"])
    text = answer["result"]["content"][0]["text"]
    if answer["result"].get("isError"):
        raise RuntimeError(text)
    results = json.loads(text)["results"]
    if len(results) != len(reasons):
        raise RuntimeError("Orsako did not answer every reason")
    new, old = iter(results[: len(fresh)]), iter(results[len(fresh) :])
    answers = [next(old if r.get("id") else new) for r in reasons]
    for r, a in zip(reasons, answers):
        c = a.get("condition")
        if r.get("id") and c and (c["above"], c["metric"], a.get("measure")) != (r["above"], r["metric"], r["measure"]):
            raise RuntimeError(f"You changed {r['asset']} after its first check. Remove its id to start it as a new reason")
    return answers


def main():
    try:
        path = sys.argv[1] if len(sys.argv) > 1 else "reasons.json"
        with open(path, encoding="utf-8") as file:
            reasons = json.load(file)
        answers = check_reasons(reasons)
        if any(a.get("id") and not r.get("id") for r, a in zip(reasons, answers)):
            saved = [{**r, "id": a["id"]} if a.get("id") else r for r, a in zip(reasons, answers)]
            with open(path, "w", encoding="utf-8") as file:
                json.dump(saved, file, indent=2)
    except Exception as e:
        # No answer is never a yes.
        print(f"Not checked, so do not buy: {e}", file=sys.stderr)
        return 2
    for reason, a in zip(reasons, answers):
        print("HOLDS" if a["holds"] else "STOP ", reason["asset"], a["status"] + ":", a["why"])
        if a.get("proof"):
            print("     ", a["proof"])
        if a["holds"]:
            pass  # Your own order goes here, with your own broker or wallet.
    return 0 if all(a["holds"] for a in answers) else 1


sys.exit(main())
