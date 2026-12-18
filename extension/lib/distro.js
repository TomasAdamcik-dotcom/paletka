// The name of the distribution, for the original look ("Ubuntu", "Fedora", ...).
import GLib from 'gi://GLib';

// osName: NAME from os-release ("Fedora Linux", "Debian GNU/Linux").
export function distroName(osName = GLib.get_os_info('NAME')) {
    const short = (osName ?? '').replace(/ (GNU\/)?Linux$/, '').trim();
    return short || 'Ubuntu';
}
