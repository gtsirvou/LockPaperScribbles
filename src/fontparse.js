'use strict';

/* Reads a font file the parent added (.ttf, .otf, .ttc or .woff) and returns
   { family, ranges }: the font's name and the code points it can draw, as
   merged [from, to] ranges. Throws an Error with a parent-friendly message
   when the file can't be used.
   WOFF2 isn't supported: it needs a Brotli decoder the app doesn't carry. */

window.LPS_parseFont = (function () {
  const tag = (v, o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

  /** tag -> DataView of each table we need, from a plain TrueType/OpenType font
   *  whose table directory starts at `base` (non-zero inside a .ttc). */
  function sfntTables(buf, base) {
    const v = new DataView(buf);
    const n = v.getUint16(base + 4);
    const out = {};
    for (let i = 0; i < n; i++) {
      const r = base + 12 + i * 16;
      const t = tag(v, r);
      const off = v.getUint32(r + 8), len = v.getUint32(r + 12);
      if (off + len > buf.byteLength) throw new Error('bad table');
      out[t] = new DataView(buf, off, len);
    }
    return out;
  }

  async function inflate(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Response(stream).arrayBuffer();
  }

  async function woffTables(buf) {
    const v = new DataView(buf);
    const n = v.getUint16(12);
    const out = {};
    for (let i = 0; i < n; i++) {
      const r = 44 + i * 20;
      const t = tag(v, r);
      if (t !== 'cmap' && t !== 'name') continue;
      const off = v.getUint32(r + 4), comp = v.getUint32(r + 8), orig = v.getUint32(r + 12);
      const raw = new Uint8Array(buf, off, comp);
      const data = comp < orig ? await inflate(raw) : raw.slice().buffer;
      out[t] = new DataView(data);
    }
    return out;
  }

  /** Code points with a real glyph, from the best Unicode cmap subtable. */
  function cmapRanges(v) {
    const n = v.getUint16(2);
    const subs = [];
    for (let i = 0; i < n; i++) {
      const r = 4 + i * 8;
      const p = v.getUint16(r), e = v.getUint16(r + 2), off = v.getUint32(r + 4);
      subs.push({ p, e, off, fmt: v.getUint16(off) });
    }
    const score = s =>
      s.fmt === 12 && ((s.p === 3 && s.e === 10) || s.p === 0) ? 4 :
      s.fmt === 4 && ((s.p === 3 && s.e === 1) || s.p === 0) ? 3 : 0;
    const best = subs.filter(s => score(s)).sort((a, b) => score(b) - score(a))[0];
    if (!best) throw new Error('symbols');
    const ranges = [];
    const add = (a, b) => {
      const last = ranges[ranges.length - 1];
      if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
      else ranges.push([a, b]);
    };
    const o = best.off;
    if (best.fmt === 12) {
      const groups = v.getUint32(o + 12);
      const list = [];
      for (let i = 0; i < groups; i++) {
        const g = o + 16 + i * 12;
        list.push([v.getUint32(g), v.getUint32(g + 4), v.getUint32(g + 8)]);
      }
      list.sort((x, y) => x[0] - y[0]);
      for (const [a, b, glyph] of list) {
        // A group that starts at glyph 0 maps its first code point to "missing".
        const from = glyph === 0 ? a + 1 : a;
        if (from <= b) add(from, Math.min(b, 0x10ffff));
      }
    } else {
      const segX2 = v.getUint16(o + 6);
      const ends = o + 14, starts = ends + segX2 + 2, deltas = starts + segX2, rofs = deltas + segX2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = v.getUint16(ends + s * 2), start = v.getUint16(starts + s * 2);
        const delta = v.getInt16(deltas + s * 2), ro = v.getUint16(rofs + s * 2);
        for (let cp = start; cp <= end && cp !== 0xffff; cp++) {
          let glyph;
          if (ro === 0) glyph = (cp + delta) & 0xffff;
          else {
            const at = rofs + s * 2 + ro + (cp - start) * 2;
            glyph = at + 2 <= v.byteLength ? v.getUint16(at) : 0;
            if (glyph) glyph = (glyph + delta) & 0xffff;
          }
          if (glyph) add(cp, cp);
        }
      }
    }
    return ranges;
  }

  /** The family name from the `name` table. */
  function fontName(v) {
    if (!v) return '';
    const count = v.getUint16(2), strOff = v.getUint16(4);
    const found = [];
    for (let i = 0; i < count; i++) {
      const r = 6 + i * 12;
      const p = v.getUint16(r), lang = v.getUint16(r + 4), id = v.getUint16(r + 6);
      const len = v.getUint16(r + 8), off = strOff + v.getUint16(r + 10);
      if ((id !== 16 && id !== 1) || off + len > v.byteLength) continue;
      let text = '';
      if (p === 0 || p === 3) {
        for (let k = 0; k + 1 < len; k += 2) text += String.fromCharCode(v.getUint16(off + k));
      } else if (p === 1) {
        for (let k = 0; k < len; k++) text += String.fromCharCode(v.getUint8(off + k));
      } else continue;
      // Name ID 1 first: it keeps weights apart ("Arial Black" vs "Arial"),
      // and matches the installed-fonts list (src-tauri/src/sysfonts.rs).
      const rank = (id === 1 ? 0 : 10) + (p === 3 && lang === 0x409 ? 0 : p === 3 ? 1 : 2);
      found.push({ rank, text: text.trim() });
    }
    found.sort((a, b) => a.rank - b.rank);
    return found.find(f => f.text)?.text || '';
  }

  return async function parseFont(buf) {
    let tables;
    try {
      const v = new DataView(buf);
      const sig = tag(v, 0);
      if (sig === 'wOF2') throw new Error('woff2');
      if (sig === 'wOFF') tables = await woffTables(buf);
      else if (sig === 'ttcf') tables = sfntTables(buf, v.getUint32(12));
      else if (sig === 'OTTO' || sig === 'true' || v.getUint32(0) === 0x00010000) tables = sfntTables(buf, 0);
      else throw new Error('notfont');
      if (!tables.cmap) throw new Error('notfont');
      return { family: fontName(tables.name), ranges: cmapRanges(tables.cmap) };
    } catch (err) {
      const why = {
        woff2: 'WOFF2 fonts can\'t be added. Use the .ttf or .otf version of this font.',
        notfont: 'This doesn\'t look like a font file. Use a .ttf, .otf or .woff file.',
        symbols: 'This font only has symbols or pictures, no letters.',
      }[err.message];
      throw new Error(why || 'This font file couldn\'t be read; it may be damaged.');
    }
  };
})();
