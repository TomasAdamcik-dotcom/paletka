# Changelog

All notable changes to Paletka. Versions follow [semantic versioning](https://semver.org/).

## 1.2.1 — 2026-12-18

- The original look carries the distribution's name (*Fedora*, *Debian*, *Manjaro*, ...)
  in the Theme menu and in the preferences; *Ubuntu* on Ubuntu as before.

## 1.2.0 — 2026-12-18

- **GNOME Shell 48, 49, 50 and 51:** tested on Ubuntu 26.04 (50), Fedora 45 and Manjaro (51),
  Fedora 43 (49) and Debian 13 (48) with `scripts/compat-matrix.sh`. On GNOME 48 (GTK 4.18)
  open GTK4 apps switch light/dark when reopened.
- The preferences window shows the name and version in its header.
- The Theme tile stays right after Dark Style also when GNOME Shell adds its own tiles after
  Paletka (GNOME 51).
- Lighter on the hardware: Paletka no longer rewrites files whose contents did not change (an
  ordinary login wrote 10 files, now none) and closes directories right away instead of
  holding a file descriptor until garbage collection.
- Web pages: about 38 % less memory on very large pages (450 000 elements: 67 → 42 MB).
- Docs: the Firefox add-on is not signed yet (temporary add-on only); Chrome update steps.

## 1.1.1 — 2026-11-16

- Web pages: long-lived pages (chats, feeds) no longer keep removed elements in memory, and
  pages that keep adding styles are rechecked less often while they are busy, so the browser
  stays cool.
- The browser host skips a malformed message instead of stalling and quits on an oversized
  one.
- Tests: the nested E2E session runs in its own systemd scope with a time limit and leaves no
  process behind, even when interrupted.

## 1.1.0 — 2026-11-12

- **Paletka for web pages:** a browser extension for Google Chrome, Chromium and Firefox that
  recolors white and dark pages with the active theme and follows every switch live.
- **Settings… → Browsers** turns browsers on and installs the browser host for each.
- Optional theming of Chrome's own window; Firefox colors its window by itself.
- The toolbar popup shows the active theme with *Recolor web pages* and *Recolor this site*.

## 1.0.1 — 2026-11-11

- The desktop portal is not restarted while it shows a dialog or shares the screen.
- Written files keep their permissions and symlink chains are followed.
- The generated files of deleted themes are removed.
- Running Files operations count as busy; new terminal profiles are restored on turning off.

## 1.0.0 — 2026-11-10

- First release: Ubuntu, Solarized, Gruvbox, Nord and Dracula families with light and dark
  variants for the shell, GTK4/libadwaita and GTK3 apps, accent, terminal, Text Editor,
  VS Code, wallpaper and icons; a built-in theme editor.
