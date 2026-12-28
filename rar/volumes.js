/* Works out which archive a file belongs to, and which part of it.
   Shared by the page and the worker. Part numbers start at 1.
     film.part03.rar -> part 3 of "film"      film.rar, film.r00, film.r01 -> parts 1, 2, 3 of "film" */
function parseVolume(name) {
  // Browsers rename repeat downloads: "film.part1 (1).rar", "film.part1 2.rar"
  let m = /^(.*)\.part(\d+)(?:\s*\(\d+\)|[ -]\d{1,2})?\.rar$/i.exec(name);
  if (m) return { kind: 'part', base: m[1], idx: +m[2], digits: m[2].length };
  m = /^(.*)\.([r-z])(\d\d)$/i.exec(name);
  if (m) return { kind: 'old', base: m[1], idx: (m[2].toLowerCase().charCodeAt(0) - 114) * 100 + +m[3] + 2, digits: 0 };
  return { kind: 'plain', base: name.replace(/\.[^.\/]{1,4}$/, ''), idx: 1, digits: 0 };
}

function volumeName(kind, base, idx, digits) {
  if (kind === 'part') return base + '.part' + String(idx).padStart(digits, '0') + '.rar';
  if (idx === 1) return base + '.rar';
  const n = idx - 2;
  return base + '.' + String.fromCharCode(114 + Math.floor(n / 100)) + String(n % 100).padStart(2, '0');
}
