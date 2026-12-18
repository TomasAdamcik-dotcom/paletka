// Recolors a page with a Paletka palette, from the computed styles of its
// elements. Elements are processed in chunks (the first one right away, the
// rest when the page is idle); within a chunk all styles are read before any is
// written. Original inline values are kept so revert() restores the page.
import {parseRgb, saturation, toCss} from './colors.js';
import {mapBackground, mapText, mapBorder, isNeutralGradient} from './mapping.js';

// Inline properties Paletka writes; their original values come back on revert().
const INLINE_PROPS = ['color', 'background-color', 'background-image', 'border-color'];
const SKIP = new Set(['HEAD', 'SCRIPT', 'STYLE', 'LINK', 'META', 'TITLE', 'TEMPLATE', 'NOSCRIPT', 'BR',
    'IMG', 'VIDEO', 'CANVAS', 'PICTURE', 'IFRAME', 'EMBED', 'OBJECT']);
const COLOR_FN = /(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)|#[0-9a-f]{3,8}\b/gi;
const STYLE_ID = 'paletka-style';
const WHITE = {r: 255, g: 255, b: 255, a: 1};

export class Recolorer {
    constructor(document, palette, {shadowRootOf = el => el.shadowRoot, chunkSize = 1000} = {}) {
        this._doc = document;
        this._shadowRootOf = shadowRootOf;
        this._chunkSize = chunkSize;
        this._cache = new Map();
        this._ctx = null;
        this._info = new WeakMap(); // element -> original colors and inline values
        this._touched = new Set();
        this._queue = [];
        this._removed = [];
        this._scheduled = false;
        this._recheckId = 0;
        this._lastRecheck = -Infinity;
        this._recheckGap = 0;
        this._observer = null;
        this._applied = false;
        this._setPalette(palette);
    }

    // Any CSS color to {r, g, b, a}: rgb() directly, everything else (oklch(),
    // color(), color-mix(), named colors) through a 1×1 canvas.
    _parse(text) {
        if (!text || text === 'transparent' || text === 'none')
            return null;
        const fast = parseRgb(text);
        if (fast)
            return fast.a === 0 ? null : fast;
        if (this._cache.has(text))
            return this._cache.get(text);
        this._ctx ??= this._doc.createElement('canvas').getContext('2d', {willReadFrequently: true});
        const ctx = this._ctx;
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = '#000';
        ctx.fillStyle = text;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        const value = a === 0 ? null : {r, g, b, a: a / 255};
        this._cache.set(text, value);
        return value;
    }

    _setPalette(palette) {
        this._palette = palette;
        this._P = Object.fromEntries(Object.entries(palette.colors).map(([k, v]) => [k, this._parse(v)]));
        this._dark = palette.dark;
    }

    // The page background right away; the elements once the document is parsed
    // (before that, most of the page's styles are not there yet).
    apply() {
        if (this._applied)
            return;
        this._applied = true;
        this._writeStyle();
        if (this._doc.readyState === 'loading')
            this._doc.addEventListener('DOMContentLoaded', () => this._start(), {once: true});
        else
            this._start();
        this._doc.defaultView?.addEventListener('load', () => this._recheck(), {once: true});
    }

    _start() {
        if (!this._applied)
            return;
        const root = this._doc.documentElement;
        this._readBase();
        this._observer = new MutationObserver(records => this._onMutations(records));
        this._observe(this._doc);
        this._enqueue(this._collect(root, true));
        this._runChunk();
        // Only now: color-scheme changes the default text color of the page.
        this._setColorScheme();
    }

    _setColorScheme() {
        const root = this._doc.documentElement;
        this._colorScheme ??= [root.style.getPropertyValue('color-scheme'), root.style.getPropertyPriority('color-scheme')];
        root.style.setProperty('color-scheme', this._dark ? 'dark' : 'light', 'important');
    }

    // The page's own background (body, else html), read before it is changed.
    _readBase() {
        // Our own html background must not count as the page's.
        const style = this._doc.getElementById(STYLE_ID);
        if (style)
            style.media = 'not all';
        const found = [this._doc.body, this._doc.documentElement]
            .map(el => el && (this._info.get(el)?.bg ?? this._parse(getComputedStyle(el).backgroundColor)))
            .find(c => c && c.a > 0.5);
        if (style)
            style.media = '';
        this._baseKnown = !!found;
        this._base = found ?? WHITE;
    }

    // Styles that arrive later can give transparent elements a background (and
    // the page its base color): read those again and recolor.
    // Runs in idle-time chunks like the first pass.
    _recheck() {
        if (!this._applied || !this._observer)
            return;
        // Pages that keep adding styles (CSS-in-JS) are looked at less and
        // less often; after a quiet while, right away again.
        const now = performance.now();
        this._recheckGap = now - this._lastRecheck < 5000 ? Math.min(Math.max(2 * this._recheckGap, 1000), 30000) : 0;
        this._lastRecheck = now;
        this._prune();
        const knew = this._baseKnown;
        this._readBase();
        this._rewriteAll ||= !knew && this._baseKnown;
        this._recheckQueue = [...this._touched];
        this._runRecheck();
    }

    _runRecheck() {
        if (!this._applied || !this._recheckQueue?.length)
            return;
        const start = performance.now();
        const root = this._doc.documentElement;
        // Read the whole chunk first, then write (as in the first pass).
        const changed = [];
        for (const el of this._recheckQueue.splice(0, this._chunkSize)) {
            const info = this._info.get(el);
            if (!info || !el.isConnected)
                continue;
            if (!info.bg && el !== root) {
                const bg = this._parse(getComputedStyle(el).backgroundColor);
                if (bg) {
                    info.bg = bg;
                    changed.push([el, info]);
                    continue;
                }
            }
            if (this._rewriteAll)
                changed.push([el, info]);
        }
        for (const [el, info] of changed)
            this._write(el, info);
        performance.measure('paletka-recheck', {start});
        if (this._recheckQueue.length)
            this._idle(() => this._runRecheck());
        else
            this._rewriteAll = false;
    }

    _idle(fn) {
        if (globalThis.requestIdleCallback)
            requestIdleCallback(fn, {timeout: 200});
        else
            setTimeout(fn, 16);
    }

    // Elements the page removed are forgotten (long-lived pages add and
    // remove many); if they come back they are read again.
    _prune() {
        for (const el of this._touched) {
            if (!el.isConnected) {
                this._touched.delete(el);
                this._info.delete(el);
            }
        }
    }

    // After the next frame: the browser has then restyled the page for the new
    // styles itself, so the recheck's reads do not force that work.
    _scheduleRecheck() {
        if (this._recheckId)
            return;
        const wait = Math.max(50, this._lastRecheck + this._recheckGap - performance.now());
        this._recheckId = setTimeout(() => {
            this._recheckId = 0;
            requestAnimationFrame(() => this._idle(() => this._recheck()));
        }, wait);
    }

    // Removed elements are forgotten once the page is idle, unless they came
    // back (a move): long-lived pages remove many, and kept they would stay
    // in memory.
    _forgetRemoved() {
        const removed = this._removed;
        this._removed = [];
        const forget = el => {
            if (this._touched.delete(el))
                this._info.delete(el);
        };
        for (const node of removed) {
            if (node.isConnected)
                continue;
            forget(node);
            for (const el of node.querySelectorAll('*'))
                forget(el);
        }
    }

    update(palette) {
        this._setPalette(palette);
        if (!this._applied)
            return;
        this._writeStyle();
        if (this._observer)
            this._setColorScheme();
        this._prune();
        for (const el of this._touched)
            this._write(el, this._info.get(el));
    }

    revert() {
        this._observer?.disconnect();
        this._observer = null;
        clearTimeout(this._recheckId);
        this._recheckId = 0;
        this._recheckQueue = [];
        this._queue = [];
        this._removed = [];
        for (const el of this._touched) {
            const info = this._info.get(el);
            for (const prop of INLINE_PROPS) {
                const original = info.inline?.[prop];
                if (original)
                    el.style.setProperty(prop, original[0], original[1]);
                else
                    el.style.removeProperty(prop);
            }
            this._info.delete(el);
        }
        this._touched.clear();
        if (this._colorScheme) {
            const [value, priority] = this._colorScheme;
            const root = this._doc.documentElement;
            if (value)
                root.style.setProperty('color-scheme', value, priority);
            else
                root.style.removeProperty('color-scheme');
            if (!root.getAttribute('style'))
                root.removeAttribute('style');
            this._colorScheme = null;
        }
        this._doc.getElementById(STYLE_ID)?.remove();
        this._applied = false;
    }

    _writeStyle() {
        let style = this._doc.getElementById(STYLE_ID);
        if (!style) {
            style = this._doc.createElement('style');
            style.id = STYLE_ID;
            this._doc.documentElement.append(style);
        }
        style.textContent = `html { background-color: ${toCss(this._P.background)} !important; }`;
    }

    _observe(root) {
        this._observer.observe(root, {childList: true, subtree: true});
    }

    _collect(root, includeRoot = false) {
        const out = includeRoot ? [root] : [];
        const walk = node => {
            for (const el of node.querySelectorAll('*')) {
                out.push(el);
                const shadow = this._shadowRootOf(el);
                if (shadow) {
                    this._observe(shadow);
                    walk(shadow);
                }
            }
        };
        walk(root);
        return out;
    }

    _onMutations(records) {
        const added = [];
        for (const record of records) {
            for (const node of record.removedNodes) {
                if (node.nodeType === 1)
                    this._removed.push(node);
            }
            for (const node of record.addedNodes) {
                if (node.nodeName === 'STYLE' && node.id !== STYLE_ID)
                    this._scheduleRecheck();
                else if (node.nodeName === 'LINK' && /stylesheet/i.test(node.rel))
                    node.addEventListener('load', () => this._scheduleRecheck(), {once: true});
                if (node.nodeType === 1 && node.id !== STYLE_ID) {
                    for (const el of this._collect(node, true))
                        added.push(el);
                }
            }
        }
        if (added.length) {
            this._enqueue(added);
            this._schedule();
        }
        if (this._removed.length && !this._forgetScheduled) {
            this._forgetScheduled = true;
            this._idle(() => {
                this._forgetScheduled = false;
                this._forgetRemoved();
            });
        }
    }

    // A loop, not push(...elements): huge pages overflow the call stack.
    _enqueue(elements) {
        for (const el of elements)
            this._queue.push(el);
    }

    _schedule() {
        if (this._scheduled || !this._queue.length)
            return;
        this._scheduled = true;
        this._idle(() => {
            this._scheduled = false;
            this._runChunk();
        });
    }

    _runChunk() {
        if (!this._applied)
            return;
        const start = performance.now();
        const chunk = this._queue.splice(0, this._chunkSize);
        // Read everything first: writing first would make later reads see
        // colors this chunk has just changed.
        const read = [];
        const pending = new Map(); // read in this chunk, not written yet
        for (const el of chunk) {
            if (!el.isConnected || this._info.has(el) || SKIP.has(el.tagName) ||
                (el instanceof SVGElement && el.tagName.toLowerCase() !== 'svg'))
                continue;
            const info = this._read(el, pending);
            pending.set(el, info);
            read.push([el, info]);
        }
        for (const [el, info] of read) {
            this._info.set(el, info);
            this._touched.add(el);
            this._write(el, info);
        }
        performance.measure('paletka-chunk', {start});
        if (this._queue.length)
            this._schedule();
        else if (!performance.getEntriesByName('paletka-done').length)
            performance.mark('paletka-done');
    }

    _read(el, pending) {
        const s = getComputedStyle(el);
        const parent = el.parentElement ?? el.parentNode?.host ?? null;
        // The parent already shows a theme color (we wrote it, or it inherits
        // one): the same color here is inherited from it and needs nothing.
        const parentInfo = parent && (this._info.get(parent) ?? pending.get(parent));
        const themed = parentInfo && (parentInfo.wroteColor || parentInfo.inherited);
        const inherited = !!themed && s.color === getComputedStyle(parent).color;
        const stops = s.backgroundImage.includes('gradient')
            ? (s.backgroundImage.match(COLOR_FN) ?? []).map(c => this._parse(c) ?? {r: 0, g: 0, b: 0, a: 0})
            : null;
        // Most elements have none: keep nothing for them (big pages hold
        // hundreds of thousands of these records).
        let inline = null;
        for (const prop of INLINE_PROPS) {
            const value = el.style.getPropertyValue(prop);
            if (value)
                (inline ??= {})[prop] = [value, el.style.getPropertyPriority(prop)];
        }
        return {
            // The page background is the style element's job.
            bg: el === this._doc.documentElement ? null : this._parse(s.backgroundColor),
            fg: inherited ? null : this._parse(s.color),
            inherited,
            border: parseFloat(s.borderTopWidth) > 0 ? this._parse(s.borderTopColor) : null,
            neutralGradient: stops !== null && isNeutralGradient(stops),
            // Icons drawn with a mask show their background color like text.
            mask: (s.maskImage || s.webkitMaskImage || 'none') !== 'none',
            isLink: el.tagName === 'A' || (parentInfo ? parentInfo.isLink : !!el.closest?.('a')),
            inline,
            wroteColor: false,
        };
    }

    _write(el, info) {
        const set = (prop, color, alpha) => el.style.setProperty(prop, toCss(color, alpha), 'important');
        if (info.bg && info.bg.a > 0) {
            const m = info.mask
                ? mapText(info.bg, this._base, this._P, {isLink: info.isLink})
                : mapBackground(info.bg, this._base, this._P);
            if (m)
                set('background-color', m, info.bg.a);
        }
        if (info.fg) {
            const m = mapText(info.fg, this._base, this._P, {isLink: info.isLink});
            if (m) {
                set('color', m, info.fg.a);
                info.wroteColor = true;
            }
        }
        if (info.border && saturation(info.border) >= 0) {
            const m = mapBorder(info.border, this._P);
            if (m)
                set('border-color', m, m.a);
        }
        if (info.neutralGradient)
            el.style.setProperty('background-image', 'none', 'important');
    }
}
