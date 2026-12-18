#!/usr/bin/env bash
# Runs the E2E scenario in a headless nested GNOME Shell with isolated XDG dirs,
# its own D-Bus session and its own dconf database. Never touches the real session.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
UUID="paletka@adamciktomas.github.io"
HELPER="helper@paletka.test"
ZIP="$ROOT/dist/$UUID.shell-extension.zip"
OUT="$ROOT/tests/e2e/out/run-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$OUT"

[ -f "$ZIP" ] || { echo "missing $ZIP (run make zip)"; exit 2; }

# Wayland socket paths are limited to 108 bytes: keep the environment short.
E2E="$(mktemp -d "/run/user/$(id -u)/dt-e2e-XXXX")"

# The nested session runs in its own systemd scope: stopping the scope stops
# everything in it, and systemd stops it after MAX_RUNTIME even when this
# script is killed with SIGKILL. The fake systemctl and the nested runtime
# dir come later, so the real ones are kept here.
SYSTEMCTL="$(command -v systemctl || true)"
USER_RUNTIME="/run/user/$(id -u)"
SCOPE="paletka-e2e-$$-${E2E##*-}"
MAX_RUNTIME=15min
user_systemd() {
    XDG_RUNTIME_DIR="$USER_RUNTIME" DBUS_SESSION_BUS_ADDRESS="unix:path=$USER_RUNTIME/bus" "$@"
}
# Unmounts what the session mounted there (the document portal) and removes it.
remove_run_dir() {
    for m in $(mount | awk -v d="$1" 'index($3, d) == 1 {print $3}'); do
        fusermount3 -u "$m" 2>/dev/null || fusermount -u "$m" 2>/dev/null || true
    done
    rm -rf "$1" 2>/dev/null || true
}
USE_SCOPE=false
# Processes of the nested session: they all carry $E2E in their environment
# (XDG_RUNTIME_DIR), not always in their command line.
# (The grep below matches itself; it is gone once the list is read.)
e2e_pids() {
    local pid
    for pid in $(grep -alsF "$E2E/" /proc/[0-9]*/environ 2>/dev/null | cut -d/ -f3); do
        [ -d "/proc/$pid" ] && echo "$pid"
    done
    return 0
}
stop_leftovers() {
    local pids
    pids="$(e2e_pids)"
    [ -n "$pids" ] || return 0
    kill $pids 2>/dev/null || true
    for _ in $(seq 1 20); do
        pids="$(e2e_pids)"
        [ -n "$pids" ] || return 0
        sleep 0.25
    done
    # A shell that lost its D-Bus and runtime dir ignores SIGTERM.
    for _ in $(seq 1 8); do
        kill -9 $pids 2>/dev/null || true
        sleep 0.25
        pids="$(e2e_pids)"
        [ -n "$pids" ] || return 0
    done
}
cleanup() {
    # gnome-shell, gvfsd, wsdd and friends would outlive the nested session.
    if $USE_SCOPE; then
        user_systemd "$SYSTEMCTL" --user stop "$SCOPE.scope" 2>/dev/null || true
    fi
    stop_leftovers
    remove_run_dir "$E2E"
}
trap cleanup EXIT
if [ -n "$SYSTEMCTL" ] && user_systemd systemd-run --user --scope --quiet true 2>/dev/null; then
    USE_SCOPE=true
    # Earlier runs killed before their cleanup: stop their scopes when their
    # script is gone, then remove every run dir without a running scope.
    scopes() {
        user_systemd "$SYSTEMCTL" --user list-units --plain --no-legend 'paletka-e2e-*.scope' | awk '{print $1}'
    }
    for unit in $(scopes); do
        pid="${unit#paletka-e2e-}"
        pid="${pid%%-*}"
        [ -d "/proc/$pid" ] || user_systemd "$SYSTEMCTL" --user stop "$unit" 2>/dev/null || true
    done
    running="$(scopes)"
    for dir in "$USER_RUNTIME"/dt-e2e-*; do
        [ -d "$dir" ] && [ "$dir" != "$E2E" ] || continue
        grep -q -- "-${dir##*-}\.scope$" <<< "$running" || remove_run_dir "$dir"
    done
fi
mkdir -p "$E2E"/{config,data,cache,runtime}
chmod 700 "$E2E/runtime"

# A foreign (non-generated) gtk.css that must survive byte-identical.
mkdir -p "$E2E/config/gtk-4.0"
printf '@define-color accent_color #1c71d8;\n@define-color window_bg_color #fafafa;\n' > "$E2E/config/gtk-4.0/gtk.css"
# A VS Code settings.json (JSONC with a comment) that must come back byte-identical.
mkdir -p "$E2E/config/Code/User"
printf '{\n    // mine\n    "editor.fontSize": 14\n}\n' > "$E2E/config/Code/User/settings.json"

# Isolated home and a fake VS Code CLI that records calls and "installs" Nord.
mkdir -p "$E2E/home" "$E2E/bin"
cat > "$E2E/bin/code" <<'CODE'
#!/bin/sh
echo "$@" >> "$HOME/code-calls.log"
dir="$HOME/.vscode/extensions/arcticicestudio.nord-visual-studio-code-0.19.0"
mkdir -p "$dir"
echo '{"contributes":{"themes":[{"label":"Nord","uiTheme":"vs-dark"}]}}' > "$dir/package.json"
CODE
chmod +x "$E2E/bin/code"
# Without a real VS Code (a test container) its built-in Solarized themes.
if ! ls -d /snap/code/current/usr/share/code /usr/share/code /usr/lib/code >/dev/null 2>&1; then
    dir="$E2E/home/.vscode/extensions/theme-solarized"
    mkdir -p "$dir"
    echo '{"contributes":{"themes":[{"label":"Solarized Light","uiTheme":"vs"},{"label":"Solarized Dark","uiTheme":"vs-dark"}]}}' > "$dir/package.json"
fi
# Never touch the real user systemd from the nested session.
printf '#!/bin/sh\necho "$@" >> "$HOME/systemctl-calls.log"\n' > "$E2E/bin/systemctl"
chmod +x "$E2E/bin/systemctl"
# Many small files so a copy in Files lasts long enough to be "busy".
mkdir -p "$E2E/home/Documents" "$E2E/home/copy-src"
python3 -c "
import sys
for i in range(150000):
    open(f'{sys.argv[1]}/f{i:06d}.txt', 'w').write('x' * 256)
" "$E2E/home/copy-src"

EXT_DIR="$E2E/data/gnome-shell/extensions"
mkdir -p "$EXT_DIR/$UUID"
unzip -q "$ZIP" -d "$EXT_DIR/$UUID"
glib-compile-schemas "$EXT_DIR/$UUID/schemas"
cp -r "$ROOT/tests/e2e/$HELPER" "$EXT_DIR/"

export XDG_CONFIG_HOME="$E2E/config" XDG_DATA_HOME="$E2E/data" XDG_CACHE_HOME="$E2E/cache" \
    XDG_RUNTIME_DIR="$E2E/runtime" XDG_CURRENT_DESKTOP="ubuntu:GNOME" \
    GSETTINGS_SCHEMA_DIR="$EXT_DIR/$UUID/schemas:/usr/share/glib-2.0/schemas" \
    E2E_ROOT="$ROOT" E2E_OUT="$OUT" E2E_UUID="$UUID" HOME="$E2E/home" PATH="$E2E/bin:$PATH"
# No gvfs in the nested session: its daemons and their wsdd helper outlive it.
export GIO_USE_VFS=local GVFS_DISABLE_FUSE=1
# Ubuntu's session mode where there is one (other distributions: plain GNOME).
SHELL_MODE=user
[ -f /usr/share/gnome-shell/modes/ubuntu.json ] && SHELL_MODE=ubuntu
# E2E_ANY_SHELL=1 loads Paletka on a GNOME Shell its metadata does not list
# (to see whether another version works before listing it).
export SHELL_MODE E2E_ANY_SHELL="${E2E_ANY_SHELL:-0}"
unset WAYLAND_DISPLAY DISPLAY DBUS_SESSION_BUS_ADDRESS
# Set by a real session; Files 51 does not start its D-Bus helper without it.
export XDG_SESSION_TYPE=wayland

IN_SCOPE=()
if $USE_SCOPE; then
    IN_SCOPE=(env XDG_RUNTIME_DIR="$USER_RUNTIME" DBUS_SESSION_BUS_ADDRESS="unix:path=$USER_RUNTIME/bus"
        systemd-run --user --scope --quiet --collect --unit="$SCOPE" -p RuntimeMaxSec="$MAX_RUNTIME"
        env -u DBUS_SESSION_BUS_ADDRESS XDG_RUNTIME_DIR="$XDG_RUNTIME_DIR")
fi

set +e
"${IN_SCOPE[@]}" dbus-run-session -- bash -c '
    set -e
    gsettings set org.gnome.shell disable-user-extensions false
    [ "$E2E_ANY_SHELL" = 1 ] && gsettings set org.gnome.shell disable-extension-version-validation true
    gsettings set org.gnome.shell enabled-extensions "[\"$E2E_UUID\", \"helper@paletka.test\"]"
    gsettings set org.gnome.shell.extensions.paletka restart-background-services false
    gsettings set org.gnome.desktop.interface gtk-theme Yaru
    gsettings set org.gnome.desktop.interface icon-theme Yaru
    gsettings set org.gnome.desktop.interface color-scheme default
    # Keep desktop icons and file indexers away from the real home directory.
    gsettings set org.gnome.shell disabled-extensions "[\"ding@rastersoft.com\"]"

    gsettings set org.freedesktop.Tracker3.Miner.Files index-recursive-directories "[]" || true
    gsettings set org.freedesktop.Tracker3.Miner.Files index-single-directories "[]" || true
    gsettings set org.freedesktop.Tracker3.Miner.Files crawling-interval -2 || true
    gnome-shell --headless --wayland --no-x11 --mode="$SHELL_MODE" --virtual-monitor 1600x1000 \
        > "$E2E_OUT/shell.log" 2>&1 &
    SHELL_PID=$!
    trap "kill $SHELL_PID 2>/dev/null" EXIT
    for _ in $(seq 1 60); do
        gdbus call --session -d org.gnome.Shell -o /org/gnome/Shell \
            -m org.freedesktop.DBus.Properties.Get org.gnome.Shell ShellVersion >/dev/null 2>&1 && break
        sleep 0.5
    done
    sleep 2
    set +e
    gjs -m "$E2E_ROOT/tests/e2e/scenario.js" > "$E2E_OUT/scenario.txt" 2>&1
    STATUS=$?
    kill $SHELL_PID 2>/dev/null
    wait $SHELL_PID 2>/dev/null
    exit $STATUS
' > "$OUT/session.log" 2>&1
STATUS=$?
stop_leftovers
LEFT="$(e2e_pids)"
if [ -n "$LEFT" ]; then
    echo "FAIL: processes of the nested session still run:"
    ps -o pid,cmd -p $LEFT
    STATUS=1
fi
cat "$OUT/scenario.txt" 2>/dev/null
grep -E "paletka|Paletka|JS ERROR" "$OUT/shell.log" > "$OUT/extension-log.txt" || true
echo "artifacts: $OUT"
exit $STATUS
