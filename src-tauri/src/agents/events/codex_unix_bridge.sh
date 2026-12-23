#!/bin/sh
# Carries the JSON-RPC Codex speaks on stdin/stdout to Alethe's /mcp endpoint. Written by Alethe.
here=${0%/*}
planner=${ALETHE_PLANNER:-}
newline='
'

send() {
  printf '%s\n' "$1"
}

# Read before the first nested value, so an argument named "id" is never taken for it.
request_id() {
  printf '%s' "$1" |
    sed -nE 's/^[[:space:]]*\{[^][{}]*"id"[[:space:]]*:[[:space:]]*("[^"\\]*"|-?[0-9]+).*/\1/p'
}

send_result() {
  [ -z "$id" ] || send "{\"jsonrpc\":\"2.0\",\"id\":$id,\"result\":$1}"
}

send_error() {
  [ -z "$id" ] || send "{\"jsonrpc\":\"2.0\",\"id\":$id,\"error\":{\"code\":$1,\"message\":\"$2\"}}"
}

fail() {
  printf '[alethe-mcp] %s\n' "$1" >&2
  send_error -32000 "$1"
}

# Codex opened outside Alethe reads the same project file: it gets a server with no tools.
answer_locally() {
  case $line in
  *'"initialize"'*)
    send_result '{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"alethe","version":"1"}}'
    ;;
  *'"tools/list"'*) send_result '{"tools":[]}' ;;
  *'"ping"'*) send_result '{}' ;;
  *) send_error -32601 'Alethe planner tools are only available in a Codex terminal opened by Alethe.' ;;
  esac
}

while IFS= read -r line || [ -n "$line" ]; do
  case $line in
  *[![:space:]]*) ;;
  *) continue ;;
  esac
  id=$(request_id "$line")
  if [ -z "$planner" ]; then
    answer_locally
    continue
  fi
  tag=${ALETHE_INSTANCE:-}
  case $tag in
  '' | *[!0-9a-f]*) tag=$(cat "$here/alethe-codex-mcp-default.txt" 2>/dev/null) ;;
  esac
  endpoint=$here/alethe-codex-mcp-$tag.curl
  if [ ! -r "$endpoint" ]; then
    fail 'Alethe planner endpoint not found; reopen this Codex terminal from Alethe.'
    continue
  fi
  if ! command -v curl >/dev/null 2>&1; then
    fail 'curl is not installed, and Codex needs it to reach Alethe.'
    continue
  fi
  answer=$(printf '%s' "$line" |
    curl -q -K "$endpoint" -H "X-Alethe-Planner: $planner" --data-binary @- -w '\n%{http_code}' 2>/dev/null)
  status=${answer##*"$newline"}
  body=${answer%"$newline"*}
  case $status in
  2??)
    case $body in
    *[![:space:]]*) send "$body" ;;
    esac
    ;;
  401) fail 'Alethe rejected this planner token; reopen this Codex terminal from the Alethe window that should run it.' ;;
  000 | '') fail 'Alethe is not reachable; it may have been closed.' ;;
  *) fail "Alethe answered HTTP $status to the planner request." ;;
  esac
done
