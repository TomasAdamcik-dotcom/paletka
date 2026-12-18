#!/bin/sh
# Runs inside a scripts/compat-matrix.sh container as root, after the packages.
set -u
gnome-shell --version
# The tests expect UID 1000 (/run/user/1000); some images already have that user.
getent passwd 1000 >/dev/null || useradd -m -u 1000 tester
T=$(getent passwd 1000 | cut -d: -f1)
H=$(getent passwd 1000 | cut -d: -f6)
mkdir -p "$H" /run/user/1000 && chown "$T" "$H" /run/user/1000 && chmod 700 /run/user/1000
cp -r /repo "$H/paletka"
rm -rf "$H/paletka/tests/e2e/out" "$H/paletka/dist" "$H/paletka/browser/node_modules"
chown -R "$T" "$H/paletka"
# GNOME Shell needs a system bus. Without logind (no systemd in the container)
# it must not look for one, so hide the seat directory it checks.
mkdir -p /run/dbus && dbus-daemon --system --fork
rm -rf /run/systemd/seats
as_tester() {
    runuser -u "$T" -- env HOME="$H" XDG_RUNTIME_DIR=/run/user/1000 sh -c "cd $H/paletka && $1"
}
as_tester 'mkdir -p "$XDG_RUNTIME_DIR/paletka-tests"; make test >/tmp/unit.log 2>&1' ||
    { echo "FAIL unit tests"; grep -A1 "^FAIL" /tmp/unit.log | sed 's/^/  unit: /' | head -40; }
grep "passed$" /tmp/unit.log
as_tester 'make zip >/dev/null' || { echo "FAIL make zip"; exit 1; }
if as_tester 'timeout 900 bash tests/e2e/run.sh'; then
    echo "e2e: passed"
else
    echo "FAIL e2e"
fi
cp "$H"/paletka/tests/e2e/out/run-*/*.png "$H"/paletka/tests/e2e/out/run-*/*.log /out/ 2>/dev/null
true
