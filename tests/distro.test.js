import {test, assertEq} from './harness.js';
import {distroName} from '../extension/lib/distro.js';

test('distro: the short name of the distribution names the original look', () => {
    assertEq(distroName('Ubuntu'), 'Ubuntu');
    assertEq(distroName('Fedora Linux'), 'Fedora');
    assertEq(distroName('Debian GNU/Linux'), 'Debian');
    assertEq(distroName('Manjaro Linux'), 'Manjaro');
    assertEq(distroName('openSUSE Tumbleweed'), 'openSUSE Tumbleweed');
    assertEq(distroName('Linux'), 'Linux');
    assertEq(distroName(null), 'Ubuntu');
    assertEq(distroName(''), 'Ubuntu');
});
