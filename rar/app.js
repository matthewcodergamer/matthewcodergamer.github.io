'use strict';
const VERSION = '?v=1';
const $ = id => document.getElementById(id);
const el = (tag, props, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter(k => k != null));
  return n;
};
const icon = path => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: 22, height: 22, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'aria-hidden': 'true' })) s.setAttribute(k, v);
  const p = document.createElementNS(s.namespaceURI, 'path');
  p.setAttribute('d', path); s.append(p);
  return s;
};
const DOWN = 'M12 3v12m-5.5-5.5L12 15l5.5-5.5M4 20h16', SHARE = 'M12 15V3M7.5 7 12 2.5 16.5 7M8 10.5H5V21h14V10.5h-3', CROSS = 'm6 6 12 12M18 6 6 18';

const count = (n, one, many) => n.toLocaleString() + ' ' + (n === 1 ? one : many);
const size = n => {
  if (n < 1000) return n + ' bytes';
  let u = -1;
  do { n /= 1000; u++; } while (n >= 999.5 && u < 3);
  return (n < 10 ? n.toFixed(1) : Math.round(n)) + ' ' + ['KB', 'MB', 'GB', 'TB'][u];
};
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', bmp: 'image/bmp', svg: 'image/svg+xml',
  mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', aac: 'audio/aac',
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', html: 'text/html', json: 'application/json', zip: 'application/zip',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
const mimeOf = name => MIME[(/\.([^.]+)$/.exec(name) || [])[1]?.toLowerCase()] || 'application/octet-stream';

/* Names come from inside the archive, so keep them from pointing outside the folder they unpack to */
const cleanPath = raw => raw.replace(/\\/g, '/').split('/')
  .map(p => p.replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '_').trim())
  .filter(p => p && p !== '.' && p !== '..');

/* ---- The squeezed letters ---- */
const letters = { now: 62, want: 62, running: false };
const still = matchMedia('(prefers-reduced-motion: reduce)');
function stretch(portion) {
  letters.want = 62 + 63 * Math.max(0, Math.min(1, portion));
  if (still.matches || document.hidden) { letters.now = letters.want; document.documentElement.style.setProperty('--w', letters.now); return; }
  if (letters.running) return;
  letters.running = true;
  requestAnimationFrame(function step() {
    const gap = letters.want - letters.now;
    letters.now = Math.abs(gap) < .3 ? letters.want : letters.now + gap * .16;
    document.documentElement.style.setProperty('--w', letters.now.toFixed(2));
    if (letters.now === letters.want) letters.running = false; else requestAnimationFrame(step);
  });
}

/* ---- Disk space the browser lends us. Each open page has its own folder, held by a lock, so leftovers
        from closed pages can be cleared without touching another open tab. ---- */
const SESSION = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const ROOM = 'rar-unpack';
if (navigator.locks) navigator.locks.request(ROOM + '/' + SESSION, () => new Promise(() => {}));
(async () => {
  try {
    const held = new Set((await navigator.locks.query()).held.map(l => l.name));
    const room = await (await navigator.storage.getDirectory()).getDirectoryHandle(ROOM);
    for await (const name of room.keys()) if (name !== SESSION && !held.has(ROOM + '/' + name)) await room.removeEntry(name, { recursive: true });
  } catch (e) { /* nothing stored, or no disk space API */ }
})();
async function clearDisk(folder) {
  try {
    let dir = await navigator.storage.getDirectory();
    for (const n of folder.slice(0, -1)) dir = await dir.getDirectoryHandle(n);
    await dir.removeEntry(folder[folder.length - 1], { recursive: true });
  } catch (e) { /* never used the disk */ }
}

/* ---- Saving ---- */
function download(blob, name, keep) {
  const url = keep.url || (keep.url = URL.createObjectURL(blob));
  const a = el('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
}
const touch = matchMedia('(pointer: coarse)').matches;
const canShare = (name, type) => {
  try { return touch && !!navigator.canShare && navigator.canShare({ files: [new File(['x'], name, { type })] }); } catch (e) { return false; }
};

/* A ZIP that stores files as they are. The Blob only points at the unpacked files, so building it copies nothing. */
function makeZip(files) {
  const enc = new TextEncoder(), out = [], central = [], used = new Set();
  let at = 0, listSize = 0;
  const big = 0xFFFFFFFF;
  const put = b => { out.push(b); at += b.size ?? b.length; };
  for (const f of files) {
    let path = f.path.join('/') || 'file', n = 1;
    if (f.dir) { path += '/'; if (used.has(path.toLowerCase())) continue; }
    const m = /^(.*?)(\.[^./]*)?$/s.exec(path);
    while (used.has(path.toLowerCase())) path = `${m[1]} (${++n})${m[2] || ''}`;
    used.add(path.toLowerCase());
    const name = enc.encode(path), len = f.dir ? 0 : f.blob.size, wide = len >= big, far = at >= big, start = at;
    const head = new DataView(new ArrayBuffer(30 + (wide ? 20 : 0)));
    const common = (v, o) => {
      v.setUint16(o, wide || far ? 45 : 20, true); v.setUint16(o + 2, 0x0800, true); v.setUint16(o + 4, 0, true);
      v.setUint32(o + 6, f.dos || 0x00210000, true); v.setUint32(o + 10, f.crc || 0, true);
      v.setUint32(o + 14, wide ? big : len, true); v.setUint32(o + 18, wide ? big : len, true);
      v.setUint16(o + 22, name.length, true);
    };
    head.setUint32(0, 0x04034b50, true); common(head, 4);
    if (wide) { head.setUint16(28, 20, true); head.setUint16(30, 1, true); head.setUint16(32, 16, true); head.setBigUint64(34, BigInt(len), true); head.setBigUint64(42, BigInt(len), true); }
    put(new Uint8Array(head.buffer, 0, 30)); put(name); if (wide) put(new Uint8Array(head.buffer, 30));
    if (len) put(f.blob);
    const extra = (wide ? 16 : 0) + (far ? 8 : 0), c = new DataView(new ArrayBuffer(46 + (extra ? extra + 4 : 0)));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 45, true); common(c, 6);
    c.setUint16(30, extra ? extra + 4 : 0, true); c.setUint32(38, f.dir ? 16 : 0, true); c.setUint32(42, far ? big : start, true);
    if (extra) {
      let o = 50; c.setUint16(46, 1, true); c.setUint16(48, extra, true);
      if (wide) { c.setBigUint64(o, BigInt(len), true); c.setBigUint64(o + 8, BigInt(len), true); o += 16; }
      if (far) c.setBigUint64(o, BigInt(start), true);
    }
    central.push(new Uint8Array(c.buffer, 0, 46), name, new Uint8Array(c.buffer, 46));
    listSize += c.byteLength + name.length;
  }
  const total = central.length / 3, listAt = at;
  out.push(...central);
  if (total > 0xFFFE || listAt >= big || listSize >= big) {
    const z = new DataView(new ArrayBuffer(76));
    z.setUint32(0, 0x06064b50, true); z.setBigUint64(4, 44n, true); z.setUint16(12, 45, true); z.setUint16(14, 45, true);
    z.setBigUint64(24, BigInt(total), true); z.setBigUint64(32, BigInt(total), true); z.setBigUint64(40, BigInt(listSize), true); z.setBigUint64(48, BigInt(listAt), true);
    z.setUint32(56, 0x07064b50, true); z.setBigUint64(64, BigInt(listAt + listSize), true); z.setUint32(72, 1, true);
    out.push(z);
  }
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, Math.min(total, 0xFFFF), true); e.setUint16(10, Math.min(total, 0xFFFF), true);
  e.setUint32(12, Math.min(listSize, big), true); e.setUint32(16, Math.min(listAt, big), true);
  out.push(e);
  return new Blob(out, { type: 'application/zip' });
}

/* ---- One archive on the page ---- */
const archives = [];
let nextId = 1, active = null, wake = null;
const collate = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const FIRST_ROWS = 300;

class Archive {
  constructor(vol, file) {
    Object.assign(this, { id: nextId++, kind: vol.kind, base: vol.base, digits: vol.digits, parts: new Map([[vol.idx, file]]), state: 'queued', tries: 0, zip: {} });
    this.title = el('h2'); this.status = el('p', { className: 'status' }); this.more = el('div'); this.files = el('div', { className: 'files' });
    this.close = el('button', { className: 'close', type: 'button', onclick: () => this.remove() }, icon(CROSS));
    this.node = el('section', { className: 'archive' }, el('div', { className: 'top' }, this.title, this.close), this.status, this.more, this.files);
    this.reset();
    this.setTitle(file.name);
    $('archives').append(this.node);
    archives.push(this);
  }
  setTitle(first) {
    this.title.textContent = this.parts.size > 1 ? this.base : first;
    this.close.setAttribute('aria-label', 'Remove ' + this.title.textContent);
  }
  reset() {
    for (const f of this.entries || []) if (f.url) URL.revokeObjectURL(f.url);
    if (this.zip.url) URL.revokeObjectURL(this.zip.url);
    this.zip = {}; this.entries = []; this.total = 0; this.done = 0; this.showAll = false;
    this.files.textContent = ''; this.more.textContent = '';
  }
  say(text, bad) { this.status.textContent = text; this.status.classList.toggle('bad', !!bad); }
  announce(text, bad) { this.say(text, bad); $('live').textContent = this.title.textContent + ': ' + text; }
  owns(vol) {
    if (vol.base.toLowerCase() !== this.base.toLowerCase()) return false;
    return vol.kind === 'part' ? this.kind === 'part' || (this.kind === 'plain' && this.state === 'part') : vol.kind === 'old' ? this.kind !== 'part' : this.kind === 'old' && !this.parts.has(1);
  }
  add(vol, file) {
    if (vol.kind !== 'plain') this.kind = vol.kind;
    this.parts.set(vol.idx, file);
    this.digits = Math.max(this.digits, vol.digits);
    this.setTitle(file.name);
  }

  async start() {
    this.state = 'running'; active = this;
    this.stop(); this.reset(); stretch(0);
    this.say('Reading…');
    const token = this.token = {};
    const first = this.parts.get(1);
    if (first) {
      const wrong = await sniff(first);
      if (token !== this.token) return;
      if (wrong) return this.fail(wrong);
    }
    this.folder = [ROOM, SESSION, this.id + '-' + ++this.tries];
    const w = this.worker = new Worker('worker.js' + VERSION);
    w.onmessage = ({ data }) => { if (this.worker === w) this['on_' + data.type](data); };
    w.onerror = e => { if (this.worker === w) { e.preventDefault(); this.on_fail({ reason: 'crash', detail: e.message }); } };
    w.postMessage({ parts: [...this.parts].map(([idx, file]) => ({ idx, file })), password: this.password || '', folder: this.folder, noDisk: this.noDisk });
  }
  stop() {
    if (this.worker) { this.worker.terminate(); this.worker = null; }
    if (this.folder) { clearDisk(this.folder); this.folder = null; }
    this.token = null;
  }
  /* The job is over but its files stay available */
  finish(state) {
    if (this.worker) { this.worker.terminate(); this.worker = null; }
    this.state = state;
    if (active === this) { active = null; next(); }
  }
  remove() {
    this.stop(); this.reset(); this.node.remove();
    archives.splice(archives.indexOf(this), 1);
    if (active === this) { active = null; next(); }
    if (!archives.length) { document.body.classList.remove('busy'); $('help').hidden = false; $('choose').textContent = 'Choose RAR file'; stretch(0); $('choose').focus({ preventScroll: true }); }
  }

  on_list({ entries, total }) {
    this.total = total;
    this.entries = entries.map(e => ({ ...e, path: cleanPath(e.name), ready: false }));
    this.real = this.entries.filter(e => !e.dir);
    this.draw();
    this.tick();
  }
  on_progress({ done }) { this.done = done; this.tick(); }
  tick() {
    const p = this.total ? this.done / this.total : 0;
    this.say(this.total ? `Unpacking, ${Math.floor(p * 100)}% of ${size(this.total)}` : 'Unpacking…');
    stretch(p);
  }
  on_files({ blob, items }) {
    for (const it of items) {
      const f = this.entries[it.i];
      Object.assign(f, { ready: !it.link, link: it.link, bad: it.bad, crc: it.crc });
      if (!it.link) f.blob = blob.slice(it.from, it.from + it.size, mimeOf(f.path[f.path.length - 1] || ''));
      if (f.row) { const row = this.row(f); f.row.replaceWith(row); f.row = row; }
    }
  }
  on_done({ bad, cut }) {
    const got = this.real.filter(f => f.ready);
    const bytes = got.reduce((n, f) => n + f.blob.size, 0);
    stretch(1);
    if (!got.length) this.announce('This archive has no files in it.');
    else if (bad) this.announce(`Unpacked ${count(got.length, 'file', 'files')}, ${size(bytes)}. ${count(bad, 'file is', 'files are')} damaged and may not open. Downloading the RAR again could fix it.`, true);
    else if (cut) this.announce(`Unpacked ${count(got.length, 'file', 'files')}, ${size(bytes)}. The end of this archive is damaged, so some files could be missing.`, true);
    else this.announce(`Unpacked ${count(got.length, 'file', 'files')}, ${size(bytes)}`);
    if (got.length === 1) {
      const f = got[0];
      this.more.append(el('button', { className: 'btn all', type: 'button', onclick: () => this.save(f) }, 'Download file'));
    } else if (got.length) {
      this.more.append(el('button', { className: 'btn all', type: 'button', onclick: () => {
        if (!this.zip.blob) this.zip.blob = makeZip(this.entries.filter(f => f.dir || f.ready));
        download(this.zip.blob, fileName(this.base) + '.zip', this.zip);
      } }, 'Download all as ZIP'));
    }
    this.finish('done');
  }
  on_password({ wrong, unsure }) {
    this.stop(); stretch(0);
    for (const f of this.entries) f.ready = f.link = f.bad = false;
    if (this.entries.length) this.draw();
    this.more.textContent = '';
    this.announce(!wrong ? 'This archive is locked.' : unsure ? 'That password didn’t work, or the file is damaged.' : 'That password didn’t work.', wrong);
    const id = 'pw' + this.id;
    const input = el('input', { id, type: 'password', autocomplete: 'off', required: true });
    input.setAttribute('autocapitalize', 'off'); input.setAttribute('autocorrect', 'off'); input.spellcheck = false;
    const show = el('button', { type: 'button', className: 'btn', onclick: () => { const hide = input.type === 'text'; input.type = hide ? 'password' : 'text'; show.textContent = hide ? 'Show' : 'Hide'; } }, 'Show');
    const form = el('form', { className: 'ask-more', onsubmit: e => { e.preventDefault(); this.password = input.value; this.queue(); } },
      el('label', { htmlFor: id }, 'Password'), input, show, el('button', { className: 'btn full', type: 'submit' }, 'Unpack'));
    this.more.append(form);
    input.focus({ preventScroll: true });
    this.finish('password');
  }
  on_part({ idx }) {
    this.stop(); stretch(0);
    this.missing = idx;
    const name = this.kind === 'plain' ? 'part ' + idx : volumeName(this.kind, this.base, idx, this.digits);
    this.more.textContent = '';
    this.announce(`This archive is split into parts and ${name} is missing.`, true);
    this.more.append(el('div', { className: 'ask-more' }, el('button', { className: 'btn full', type: 'button', onclick: () => pick(this) }, 'Add missing parts')));
    this.finish('part');
  }
  on_fail(r) {
    this.stop(); stretch(0);
    if (r.detail) console.error('RAR unpacker:', r.reason, r.detail);
    if (r.reason === 'disk' && !this.noDisk) { this.noDisk = true; return this.start(); }   // try again in memory
    this.fail({
      space: `Not enough free space. This archive unpacks to ${size(this.total)}. Clear some storage and try again.`,
      memory: 'This archive needs more memory than the browser allows. Try it on a computer.',
      notrar: 'This isn’t a RAR file, or it’s too damaged to read.',
      damaged: 'This RAR file is damaged. Download it again and retry.',
      read: 'The file couldn’t be read. If it’s in iCloud, open it in Files first so it downloads to your device.',
      offline: 'The unpacker didn’t load. Check your connection and try again.',
      crash: 'Something went wrong while unpacking. Reload the page and try again.',
    }[r.reason]);
  }
  fail(text) { this.files.textContent = ''; this.announce(text, true); this.finish('failed'); }
  queue() { this.state = 'queued'; this.more.textContent = ''; this.say('Waiting…'); next(); }

  /* File list, grouped by folder */
  draw() {
    this.files.textContent = '';
    const groups = new Map();
    for (const f of this.real) {
      const dir = f.path.slice(0, -1).join('/');
      if (!groups.has(dir)) groups.set(dir, []);
      groups.get(dir).push(f);
    }
    let left = this.showAll ? Infinity : FIRST_ROWS;
    for (const dir of [...groups.keys()].sort(collate.compare)) {
      if (left <= 0) break;
      const list = groups.get(dir).sort((a, b) => collate.compare(a.name, b.name)).slice(0, left);
      left -= list.length;
      if (dir) this.files.append(el('h3', {}, dir));
      this.files.append(el('ul', {}, ...list.map(f => f.row = this.row(f))));
    }
    if (!this.showAll && this.real.length > FIRST_ROWS) this.files.append(el('button', { className: 'more', type: 'button', onclick: () => { this.showAll = true; this.draw(); } }, `Show all ${count(this.real.length, 'file', 'files')}`));
  }
  row(f) {
    const name = f.path[f.path.length - 1] || 'file';
    const info = el('span', { className: 'size' }, f.link ? 'A link to another file, nothing to download' : size(f.ready ? f.blob.size : f.size));
    if (f.bad && !f.link) info.append(' ', el('b', {}, 'Damaged'));
    const li = el('li', { className: 'row' + (f.ready || f.link ? '' : ' wait') }, el('span', { className: 'what' }, el('span', { className: 'name', dir: 'auto' }, name), info));
    if (f.link) return li;
    if (f.ready && canShare(name, f.blob.type)) {
      const s = el('button', { className: 'icon', type: 'button', onclick: () => this.share(f) }, icon(SHARE));
      s.setAttribute('aria-label', 'Share ' + name); li.append(s);
    }
    const b = el('button', { className: 'icon get', type: 'button', disabled: !f.ready, onclick: () => this.save(f) }, icon(DOWN));
    b.setAttribute('aria-label', 'Download ' + name); li.append(b);
    return li;
  }
  save(f) { download(f.blob, fileName(f.path[f.path.length - 1]), f); }
  async share(f) {
    const name = fileName(f.path[f.path.length - 1]);
    try { await navigator.share({ files: [new File([f.blob], name, { type: f.blob.type })] }); }
    catch (e) { if (e.name !== 'AbortError') this.save(f); }
  }
}
const fileName = n => cleanPath(n || '').pop() || 'file';

/* People often end up with something that only looks like a RAR */
async function sniff(file) {
  let b;
  try { b = new Uint8Array(await file.slice(0, 16).arrayBuffer()); }
  catch (e) { return 'The file couldn’t be read. If it’s in iCloud, open it in Files first so it downloads to your device.'; }
  if (!b.length) return 'This file is empty. Download it again and retry.';
  const s = String.fromCharCode(...b);
  if (s.startsWith('PK\x03\x04')) return 'This is a ZIP file, not a RAR. Your device can already open it: tap or double-click it in Files.';
  if (s.startsWith('7z\xBC\xAF')) return 'This is a 7z file. This page only opens RAR files.';
  if (/^\s*<(!doctype|html|\?xml)/i.test(s)) return 'This is a web page saved with a RAR name, so the download didn’t work. Download the file again.';
  return null;
}

/* ---- Running archives one at a time ---- */
async function next() {
  if (!active) { const a = archives.find(a => a.state === 'queued'); if (a) a.start(); }
  // Unpacking stops if the phone locks, so keep the screen on while there is work
  try {
    if (active && !wake) { wake = 'asking'; wake = await navigator.wakeLock.request('screen'); wake.onrelease = () => { wake = null; }; }
    if (!active && wake && wake.release) wake.release();
  } catch (e) { wake = null; }
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) next(); });

/* ---- Choosing files ---- */
let target = null;
function pick(forArchive) { target = forArchive || null; $('picker').value = ''; $('picker').click(); }

function take(list, into) {
  const files = [...list];
  if (!files.length) return;
  const picked = files.map(file => ({ file, vol: parseVolume(file.name) })).sort((a, b) => a.vol.idx - b.vol.idx);
  // "film.rar" is part 1 when "film.r00" came along with it
  for (const p of picked) if (p.vol.kind === 'plain' && /\.rar$/i.test(p.file.name) && picked.some(q => q.vol.kind === 'old' && q.vol.base.toLowerCase() === p.vol.base.toLowerCase())) p.vol.kind = 'old';
  const touched = new Set(), fresh = new Set();
  for (const { file, vol } of picked) {
    let a = archives.find(a => (a.state === 'part' || fresh.has(a)) && a.owns(vol) && !(fresh.has(a) && a.parts.has(vol.idx)));
    if (!a && into && files.length === 1) { a = into; vol.idx = into.missing; vol.kind = into.kind; }   // renamed part: trust the person
    if (a) a.add(vol, file); else { a = new Archive(vol, file); fresh.add(a); }
    touched.add(a);
  }
  document.body.classList.add('busy');
  $('help').hidden = true;
  $('choose').textContent = 'Open another';
  for (const a of touched) a.queue();
  const newest = [...fresh].pop();
  if (newest && archives.length > 1) newest.node.scrollIntoView({ behavior: still.matches ? 'auto' : 'smooth', block: 'start' });
}

$('choose').onclick = () => pick();
$('picker').onchange = e => { take(e.target.files, target); target = null; };

let depth = 0;
const dragging = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
addEventListener('dragenter', e => { if (dragging(e)) { e.preventDefault(); depth++; document.body.classList.add('drop'); if (!active) stretch(1); } });
addEventListener('dragover', e => { if (dragging(e)) e.preventDefault(); });
addEventListener('dragleave', e => { if (dragging(e) && --depth <= 0) { depth = 0; document.body.classList.remove('drop'); if (!archives.length) stretch(0); } });
addEventListener('drop', e => { if (!dragging(e)) return; e.preventDefault(); depth = 0; document.body.classList.remove('drop'); take(e.dataTransfer.files); });
