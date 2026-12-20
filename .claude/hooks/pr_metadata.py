#!/usr/bin/env python3
"""Claude Code hook (PostToolUse): right after a pull request is created, tells
Claude which of label, assignee, project and milestone are still missing.

Only reads from GitHub. It stays silent for every other command."""

import json
import re
import subprocess
import sys

PR_URL = re.compile(r"github\.com/([\w.-]+/[\w.-]+)/pull/(\d+)")
GH_CREATE = re.compile(r"\bgh\s+pr\s+(create|new)\b")
# `gh api repos/o/r/pulls -f title=...`; listing pulls sends no title.
API_CREATE = re.compile(r"\bgh\s+api\b[^|;&]*?/pulls['\"]?(?=\s|$)")
API_TITLE = re.compile(r"(-f|-F|--field|--raw-field)[ =]?['\"]?title=|--input\b")


def creates_pr(tool: str, command: str) -> bool:
    if tool != "Bash":
        return True
    if GH_CREATE.search(command):
        return not re.search(r"--(help|dry-run|web)\b", command)
    return bool(API_CREATE.search(command) and API_TITLE.search(command))


def gh(*args: str):
    """Parsed JSON, or None when gh is missing, refused or too slow."""
    try:
        done = subprocess.run(["gh", *args], capture_output=True, text=True, timeout=12)
        return json.loads(done.stdout) if done.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired, ValueError):
        return None


def missing(repo: str, number: str) -> list[str]:
    todo = []
    issue = gh("api", f"repos/{repo}/issues/{number}")
    if issue is None:
        todo.append("ラベルと担当者（確認できなかったので、付いているか見てください）")
    else:
        if not issue["labels"]:
            names = [label["name"] for label in gh("api", f"repos/{repo}/labels?per_page=100") or []]
            todo.append("ラベル" + (f"（候補: {', '.join(names)}）" if names else ""))
        if not issue["assignees"]:
            todo.append("担当者（PR の依頼者）")
        if not issue["milestone"]:
            open_ones = gh("api", f"repos/{repo}/milestones?state=open") or []
            if open_ones:
                titles = ", ".join(m["title"] for m in open_ones)
                todo.append(f"マイルストーン（候補: {titles}。合うものがあれば）")
    # Needs the read:project scope, which many tokens lack.
    view = gh("pr", "view", number, "-R", repo, "--json", "projectItems")
    if view is None:
        todo.append("GitHub Projects とステータス（確認できなかったので、付いているか見てください）")
    elif not view["projectItems"]:
        todo.append("GitHub Projects（リポジトリに紐づくもの）とステータス")
    return todo


def main() -> None:
    try:
        event = json.load(sys.stdin)
    except ValueError:
        return
    command = str((event.get("tool_input") or {}).get("command", ""))
    if not creates_pr(event.get("tool_name", ""), command):
        return
    output = json.dumps(event.get("tool_response"), ensure_ascii=False)
    found = PR_URL.findall(output)
    if found:
        repo, number = found[-1]
        todo, target = missing(repo, number), f"{repo}#{number}"
    elif "Bash" == event.get("tool_name") and not re.search(r'"number\b|\b\d+\b', output):
        return  # no sign that a pull request was made
    else:
        todo, target = ["ラベル", "担当者", "GitHub Projects とステータス"], "作成した PR"
    if not todo:
        return
    reason = (
        f"{target} に未設定の項目があります。作業を終える前に設定してください:\n- "
        + "\n- ".join(todo)
        + "\n権限がなくて設定できない項目は、できなかったことをユーザーに伝えてください。"
    )
    print(json.dumps({"decision": "block", "reason": reason}, ensure_ascii=False))


if __name__ == "__main__":
    main()
