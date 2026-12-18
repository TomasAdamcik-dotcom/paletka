#!/bin/sh
# Paletka on other distributions with GNOME, in rootless podman containers (no VM,
# no admin password): unit tests and the whole E2E scenario in a nested headless
# GNOME Shell (only on the Shell versions metadata.json lists).
# Results: dist/compat/<distro>.log and screenshots in dist/compat/<distro>/.
#   scripts/compat-matrix.sh [fedora fedora43 manjaro debian]
# fedora: GNOME Shell 51, fedora43: 49, manjaro: 51, debian: 48.
# Linux Mint has no GNOME Shell (Cinnamon), so Paletka does not apply there.
# Not covered here (needs a real session/VM): logind, gnome-session, snaps.
set -u
cd "$(dirname "$0")/.." || exit 1
mkdir -p dist/compat
image() { case $1 in
    fedora) echo registry.fedoraproject.org/fedora:latest ;;
    fedora43) echo registry.fedoraproject.org/fedora:43 ;;
    manjaro) echo docker.io/manjarolinux/base:latest ;;
    debian) echo docker.io/library/debian:trixie ;;
esac; }
setup() { case $1 in
    fedora|fedora43) echo "dnf -y -q install gnome-shell gjs mutter nautilus gnome-text-editor dbus-daemon glib2 \
python3 python3-gobject unzip mesa-dri-drivers mesa-libEGL xdg-desktop-portal-gnome gsettings-desktop-schemas \
libadwaita procps-ng fuse3 make findutils gettext util-linux yaru-theme" ;;
    manjaro) echo "pacman -Syu --noconfirm -q gnome-shell gjs mutter nautilus gnome-text-editor dbus glib2 \
python python-gobject unzip mesa xdg-desktop-portal-gnome gsettings-desktop-schemas libadwaita procps-ng \
fuse3 make findutils gettext util-linux" ;;
    debian) echo "apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
gnome-shell gjs nautilus gnome-text-editor dbus dbus-daemon libglib2.0-bin python3 python3-gi gir1.2-gtk-3.0 \
gir1.2-gtk-4.0 gir1.2-adw-1 unzip libgl1-mesa-dri libegl1 xdg-desktop-portal-gnome gsettings-desktop-schemas \
procps fuse3 make findutils gettext util-linux yaru-theme-gtk yaru-theme-icon" ;;
esac; }
for d in ${*:-fedora fedora43 manjaro debian}; do
    echo "== $d"
    rm -rf "dist/compat/$d"
    mkdir -p "dist/compat/$d"
    podman run --rm -v "$PWD:/repo:ro,Z" -v "$PWD/dist/compat/$d:/out:Z" "$(image "$d")" \
        sh -c "$(setup "$d") >/tmp/setup.log 2>&1 || { echo 'FAIL package setup'; tail -15 /tmp/setup.log; exit 1; }; sh /repo/scripts/compat/check.sh" \
        2>&1 | tee "dist/compat/$d.log" | grep -E "^(==|ok|FAIL|GNOME|[0-9]+/[0-9]+)"
done
echo "== summary"
for d in ${*:-fedora fedora43 manjaro debian}; do
    if grep -q "^FAIL" "dist/compat/$d.log" || ! grep -q "^e2e: passed" "dist/compat/$d.log"; then
        echo "FAIL $d"
    else
        echo "OK   $d"
    fi
done
