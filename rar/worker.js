/* Unpacks one RAR archive off the main thread.
   The archive is read in slices, never loaded whole. Big results are written to the browser's private
   disk space (OPFS) so a phone does not have to hold them in memory. */
'use strict';
const VERSION = self.location.search;
importScripts('volumes.js' + VERSION, 'unrar.js' + VERSION);

const ARCHIVE = '@@archive@@';
const USE_DISK_ABOVE = 150 * 1048576;   // total unpacked size
const SEGMENT_SIZE = 48 * 1048576;      // hand finished files to the page at least this often
const SEGMENT_MS = 700;

const say = (type, data) => self.postMessage(Object.assign({ type }, data));

/* ---- CRC-32 (the ZIP download needs one per file) ---- */
const T = (() => {
  const t = Array.from({ length: 8 }, () => new Uint32Array(256));
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[0][n] = c >>> 0;
  }
  for (let n = 0; n < 256; n++) for (let k = 1; k < 8; k++) t[k][n] = (t[k - 1][n] >>> 8) ^ t[0][t[k - 1][n] & 255];
  return t;
})();
const [T0, T1, T2, T3, T4, T5, T6, T7] = T;
function crc32(crc, b) {
  let c = ~crc, i = 0;
  const end = b.length - 7;
  for (; i < end; i += 8) {
    c ^= b[i] | b[i + 1] << 8 | b[i + 2] << 16 | b[i + 3] << 24;
    c = T7[c & 255] ^ T6[c >>> 8 & 255] ^ T5[c >>> 16 & 255] ^ T4[c >>> 24]
      ^ T3[b[i + 4]] ^ T2[b[i + 5]] ^ T1[b[i + 6]] ^ T0[b[i + 7]];
  }
  for (; i < b.length; i++) c = T0[(c ^ b[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

/* ---- Reading ---- */
class Source {
  constructor(blob) { this.blob = blob; this.size = blob.size; this.pos = 0; this.buf = new Uint8Array(0); this.at = 0; this.ahead = 65536; }
  read(heap, ptr, size) {
    let done = 0;
    while (done < size && this.pos < this.size) {
      let off = this.pos - this.at;
      if (off < 0 || off >= this.buf.length) {
        // Straight-through reading earns a bigger read-ahead; jumping around resets it.
        this.ahead = off === this.buf.length ? Math.min(this.ahead * 2, 4194304) : 65536;
        const end = Math.min(this.size, this.pos + Math.max(this.ahead, size - done));
        this.buf = new Uint8Array(new FileReaderSync().readAsArrayBuffer(this.blob.slice(this.pos, end)));
        this.at = this.pos; off = 0;
        if (!this.buf.length) break;
      }
      const n = Math.min(size - done, this.buf.length - off);
      heap.set(this.buf.subarray(off, off + n), ptr + done);
      done += n; this.pos += n;
    }
    return done;
  }
}

/* ---- Writing. A segment holds several unpacked files back to back. ---- */
class MemorySegment {
  constructor() { this.size = 0; this.blobs = []; this.chunks = []; this.loose = 0; }
  write(bytes) {
    this.chunks.push(bytes.slice()); this.size += bytes.length; this.loose += bytes.length;
    if (this.loose >= 16777216) this.settle();
  }
  settle() { if (this.chunks.length) { this.blobs.push(new Blob(this.chunks)); this.chunks = []; this.loose = 0; } }
  view(from, size) { this.settle(); return new Blob(this.blobs).slice(from, from + size); }
  async finish() { this.settle(); return new Blob(this.blobs); }
}
class DiskSegment {
  constructor(file, handle) { this.file = file; this.handle = handle; this.size = 0; }
  write(bytes) {
    let n = 0;
    while (n < bytes.length) {
      const w = this.handle.write(bytes.subarray(n), { at: this.size });
      if (!w) throw new DOMException('Disk full', 'QuotaExceededError');
      n += w; this.size += w;
    }
  }
  view(from, size) {
    const b = new Uint8Array(size);
    this.handle.read(b, { at: from });
    return new Blob([b]);
  }
  async finish() {
    await this.handle.flush(); await this.handle.close();
    const file = await this.file.getFile();
    // Make sure what landed on disk can really be read back before offering it as a download
    if (file.size !== this.size || (await file.slice(-16).arrayBuffer()).byteLength !== Math.min(16, this.size)) throw new DOMException('Bad read-back', 'DiskError');
    return file;
  }
}

async function segmentMaker(total, folder, noDisk) {
  if (!noDisk && total > USE_DISK_ABOVE && navigator.storage && navigator.storage.getDirectory) {
    let dir = null;
    try {
      dir = await navigator.storage.getDirectory();
      for (const name of folder) dir = await dir.getDirectoryHandle(name, { create: true });
      const probe = await dir.getFileHandle('probe', { create: true });
      const h = await probe.createSyncAccessHandle();
      await h.close();
    } catch (e) { dir = null; }          // private browsing: fall back to memory
    if (dir) {
      let n = 0;
      return async () => {
        const file = await dir.getFileHandle('s' + n++, { create: true });
        return new DiskSegment(file, await file.createSyncAccessHandle());
      };
    }
  }
  return async () => new MemorySegment();
}

/* ---- The job ---- */
self.onmessage = async ({ data: job }) => {
  try { await run(job); }
  catch (e) { say('fail', { reason: { QuotaExceededError: 'space', DiskError: 'disk' }[e && e.name] || 'crash', detail: String(e && e.message || e) }); }
};

async function run({ parts, password, folder, noDisk }) {
  const wasm = await fetch('unrar.wasm' + VERSION);
  if (!wasm.ok) return say('fail', { reason: 'offline' });
  const M = await Module({ wasmBinary: await wasm.arrayBuffer() });

  const volumes = new Map(parts.map(p => [p.idx, p.file]));
  const open = new Map();
  let nextFd = 1, missing = 0, ioError = null;
  let seg = null, onCreate = null, onWrite = null, findOutput = () => null;

  M.extractor = {
    open(name) {
      let blob = null;
      if (name.startsWith(ARCHIVE)) {
        const { idx } = parseVolume(name);
        blob = volumes.get(idx);
        if (!blob) missing = missing || idx;
      } else blob = findOutput(name);    // an archive can say "same contents as that other file"
      if (!blob) return 0;
      open.set(nextFd, new Source(blob));
      return nextFd++;
    },
    create(name) { const fd = nextFd++; open.set(fd, onCreate(name)); return fd; },
    close(fd) { open.delete(fd); },
    read(fd, ptr, size) {
      const s = open.get(fd);
      if (!(s instanceof Source)) return -1;
      try { return s.read(M.HEAPU8, ptr, size); } catch (e) { ioError = ioError || 'read'; return -1; }
    },
    write(fd, ptr, size) {
      try { onWrite(open.get(fd), M.HEAPU8.subarray(ptr, ptr + size)); return true; }
      catch (e) {
        // UnRAR carries on after a failed write, so stop the job from here: the page ends this worker on "fail"
        if (!ioError) {
          ioError = e.name === 'QuotaExceededError' ? 'space' : seg instanceof DiskSegment ? 'disk' : 'memory';
          say('fail', { reason: ioError, detail: String(e && e.message || e) });
        }
        return false;
      }
    },
    tell(fd) { const s = open.get(fd); return s ? s.pos : -1; },
    seek(fd, pos, from) {
      const s = open.get(fd);
      if (!s) return false;
      const to = from === 'SET' ? pos : from === 'CUR' ? s.pos + pos : s.size + pos;
      if (to < 0) return false;
      s.pos = to;
      return true;
    },
  };

  const openArchive = listOnly => {
    const arc = new M.RarArchive();
    const head = arc.open(ARCHIVE + '.part1.rar', password || '', listOnly);
    return { arc, code: head.state.errCode, flags: head.flags };
  };
  const locked = code => code === 22 || code === 24;

  /* 1. Read the contents list */
  if (!volumes.has(1)) return say('part', { idx: 1 });
  let { arc, code, flags } = openArchive(true);
  if (locked(code)) return say('password', { wrong: !!password });
  if (code) return say('fail', { reason: ioError || (code === 11 ? 'memory' : 'notrar') });
  const entries = [];
  let total = 0, tail = 0;
  for (;;) {
    const h = arc.getFileHeader();
    if (h.state.errCode) { tail = h.state.errCode === 10 ? 0 : h.state.errCode; break; }
    const dir = !!(h.flags & 0x20);
    const size = dir || !(h.unpSize < 1e15) ? 0 : h.unpSize;    // streamed archives can leave the size blank
    entries.push({ i: entries.length, name: h.name, size, dir, locked: !!(h.flags & 4), dos: h.time >>> 0 });
    total += size;
    const s = arc.readFile(true);
    if (s.errCode) { tail = s.errCode; break; }
  }
  arc.delete();
  if (!entries.length && tail && !missing) {
    if (locked(tail) || (flags & 0x80)) return say('password', { wrong: !!password, unsure: true });
    return say('fail', { reason: ioError || 'damaged' });
  }
  say('list', { entries, total });
  if (missing) return say('part', { idx: missing });
  if (!password && entries.some(e => e.locked)) return say('password', { wrong: false });

  /* 2. Unpack everything */
  const newSegment = await segmentMaker(total, folder, noDisk);
  seg = await newSegment();
  let items = [], since = performance.now();
  let cur = null, done = 0, lastTick = 0, unlocked = false, bad = 0;
  const outputs = new Map();

  onCreate = () => { cur = { pos: 0, size: 0, crc: 0, from: seg.size, made: true }; return cur; };
  onWrite = (out, bytes) => {
    seg.write(bytes);
    out.crc = crc32(out.crc, bytes);
    out.size += bytes.length; out.pos = out.size;
    done += bytes.length;
    const now = performance.now();
    if (now - lastTick > 80) { lastTick = now; say('progress', { done }); }
  };
  findOutput = name => {
    const o = outputs.get(name);
    if (!o) return null;
    return o.seg === seg ? seg.view(o.from, o.size) : o.blob && o.blob.slice(o.from, o.from + o.size);
  };
  const publish = async () => {
    if (!items.length) return;
    const blob = await seg.finish();
    for (const o of outputs.values()) if (o.seg === seg) { o.blob = blob; o.seg = null; }
    say('files', { blob, items });
    seg = await newSegment(); items = []; since = performance.now();
  };

  ({ arc, code } = openArchive(false));
  if (locked(code)) return say('password', { wrong: !!password });
  if (code) return say('fail', { reason: ioError || 'damaged' });
  let end = 0;
  for (let i = 0; ; i++) {
    const h = arc.getFileHeader();
    if (h.state.errCode) { end = h.state.errCode === 10 ? 0 : h.state.errCode; break; }
    const e = entries[i];
    cur = null;
    const s = arc.readFile(!!(e && e.dir));
    if (ioError) return say('fail', { reason: ioError });
    if (s.errCode) {
      if (missing) return say('part', { idx: missing });
      if (s.errCode === 11) return say('fail', { reason: 'memory' });
      if (locked(s.errCode)) return say('password', { wrong: !!password });
      // Old archives cannot tell a wrong password from damage
      if (e && e.locked && !unlocked) return say('password', { wrong: true, unsure: true });
      bad++;
    } else if (e && e.locked && e.size) unlocked = true;
    if (!e) break;
    if (!e.dir) {
      if (cur) {
        items.push({ i, from: cur.from, size: cur.size, crc: cur.crc, bad: !!s.errCode });
        outputs.set(h.name, { seg, from: cur.from, size: cur.size, blob: null });
      } else items.push({ i, link: true, bad: !!s.errCode });
    }
    if (seg.size >= SEGMENT_SIZE || performance.now() - since > SEGMENT_MS) await publish();
  }
  arc.delete();
  if (missing) { await publish(); return say('part', { idx: missing }); }
  await publish();
  say('done', { bad, cut: !!(end || tail) });
}
