// The app name with its version after it, in smaller dimmed text, at the start
// of the preferences window's header (the page switcher keeps the middle).
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

export function titleWithVersion(name, version) {
    const box = new Gtk.Box({spacing: 6, margin_start: 6, valign: Gtk.Align.CENTER});
    box.append(new Gtk.Label({label: name, css_classes: ['heading']}));
    if (version)
        box.append(new Gtk.Label({label: version, css_classes: ['caption', 'dim-label'], valign: Gtk.Align.BASELINE}));
    return box;
}

function findHeaderBar(widget) {
    if (widget instanceof Adw.HeaderBar)
        return widget;
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
        const found = findHeaderBar(child);
        if (found)
            return found;
    }
    return null;
}

// Adw.PreferencesWindow has no API for its header: look it up. Without one
// (a libadwaita that builds the window differently) the first page says it.
export function addTitle(window, firstPage, name, version) {
    const header = findHeaderBar(window);
    if (header)
        header.pack_start(titleWithVersion(name, version));
    else
        firstPage.description = version ? `${name} ${version}` : name;
}
