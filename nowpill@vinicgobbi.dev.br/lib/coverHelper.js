// Runs in a process of its own (see sources/art.js), never inside the shell:
//
//   gjs -m coverHelper.js IMAGE COPY SIZE MAX_DIMENSION
//
// Writes a PNG of IMAGE that fits in SIZE x SIZE to COPY and prints its
// histogram. gdk-pixbuf decodes on the thread that asks, even in its async
// functions, so a big cover would freeze the shell; and what a player hands
// over is better not decoded there at all.

import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import System from 'system';

// Builds the "count: (r,g,b) #RRGGBB" lines Model.accentFromHistogram reads
// (ImageMagick's histogram format), from a small copy of the cover.
function histogram(pixbuf) {
    const n = pixbuf.get_n_channels();
    const stride = pixbuf.get_rowstride();
    const px = pixbuf.get_pixels();
    const counts = new Map();
    for (let y = 0; y < pixbuf.get_height(); y++) {
        for (let x = 0; x < pixbuf.get_width(); x++) {
            const i = y * stride + x * n;
            if (n === 4 && px[i + 3] < 128)
                continue;
            // 4 bits per channel: 4096 buckets, close to ImageMagick's -colors.
            const key = ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4);
            counts.set(key, (counts.get(key) ?? 0) + 1);
        }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24).map(([key, count]) => {
        const c = [(key >> 8) & 15, (key >> 4) & 15, key & 15].map(v => v * 17);
        const hex = c.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
        return `${count}: (${c.join(',')}) #${hex}`;
    }).join('\n');
}

const CRC_TABLE = Int32Array.from({length: 256}, (_, n) => {
    for (let k = 0; k < 8; k++)
        n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
    return n;
});

function crc32(bytes) {
    let c = -1;
    for (let i = 0; i < bytes.length; i++)
        c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return ~c;
}

function pngChunk(type, data) {
    const chunk = new Uint8Array(data.length + 12);
    const view = new DataView(chunk.buffer);
    view.setUint32(0, data.length);
    chunk.set(new TextEncoder().encode(type), 4);
    chunk.set(data, 8);
    view.setInt32(data.length + 8, crc32(chunk.subarray(4, data.length + 8)));
    return chunk;
}

// An uncompressed PNG: the shell reads it back on its main thread, three
// times faster than a compressed one (which is all gdk-pixbuf writes).
function savePng(pixbuf, path) {
    const width = pixbuf.get_width();
    const height = pixbuf.get_height();
    const channels = pixbuf.get_n_channels();
    const stride = pixbuf.get_rowstride();
    const px = pixbuf.get_pixels();
    const row = width * channels;
    // Each row starts with its filter: 0, none.
    const rows = new Uint8Array(height * (row + 1));
    for (let y = 0; y < height; y++)
        rows.set(px.subarray(y * stride, y * stride + row), y * (row + 1) + 1);
    const data = Gio.MemoryOutputStream.new_resizable();
    const level0 = new Gio.ZlibCompressor({format: Gio.ZlibCompressorFormat.ZLIB, level: 0});
    data.splice(new Gio.ConverterInputStream({base_stream: Gio.MemoryInputStream.new_from_bytes(rows), converter: level0}),
        Gio.OutputStreamSpliceFlags.CLOSE_SOURCE | Gio.OutputStreamSpliceFlags.CLOSE_TARGET, null);

    const header = new Uint8Array(13);
    const view = new DataView(header.buffer);
    view.setUint32(0, width);
    view.setUint32(4, height);
    header[8] = 8; // bits per channel
    header[9] = channels === 4 ? 6 : 2; // RGBA, RGB

    // Only this user can read it.
    const out = Gio.File.new_for_path(path).create(Gio.FileCreateFlags.PRIVATE, null);
    for (const part of [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), pngChunk('IHDR', header),
        pngChunk('IDAT', data.steal_as_bytes().toArray()), pngChunk('IEND', new Uint8Array(0))])
        out.write_all(part, null);
    out.close(null);
}

const [image, copy, size, maxDimension] = ARGV;
const [format, width, height] = GdkPixbuf.Pixbuf.get_file_info(image);
if (!format || width <= 0 || height <= 0 || width > Number(maxDimension) || height > Number(maxDimension)) {
    printerr('unsupported or oversized image');
    System.exit(1);
}
const small = GdkPixbuf.Pixbuf.new_from_file_at_scale(image, 48, 48, true);
// Shrunk to fit, never enlarged.
const fit = Math.min(1, Number(size) / Math.max(width, height));
const cover = GdkPixbuf.Pixbuf.new_from_file_at_scale(image,
    Math.ceil(width * fit), Math.ceil(height * fit), true);
savePng(cover.apply_embedded_orientation() ?? cover, copy);
print(histogram(small));
