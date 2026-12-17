// Shared deterministic domain logic. No Firebase dependency.
export const POINTS = Object.freeze([0, 1, 2, 4, 6, 8, 10, 12, 15, 18, 25]);
export class DomainError extends Error {
    constructor(code, message, details) { super(message); this.code = code; this.details = details; }
}
export function requireThat(ok, msg, code = 'invalid-argument') { if (!ok)
    throw new DomainError(code, msg); }
export function cleanName(value, max = 80) { requireThat(typeof value === 'string', 'Name fehlt.'); const n = value.normalize('NFKC').trim().replace(/\s+/gu, ' '); requireThat(n.length > 0 && n.length <= max && !/[\p{Cc}\p{Cf}]/u.test(n), 'Ungültiger oder zu langer Name.'); return n; }
export const normalName = n => n.normalize('NFKC').toLocaleLowerCase('de-DE');
export const teamKey = t => JSON.stringify([...t].sort());
export const rivalryKey = (a, b) => JSON.stringify([teamKey(a), teamKey(b)].sort());
export function score(input, players) {
    const { cups, a, b, ra, rb } = input;
    requireThat(cups === 6 || cups === 10, 'Bitte 6 oder 10 Becher wählen.');
    requireThat([a, b].every(t => Array.isArray(t) && t.length >= 1 && t.length <= 2), 'Jedes Team benötigt ein bis zwei Spieler.');
    const ids = [...a, ...b];
    requireThat(ids.every(x => typeof x === 'string' && players.has(x)) && new Set(ids).size === ids.length, 'Spieler fehlen, sind doppelt oder gehören nicht zum Turnier.');
    requireThat([ra, rb].every(x => Number.isInteger(x) && x >= 0 && x <= cups) && ((ra === 0) !== (rb === 0)), 'Genau ein Team muss 0 Becher übrig haben.');
    return { cups, a: [...a], b: [...b], ra, rb, hitA: cups - rb, hitB: cups - ra, takenA: cups - ra, takenB: cups - rb, pointsA: POINTS[cups - rb], pointsB: POINTS[cups - ra], winner: rb === 0 ? 'a' : 'b', rivalryId: rivalryKey(a, b), teamA: teamKey(a), teamB: teamKey(b) };
}
export function matchSignature(m) { const sides = [[teamKey(m.a), m.ra], [teamKey(m.b), m.rb]].sort((a, b) => a[0] < b[0] ? -1 : 1); return JSON.stringify([m.cups, sides]); }
export function comparePlayers(a, b) { return b.points - a.points || a.games - b.games || b.wins - a.wins || b.hits - a.hits || a.taken - b.taken; }
export function standings(players, matches) {
    const map = new Map(players.map(p => [p.id, { id: p.id, name: p.name, games: 0, wins: 0, losses: 0, points: 0, hits: 0, taken: 0 }]));
    const rivals = new Map();
    for (const m of [...matches].sort((a, b) => a.number - b.number)) {
        if (m.isDeleted)
            continue;
        const s = score(m, map);
        for (const side of ['a', 'b']) {
            const cap = side.toUpperCase();
            for (const id of s[side]) {
                const p = map.get(id);
                p.games++;
                p.wins += Number(s.winner === side);
                p.losses += Number(s.winner !== side);
                p.points += s['points' + cap];
                p.hits += s['hit' + cap];
                p.taken += s['taken' + cap];
            }
        }
        const ka = s.teamA, kb = s.teamB, win = s.winner === 'a' ? ka : kb;
        let r = rivals.get(s.rivalryId);
        if (!r) {
            r = { id: s.rivalryId, teams: { [ka]: { ids: [...s.a].sort(), wins: 0, points: 0 }, [kb]: { ids: [...s.b].sort(), wins: 0, points: 0 } }, games: 0, last: 0, leader: null };
            rivals.set(r.id, r);
        }
        r.games++;
        r.last = m.number;
        r.teams[win].wins++;
        r.teams[ka].points += s.pointsA;
        r.teams[kb].points += s.pointsB;
        if (r.games === 2)
            r.leader = win;
        if (r.games >= 2 && r.teams[ka].wins !== r.teams[kb].wins)
            r.leader = r.teams[ka].wins > r.teams[kb].wins ? ka : kb;
    }
    const ranked = [...map.values()].sort((a, b) => comparePlayers(a, b) || a.name.localeCompare(b.name, 'de') || a.id.localeCompare(b.id));
    ranked.forEach((p, i) => p.rank = i && comparePlayers(p, ranked[i - 1]) === 0 ? ranked[i - 1].rank : i + 1);
    const rivalry = [...rivals.values()].filter(r => r.games >= 2).map(r => { const bee = r.teams[r.leader], gate = r.teams[Object.keys(r.teams).find(k => k !== r.leader)]; return { id: r.id, leader: r.leader, bee, gate, games: r.games, last: r.last, difference: bee.wins - gate.wins }; }).sort((a, b) => a.difference - b.difference || b.games - a.games || b.last - a.last || a.id.localeCompare(b.id));
    return { players: ranked, rivalries: rivalry };
}
export function rivalryChanges(before, after, kind, operationId, at) { const old = new Map(before.map(r => [r.id, r])), next = new Map(after.map(r => [r.id, r])); const result = []; for (const id of new Set([...old.keys(), ...next.keys()])) {
    const prev = old.get(id), curr = next.get(id);
    if (JSON.stringify(prev) === JSON.stringify(curr))
        continue;
    const type = !prev ? 'new' : !curr ? 'removed' : prev.leader !== curr.leader ? 'switch' : 'update';
    result.push({ id: `${operationId}-${result.length}`, kind, type, at, before: prev || null, after: curr || null });
} return result; }
export function findDuplicate(matches, input, now) { const signature = matchSignature(input); return matches.find(m => !m.isDeleted && now - m.createdAt >= 0 && now - m.createdAt <= 300000 && matchSignature(m) === signature) || null; }
