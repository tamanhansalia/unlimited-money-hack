"""AI coding CLIs (Antigravity Gemini Neon High & Claude Code) as tool-using workers.

clip_ai.ask() is for plain text questions to any AI CLI. Some studio jobs need more: searching the web,
working in a folder, looking at contact-sheet pictures, or continuing a conversation. Those run here.
"""

import json
import os
import re
import subprocess
import threading
import uuid
from pathlib import Path

import clip_ai

MODEL = os.environ.get("CLAUDE_MODEL", "").strip() or clip_ai.DEFAULT_CLAUDE_MODEL
ANTIGRAVITY_MODEL = os.environ.get("ANTIGRAVITY_MODEL", "").strip() or clip_ai.DEFAULT_ANTIGRAVITY_MODEL
AGENT_PROVIDERS = ("antigravity", "claude")


class SessionLost(RuntimeError):
    """The CLI no longer has the conversation that should be continued."""


def _environment(bin_dir):
    env = {**os.environ, "PATH": os.pathsep.join([str(bin_dir), clip_ai.cli_path()]), "BASH_DEFAULT_TIMEOUT_MS": "300000", "BASH_MAX_TIMEOUT_MS": "600000"}
    for name in ("CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SESSION_ID"):
        env.pop(name, None)  # the crew is its own session, also when a Claude session started this job
    return env


def _parse_json_fallback(text):
    raw = str(text or "").strip()
    if not raw:
        return None
    fenced = re.findall(r"```(?:json)?\s*(.*?)\s*```", raw, re.S | re.I)
    for block in reversed(fenced):
        try:
            return json.loads(block)
        except ValueError:
            continue
    try:
        return json.loads(raw)
    except ValueError:
        pass
    # Handle duplicated JSON objects printed back-to-back by streaming structured output
    decoder = json.JSONDecoder()
    for idx in range(len(raw) - 1, -1, -1):
        if raw[idx] == "{":
            try:
                obj, _ = decoder.raw_decode(raw[idx:])
                if isinstance(obj, dict):
                    return obj
            except ValueError:
                continue
    return None


def _agy_settings(tools):
    """Build strict Antigravity tool permissions matching the requested Claude tool scope."""
    if isinstance(tools, (list, tuple, set)):
        raw_items = [str(t).strip() for t in tools]
    else:
        raw_items = [t.strip() for t in str(tools or "").split(",")]
    tool_set = {t for t in raw_items if t}
    if not tool_set:
        deny = [f"{a}(*)" for a in ("command", "read_file", "write_file", "read_url", "execute_url", "mcp")]
        return json.dumps({"toolPermission": "strict", "permissions": {"deny": deny}})
    if tool_set <= {"Read"}:
        deny = [f"{a}(*)" for a in ("command", "write_file", "read_url", "execute_url", "mcp")]
        return json.dumps({"toolPermission": "strict", "permissions": {"deny": deny}})
    if tool_set <= {"WebSearch", "WebFetch"}:
        deny = [f"{a}(*)" for a in ("command", "write_file", "mcp")]
        return json.dumps({"toolPermission": "strict", "permissions": {"deny": deny}})
    return ""


def antigravity(prompt, *, cwd, tools="", allow=(), schema=None, effort="", timeout=1800, session="", resume=False, on_event=None, bin_dir=None, model="", max_turns=0):
    """Run one tool-using Antigravity CLI job with scoped permissions and return {text, data, session, cost, turns}."""
    command = clip_ai.command_for("antigravity")
    if not command:
        raise RuntimeError("Antigravity CLI was not found. Install it, sign in, then retry.")
    agy_model = model or os.environ.get("ANTIGRAVITY_MODEL", "").strip() or clip_ai.DEFAULT_ANTIGRAVITY_MODEL
    agy_effort = effort or os.environ.get("ANTIGRAVITY_EFFORT", "").strip() or clip_ai.DEFAULT_ANTIGRAVITY_EFFORT
    settings = _agy_settings(tools)
    args = [
        "--input-format", "stream-json",
        "--output-format", "stream-json",
        "--model", agy_model,
        "--effort", agy_effort,
        "--disable-slash-commands",
    ]
    if settings:
        args += ["--settings", settings]
    else:
        args += ["--mode", "auto", "--dangerously-skip-permissions"]
    if schema:
        args += ["--json-schema", json.dumps(schema)]
    if resume and session:
        args += ["--resume", session]
    message = json.dumps({"event": "user", "message": {"content": prompt}}, ensure_ascii=False) + "\n"
    process = subprocess.Popen(
        command + args, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, encoding="utf-8", errors="replace", env=_environment(bin_dir or cwd),
    )
    errors = []
    reader = threading.Thread(target=lambda: errors.extend(process.stderr), daemon=True)
    reader.start()
    expired = threading.Event()
    timer = threading.Timer(timeout, lambda: (expired.set(), process.kill()))
    timer.start()
    final, noise = None, []
    conv_id = session
    try:
        process.stdin.write(message)
        process.stdin.close()
        for line in process.stdout:
            try:
                event = json.loads(line)
            except ValueError:
                noise.append(line)
                continue
            if not isinstance(event, dict):
                continue
            if event.get("conversation_id"):
                conv_id = str(event["conversation_id"])
            kind = event.get("event")
            if kind == "result":
                final = event.get("result") or {}
            elif on_event and kind == "step_update":
                su = event.get("step_update") or {}
                if su.get("step_type") == "tool" and su.get("state") == "ACTIVE":
                    info = su.get("tool_info") or {}
                    on_event(str(su.get("tool_name") or info.get("name") or ""), info.get("parameters") or {})
        process.wait()
    finally:
        timer.cancel()
        if process.poll() is None:
            process.kill()
    reader.join(timeout=2)
    process.stdout.close()
    process.stderr.close()
    if expired.is_set():
        raise clip_ai.cli_error("Antigravity CLI", "", timed_out=True)
    if not isinstance(final, dict) or final.get("status") != "SUCCESS":
        detail = " ".join([
            str((final or {}).get("error") or ""),
            str((final or {}).get("status") or ""),
            "".join(errors[-20:]),
            "".join(noise[-10:]),
        ])
        if resume and re.search(r"no conversation found|conversation.*not found", detail, re.I):
            raise SessionLost("Antigravity CLI no longer has this conversation.")
        raise clip_ai.cli_error("Antigravity CLI", detail)
    response_text = str(final.get("response") or "")
    data = final.get("structured_output")
    if data is None and schema:
        data = _parse_json_fallback(response_text)
    return {
        "text": response_text,
        "data": data,
        "session": str(final.get("conversation_id") or conv_id or session),
        "cost": 0.0,
        "turns": int(final.get("num_turns") or 0),
    }


def claude(prompt, *, cwd, tools="", allow=(), schema=None, effort="high", timeout=1800, session="", resume=False, on_event=None, bin_dir=None, model="", max_turns=0):
    """Run one Claude job and return {text, data, session, cost, turns}. Progress events go to on_event."""
    command = clip_ai.command_for("claude")
    if not command:
        raise RuntimeError("Claude Code was not found. Install it, sign in, then retry.")
    args = ["-p", "--model", model or MODEL, "--effort", effort, "--output-format", "stream-json", "--verbose", "--tools", tools,
            "--restricted", "--safe-mode", "--strict-mcp-config", "--no-chrome", "--permission-prompts", "none"]
    if max_turns and int(max_turns) > 0:
        args += ["--max-turns", str(int(max_turns))]
    if allow:
        args += ["--allowedTools", *allow]
    if "Write" in tools:
        args += ["--permission-mode", "acceptEdits"]
    if schema:
        args += ["--json-schema", json.dumps(schema)]
    args += ["--resume", session] if resume else ["--session-id", session] if session else ["--no-session-persistence"]
    process = subprocess.Popen(command + args, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                               encoding="utf-8", errors="replace", env=_environment(bin_dir or cwd))
    errors = []
    reader = threading.Thread(target=lambda: errors.extend(process.stderr), daemon=True)
    reader.start()
    expired = threading.Event()
    timer = threading.Timer(timeout, lambda: (expired.set(), process.kill()))
    timer.start()
    final, noise = None, []
    try:
        process.stdin.write(prompt)
        process.stdin.close()
        for line in process.stdout:
            try:
                event = json.loads(line)
            except ValueError:
                noise.append(line)
                continue
            if event.get("type") == "result":
                final = event
            elif on_event and event.get("type") == "assistant":
                for part in (event.get("message") or {}).get("content") or []:
                    if part.get("type") == "tool_use":
                        on_event(part.get("name", ""), part.get("input") or {})
        process.wait()
    finally:
        timer.cancel()
        if process.poll() is None:
            process.kill()
    reader.join(timeout=2)
    process.stdout.close()
    process.stderr.close()
    if expired.is_set():
        raise clip_ai.cli_error("Claude", "", timed_out=True)
    if not final or final.get("is_error") or final.get("subtype") != "success":
        detail = " ".join([str((final or {}).get("result") or ""), str((final or {}).get("subtype") or ""), "".join(errors[-20:]), "".join(noise[-10:])])
        if resume and "No conversation found" in detail:
            raise SessionLost("Claude no longer has this conversation.")
        raise clip_ai.cli_error("Claude", detail)
    return {"text": str(final.get("result") or ""), "data": final.get("structured_output"), "session": final.get("session_id") or session,
            "cost": round(float(final.get("total_cost_usd") or 0), 2), "turns": final.get("num_turns") or 0}


def run(provider, prompt, **kwargs):
    """Run an agentic job on Antigravity (Gemini Neon · High) or Claude Code."""
    if provider == "antigravity":
        return antigravity(prompt, **kwargs)
    return claude(prompt, **kwargs)


class Crew:
    """One worker's kept conversation in a folder. crew.json remembers it, so a stopped job, a review or the owner's wishes continue it."""

    ask = staticmethod(lambda provider, prompt, **options: run(provider, prompt, **options))
    # What a new worker is told when the old conversation is gone.
    take_over = "Somebody else started the work in this folder. First read every file in it, so that you know it as well as its maker did. Then do this:"

    def __init__(self, folder, provider="claude", **desk):
        self.folder = Path(folder)
        self.file = self.folder / "crew.json"
        self.notes = json.loads(self.file.read_text(encoding="utf-8")) if self.file.is_file() else {}
        self.provider = provider or self.notes.get("provider") or "claude"
        self.desk = {"cwd": self.folder, "tools": "Read,Write,Edit,Bash", **desk}

    def save(self, **changes):
        self.notes.update(changes)
        self.file.write_text(json.dumps(self.notes, indent=1, ensure_ascii=False), encoding="utf-8")

    def talk(self, text, timeout=2700):
        # A conversation belongs to the CLI that held it.
        if self.notes.get("started") and self.notes.get("session") and self.notes.get("provider", self.provider) == self.provider:
            try:
                return self._send(text, True, timeout)
            except SessionLost:
                text = f"{self.take_over}\n\n{text}"
        elif self.notes.get("started") and not text.startswith(self.take_over):
            text = f"{self.take_over}\n\n{text}"
        self.save(session="" if self.provider == "antigravity" else str(uuid.uuid4()), started=True, provider=self.provider)
        return self._send(text, False, timeout)

    def _send(self, text, resume, timeout):
        done = self.ask(self.provider, text, session=self.notes.get("session") or "", resume=resume, timeout=timeout, **self.desk)
        # A resumed Claude session reports what it has cost since it began, so only the new part is added.
        before = self.notes.get("session_cost", 0) if resume else 0
        fresh = done["cost"] - before if done["cost"] >= before else done["cost"]
        self.save(session=done["session"], provider=self.provider, cost=round(self.notes.get("cost", 0) + fresh, 2), session_cost=done["cost"], turns=self.notes.get("turns", 0) + done["turns"], word=done["text"][:900])
        return done
