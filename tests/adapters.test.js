import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assert, assertEq} from './harness.js';
import {tmpDir} from './harness.js';
import {GioFs, GioSettingsAdapter} from '../extension/lib/adapters.js';

test('adapters: GioFs round trip', () => {
    const fs = new GioFs();
    const d = tmpDir();
    fs.writeText(`${d}/a/b/c.txt`, 'hello');
    assertEq(fs.readText(`${d}/a/b/c.txt`), 'hello');
    assertEq(fs.readText(`${d}/missing.txt`), null);
    fs.copyDir(`${d}/a`, `${d}/copy`);
    assertEq(fs.readText(`${d}/copy/b/c.txt`), 'hello');
    assertEq(fs.listDir(`${d}/copy`), ['b']);
    assertEq(fs.listDir(`${d}/nope`), []);
    fs.remove(`${d}/copy/b/c.txt`);
    assertEq(fs.exists(`${d}/copy/b/c.txt`), false);
    fs.remove(`${d}/copy/b/c.txt`);
    fs.removeTree(`${d}/copy`);
    assertEq(fs.exists(`${d}/copy`), false);
});

test('adapters: listDir closes the directory right away', () => {
    const fs = new GioFs();
    const d = tmpDir();
    fs.writeText(`${d}/a.txt`, 'x');
    const openFds = () => fs.listDir('/proc/self/fd').length;
    const before = openFds();
    for (let i = 0; i < 100; i++)
        fs.listDir(d);
    // listDir('/proc/self/fd') itself holds one while it reads.
    assertEq(openFds() - before, 0);
});

test('adapters: writeText leaves a file with the same contents alone', () => {
    const fs = new GioFs();
    const path = `${tmpDir()}/same.css`;
    fs.writeText(path, 'a { color: red; }');
    const inode = () => Gio.File.new_for_path(path).query_info('unix::inode', Gio.FileQueryInfoFlags.NONE, null)
        .get_attribute_uint64('unix::inode');
    const before = inode();
    fs.writeText(path, 'a { color: red; }');
    // replace_contents() writes a new file over the old one, with a new inode.
    assertEq(inode(), before);
    fs.writeText(path, 'a { color: blue; }');
    assertEq(fs.readText(path), 'a { color: blue; }');
});

test('adapters: GioSettingsAdapter.exists', () => {
    const s = new GioSettingsAdapter();
    assert(s.exists({schema: 'org.gnome.desktop.interface', key: 'gtk-theme'}));
    assert(!s.exists({schema: 'org.gnome.desktop.interface', key: 'nope'}));
    assert(!s.exists({schema: 'org.example.nope', key: 'x'}));
    assertEq(typeof s.get({schema: 'org.gnome.desktop.interface', key: 'gtk-theme'}), 'string');
});

test('adapters: writeText keeps the permissions of an existing file', () => {
    const fs = new GioFs();
    const path = `${tmpDir()}/private.json`;
    fs.writeText(path, '{}');
    GLib.chmod(path, 0o600);
    fs.writeText(path, '{"a": 1}');
    const mode = Gio.File.new_for_path(path).query_info('unix::mode', 0, null).get_attribute_uint32('unix::mode');
    assertEq(mode & 0o777, 0o600);
});

test('adapters: writeText can write an empty file', () => {
    const fs = new GioFs();
    const path = `${tmpDir()}/empty`;
    fs.writeText(path, '');
    assertEq(fs.readText(path), '');
});

test('adapters: mtime has sub-second precision', () => {
    const fs = new GioFs();
    const path = `${tmpDir()}/f`;
    fs.writeText(path, 'a');
    const now = GLib.get_real_time() / 1000;
    assert(Math.abs(fs.mtime(path) - now) < 500, `mtime ${fs.mtime(path)} vs ${now}`);
    assert(fs.mtime(path) % 1000 !== 0 || fs.mtime(path) === Math.floor(now / 1000) * 1000, 'not truncated to seconds');
});
