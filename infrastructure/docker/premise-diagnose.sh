#!/bin/sh
set -eu
cd /opt/flowclaim-premise/Premise
export DOTNET_ROOT=/usr/share/dotnet DOTNET_ROOT_X64=/usr/share/dotnet
export DOTNET_BUNDLE_EXTRACT_BASE_DIR=/tmp/premise-bundle
mkdir -p "$DOTNET_BUNDLE_EXTRACT_BASE_DIR"
echo "=== Platform and config ==="
uname -a
find /opt/flowclaim-premise -iname '*.dll' -o -iname '*.daicho' | head -70
grep -inE 'provider|ephemeral|pkg|log' cfg/*daicho || true
for f in /opt/flowclaim-premise/Providers/pkg/premise.kb.ephemeral/*/*/*.deps.json; do
  node -e 'const j=require(process.argv[1]);console.log("PROVIDER_DEPS",JSON.stringify(j.libraries));' "$f"
done
echo "=== Native command startup trace ==="
set +e
(sleep 2; printf '(about)\r\r'; sleep 1; printf '(bye)\r\r') | timeout 12s script -qefc 'strace -f -o /tmp/premise.trace -e trace=file ./premise' /dev/null >/tmp/premise.out 2>&1
rc=$?
cat /tmp/premise.out | tail -35
echo "TRACE_STATUS $rc"
grep -Ei 'ephemeral|/Providers/|\.daicho|\.adapter' /tmp/premise.trace | tail -65
echo "=== Runtime extraction and actual logs ==="
find "$DOTNET_BUNDLE_EXTRACT_BASE_DIR" -type f -name '*.dll' | head -30
find /opt/flowclaim-premise -type f \( -iname '*.log' -o -iname '*.txt' \) | head -25
find /opt/flowclaim-premise -type f -iname '*.log' -exec sh -c 'echo "$1"; tail -15 "$1"' _ {} \;
echo "=== Test using explicit application home ==="
(sleep 2; printf '(+ 10 20)\r\r'; sleep 1; printf '(bye)\r\r') | timeout 10s script -qefc './premise --home /opt/flowclaim-premise/Premise' /dev/null | tail -20
echo "DIAGNOSTIC_COMPLETE"
exit 0
