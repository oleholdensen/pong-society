import { standings } from './domain.js';
const encoder = new TextEncoder();
const crcTable = Array.from({ length: 256 }, (_, i) => { let c = i; for (let j = 0; j < 8; j++)
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(bytes) { let crc = 0xffffffff; for (const b of bytes)
    crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8); return (crc ^ 0xffffffff) >>> 0; }
// ZIP STORE, no compression or external library. UTF-8 filenames and CRC32.
export function zipFiles(files) { let offset = 0, central = [], local = []; for (const [name, value] of Object.entries(files)) {
    const n = encoder.encode(name), data = encoder.encode(value), crc = crc32(data);
    const h = new Uint8Array(30 + n.length), v = new DataView(h.buffer);
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(4, 20, true);
    v.setUint16(6, 0x800, true);
    v.setUint16(12, 0x21, true);
    v.setUint32(14, crc, true);
    v.setUint32(18, data.length, true);
    v.setUint32(22, data.length, true);
    v.setUint16(26, n.length, true);
    h.set(n, 30);
    local.push(h, data);
    const ch = new Uint8Array(46 + n.length), cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x800, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, n.length, true);
    cv.setUint32(42, offset, true);
    ch.set(n, 46);
    central.push(ch);
    offset += h.length + data.length;
} const end = new Uint8Array(22), ev = new DataView(end.buffer); ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, central.length, true); ev.setUint16(10, central.length, true); ev.setUint32(12, central.reduce((a, b) => a + b.length, 0), true); ev.setUint32(16, offset, true); return new Blob([...local, ...central, end], { type: 'application/zip' }); }
export const csvCell = v => { let s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); if (typeof v !== 'number' && /^[\s\uFEFF]*[=+\-@\t\r\n]/u.test(s))
    s = "'" + s; return '"' + s.replaceAll('"', '""') + '"'; };
export const csv = (headers, rows) => '\uFEFF' + [headers, ...rows].map(r => r.map(csvCell).join(';')).join('\r\n');
const iso = v => typeof v === 'number' ? new Date(v).toISOString() : '';
export function exportFiles(tournaments) { const ts = [], ps = [], ms = [], as = [], ls = [], rs = []; for (const t of tournaments) {
    const tid = t.meta.id, name = t.meta.name, pmap = new Map(t.players.map(p => [p.id, p.name])), names = ids => ids.map(id => pmap.get(id) || id).join(' & ');
    const st = standings(t.players, t.matches);
    ts.push([tid, name, iso(t.meta.startedAt), t.meta.status, iso(t.meta.endedAt), t.meta.playerCount, t.meta.matchCount]);
    for (const p of t.players)
        ps.push([tid, p.id, p.name, iso(p.createdAt)]);
    for (const m of t.matches)
        ms.push([tid, m.number, m.id, iso(m.createdAt), names(m.a), names(m.b), m.cups, m.ra, m.rb, m.pointsA, m.pointsB, m.winner, m.isDeleted ? 'Ja' : 'Nein', m.everCorrected ? 'Ja' : 'Nein', m.original]);
    for (const h of [...t.matchHistory, ...t.tournamentHistory])
        as.push([tid, h.number || '', h.kind, iso(h.at), h.actorName, h.before, h.after]);
    for (const p of st.players)
        ls.push([tid, p.rank, p.name, p.games, p.wins, p.losses, p.points, p.hits, p.taken]);
    for (const r of st.rivalries)
        rs.push([tid, names(r.bee.ids), names(r.gate.ids), r.bee.wins, r.gate.wins, r.bee.points, r.gate.points]);
} return { 'Turniere.csv': csv(['Turnier-ID', 'Name', 'Start', 'Status', 'Letztes Ende', 'Spieler', 'Spiele'], ts), 'Spieler.csv': csv(['Turnier-ID', 'Spieler-ID', 'Name', 'Erstellt'], ps), 'Spiele.csv': csv(['Turnier-ID', 'Nr.', 'Spiel-ID', 'Zeit', 'Team A', 'Team B', 'Becher', 'Rest A', 'Rest B', 'Punkte A', 'Punkte B', 'Sieger', 'Gelöscht', 'Korrigiert', 'Original'], ms), 'Aenderungshistorie.csv': csv(['Turnier-ID', 'Spiel-Nr.', 'Aktion', 'Zeit', 'Bearbeiter', 'Vorher', 'Nachher'], as), 'Spieler-Leaderboard.csv': csv(['Turnier-ID', 'Rang', 'Name', 'Spiele', 'Siege', 'Niederlagen', 'Punkte', 'Getroffen', 'Kassiert'], ls), 'Best-of-Three.csv': csv(['Turnier-ID', 'Bienenboys', 'Scheunentor', 'Siege B', 'Siege S', 'Punkte B', 'Punkte S'], rs) }; }
export function download(blob, name) { const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000); }
