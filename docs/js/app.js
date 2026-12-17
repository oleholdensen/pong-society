import { POINTS, score, standings } from './domain.js';
import { zipFiles, exportFiles, download } from './export.js';
const root = document.querySelector('#app'), modal = document.querySelector('#modal'), body = document.querySelector('#modal-body'), authButton = document.querySelector('#auth-button');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = v => typeof v === 'number' ? new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Berlin' }).format(v) : '–';
const day = v => typeof v === 'number' ? new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeZone: 'Europe/Berlin' }).format(v) : '–';
const $ = id => document.getElementById(id);
const btn = (label, action, attrs = '', cls = '') => `<button type="button" class="${cls}" data-action="${action}" ${attrs}>${esc(label)}</button>`;
const back = (href, label = 'Zurück') => `<a class="back" href="${href}">‹ ${esc(label)}</a>`;
const empty = text => `<div class="empty">${esc(text)}</div>`;
const S = { state: null, list: null, meta: null, stats: null, matches: null, audits: {}, filters: [], authorized: false, online: false, server: {}, route: '', draft: null, create: { name: '', names: [''] }, newName: '', renames: {}, busy: false, err: '', localActor: {}, activeOff: [], globalOff: [], viewKey: '', pending: null };
let F;
let toastTimer;
function toast(msg) { $('toast').textContent = msg; $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), 5000); }
function showModal(title, html) { body.innerHTML = `<h2 id="modal-title">${esc(title)}</h2><div class="stack">${html}</div>`; if (!modal.open)
    modal.showModal(); }
function closeModal() { if (modal.open)
    modal.close(); body.replaceChildren(); }
function readLocal(k) { try {
    return localStorage.getItem(k);
}
catch {
    return null;
} }
function writeLocal(k, v) { try {
    if (v === null)
        localStorage.removeItem(k);
    else
        localStorage.setItem(k, v);
}
catch { } }
function getActor() { return S.meta ? (S.localActor[S.meta.id] ?? readLocal('pong-actor-' + S.meta.id) ?? '') : ''; }
function setActor(v) { if (S.meta) { S.localActor[S.meta.id] = v || ''; writeLocal('pong-actor-' + S.meta.id, v || null); } }
function players() { return S.stats?.players || []; }
function names(ids = []) { return ids.map(id => players().find(p => p.id === id)?.name || 'Unbekannter Spieler').join(' & '); }
const collection = (...path) => F.collection(F.db, ...path), documentRef = (...path) => F.doc(F.db, ...path);
function go(path) { location.hash = path; }
function route() { const p = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean); if (p[0] === 'new')
    return { view: 'new' }; if (p[0] === 't' && /^[A-Za-z0-9_-]+$/.test(p[1] || ''))
    return { view: p[2] || 'dashboard', id: p[1], matchId: p[3] }; return { view: 'home' }; }
function base() { return `#/t/${S.meta?.id || route().id}`; }
function canWrite() { return !!(S.online && S.authorized && S.meta?.status === 'active' && !S.busy); }
function canStart() { return !!(S.online && !S.state?.activeId && !S.busy); }
function stateBadge() { return `<div class="status ${S.online ? 'online' : 'offline'}">${S.online ? '● LIVE VERBUNDEN' : navigator.onLine ? '◌ SYNCHRONISIERUNG / LETZTER BEKANNTER STAND' : '● OFFLINE · Letzter bekannter Spielstand. Speichern momentan nicht möglich.'}</div>`; }
function matchesCoherent() { if (!S.matches || !S.meta)
    return false; const last = S.meta.matchChange; return (!last || S.matches.some(m => m.id === last.id && m.revision === last.revision)) && S.matches.every(m => (m.tournamentRevision || 0) <= S.meta.revision); }
function updateOnline() { const r = route(); S.online = navigator.onLine && S.server.state === true && S.server.list === true && (!r.id || (S.server.meta === true && S.server.dash === true && S.stats?.revision === S.meta?.revision && (!['history', 'edit'].includes(r.view) || (S.server.matches === true && matchesCoherent())))); }
function listen(ref, key, fn, offs) { const off = F.onSnapshot(ref, { includeMetadataChanges: true }, snap => { S.server[key] = !snap.metadata.fromCache; fn(snap); updateOnline(); render(); }, err => { S.server[key] = false; S.err = err.code === 'permission-denied' ? 'Datenzugriff nicht möglich. App Check und Firestore-Regeln prüfen.' : 'Daten konnten nicht geladen werden: ' + err.message; updateOnline(); render(); }); offs.push(off); }
function reconcile() { if (!S.meta || !S.rawDash)
    return; const chunks = S.rawDash.filter(d => d.revision === S.meta.revision).sort((a, b) => a.index - b.index); if (chunks.length !== S.meta.chunkCount || !chunks.every((d, i) => d.index === i))
    return; const rows = chunks.flatMap(d => d.rows); S.stats = { revision: S.meta.revision, players: rows.filter(x => x.type === 'player').map(x => x.data), rivalries: rows.filter(x => x.type === 'rivalry').map(x => x.data), notices: rows.filter(x => x.type === 'notice').map(x => x.data) }; }
function startRoute() {
    const r = route(), key = `${r.id || ''}:${['history', 'edit'].includes(r.view) ? 'matches' : 'dashboard'}`;
    if (key !== S.viewKey) {
        for (const off of S.activeOff)
            off();
        S.activeOff = [];
        S.viewKey = key;
        S.meta = null;
        S.stats = null;
        S.rawDash = null;
        S.matches = null;
        S.audits = {};
        S.filters = [];
        S.err = '';
        S.server.meta = false;
        S.server.dash = false;
        S.server.matches = false;
        if (r.id) {
            listen(documentRef('tournaments', r.id), 'meta', snap => { S.meta = snap.exists() ? { ...snap.data(), id: snap.id } : null; if (!snap.exists() && !snap.metadata.fromCache)
                S.err = 'Turnier nicht gefunden.'; reconcile(); }, S.activeOff);
            listen(collection('tournaments', r.id, 'dashboard'), 'dash', snap => { S.rawDash = snap.docs.map(d => d.data()); reconcile(); }, S.activeOff);
            if (['history', 'edit'].includes(r.view))
                listen(collection('tournaments', r.id, 'matches'), 'matches', snap => { const next = snap.docs.map(d => ({ ...d.data(), id: d.id })).sort((a, b) => b.number - a.number); for (const m of next) {
                    if (S.matches?.find(x => x.id === m.id)?.revision !== m.revision)
                        delete S.audits[m.id];
                } S.matches = next; }, S.activeOff);
        }
    }
    const routeKey = location.hash;
    if (S.route !== routeKey) {
        S.route = routeKey;
        S.draft = null;
        S.conflictDraft = null;
        S.newName = '';
        S.renames = {};
        S.renameBase = {};
        S.pending = null;
        if (r.view === 'new')
            S.create = { name: '', names: [''] };
    }
    updateOnline();
    render();
}
function home() { if (!S.list || !S.state)
    return `<div class="panel">Turniere werden geladen …</div>`; const active = S.list.find(t => t.id === S.state.activeId); return `${stateBadge()}<section class="hero panel"><div class="eyebrow">THE GAME IS NEVER OVER.</div><h1>Ready to<br>play<span class="red">?</span></h1><p class="muted">Dein Abend. Deine Matches. Dein Leaderboard.</p></section><h2>Laufendes Turnier</h2>${active ? `<section class="panel stack"><div class="eyebrow green">● TURNIER LÄUFT</div><h3>${esc(active.name)}</h3><div class="muted">${day(active.startedAt)} · ${active.playerCount} Spieler · ${active.matchCount} Spiele</div><a class="cardlink" href="#/t/${esc(active.id)}">Zum laufenden Turnier →</a></section>` : empty('Aktuell läuft kein Turnier.')}${S.state.activeId && !active ? '<p class="muted">Aktives Turnier wird geladen.</p>' : ''}<div class="actions">${btn('+ Neues Turnier erstellen', 'openNew', !canStart() ? 'disabled' : '', 'full')}</div><h2>Vergangene Turniere</h2><div class="stack home-list">${S.list.filter(t => t.status === 'ended').sort((a, b) => b.startedAt - a.startedAt).map(t => `<a class="cardlink stack" href="#/t/${esc(t.id)}"><h3>${esc(t.name)} ›</h3><div class="muted">${day(t.startedAt)} · ${t.playerCount} Spieler · ${t.matchCount} Spiele</div>${t.winners?.length ? `<div class="gold">🏆 ${esc(t.winners.join(' & '))}</div>` : '<small>Kein sportlicher Gewinner</small>'}</a>`).join('') || empty('Noch keine vergangenen Turniere.')}</div>`; }
function createPage() { return `${back('#/')}<h1>Neues Turnier</h1><p class="muted">Spieler können auch später hinzugefügt werden.</p><div class="panel stack" style="margin-top:16px"><label>Turniername<input id="tname" maxlength="120" value="${esc(S.create.name)}" placeholder="Saturday Night Cup"></label><h3>Teilnehmer</h3>${S.create.names.map((n, i) => `<div class="fieldrow"><input aria-label="Spieler ${i + 1}" data-field="createName" data-index="${i}" maxlength="80" value="${esc(n)}" placeholder="Spieler ${i + 1}">${btn('−', 'removeCreate', `data-index="${i}"`, 'secondary')}</div>`).join('')}${btn('+ Spielerfeld', 'addCreate', '', 'secondary')}${btn('Turnier starten', 'createTournament', !canStart() ? 'disabled' : '', 'full')}</div>`; }
// Display-only K/D; never used for ranking. Zero denominators are explicit.
const kdFormatter = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
function kd(hits, taken) { return taken > 0 ? kdFormatter.format(hits / taken) : hits > 0 ? '∞' : '–'; }
function leaderTable() { const p = players(); return `<h2>Leaderboard</h2>${p.length ? `<div class="tablewrap leaderboard-wrap"><table class="leader"><colgroup><col class="col-rank"><col class="col-name"><col class="col-wins"><col class="col-losses"><col class="col-points"><col class="col-kd"></colgroup><thead><tr>${['#', 'Name', 'S', 'N', 'PKT', 'K/D'].map(x => `<th scope="col">${x}</th>`).join('')}</tr></thead><tbody>${p.map(x => `<tr class="${x.rank === 1 ? 'first' : ''}"><td class="rank">${x.rank}</td><td class="player-name" title="${esc(x.name)}">${esc(x.name)}</td><td>${x.wins}</td><td>${x.losses}</td><td class="points">${x.points}</td><td class="kd" title="${x.hits} getroffen / ${x.taken} kassiert">${kd(x.hits, x.taken)}</td></tr>`).join('')}</tbody></table></div>` : empty('Noch keine Spieler hinzugefügt.')}<p class="leader-info-link"><a href="${base()}/leaderboard-info">ⓘ Leaderboard/Punkte Info</a></p>`; }
function leaderboardInfo() {
    return `${back(base(), 'Zum Leaderboard')}<h1>Leaderboard &amp; Punkte</h1><h2>1. Punkteverteilung</h2><section class="panel stack info-section"><p>Die Punkte richten sich nach den getroffenen gegnerischen Bechern – unabhängig davon, ob ein Team gewinnt oder verliert. Bei einem Team mit zwei Spielern erhält jeder die vollen Teampunkte.</p><div class="tablewrap"><table class="info-points"><thead><tr><th scope="col">Getroffene Becher</th><th scope="col">Punkte pro Spieler</th></tr></thead><tbody>${POINTS.map((points, hits) => `<tr><td>${hits}</td><td class="points">${points}</td></tr>`).join('')}</tbody></table></div><p class="muted">Bei 6 Bechern sind maximal ${POINTS[6]} Punkte möglich, bei 10 Bechern ${POINTS[10]}. Es gibt keinen zusätzlichen Siegbonus.</p><p><b>Beispiel:</b> Bei einem 10-Becher-Spiel mit 10:8 Treffern erhält jeder Spieler des Gewinnerteams ${POINTS[10]} Punkte und jeder Spieler des anderen Teams ${POINTS[8]} Punkte.</p></section><h2>2. Aufbau des Leaderboards</h2><section class="panel stack info-section"><dl class="info-definitions"><dt>#</dt><dd>Platzierung im Turnier</dd><dt>Name</dt><dd>Spielername</dd><dt>S</dt><dd>Siege</dd><dt>N</dt><dd>Niederlagen</dd><dt>PKT</dt><dd>Gesammelte Punkte aus allen gültigen Spielen</dd><dt>K/D</dt><dd>Getroffene Becher geteilt durch kassierte Becher. ∞ bedeutet Treffer ohne kassierte Becher; – bedeutet weder Treffer noch kassierte Becher.</dd></dl><h3>Reihenfolge der Platzierung</h3><ol class="info-ranking"><li>Mehr Punkte</li><li>Weniger absolvierte Spiele</li><li>Mehr Siege</li><li>Mehr getroffene Becher</li><li>Weniger kassierte Becher</li></ol><p>Nur bei Gleichstand wird das jeweils nächste Kriterium angewendet. Sind alle fünf Kriterien gleich, teilen sich die Spieler den Rang (z. B. 1, 1, 3). K/D dient nur zur Anzeige und bestimmt nicht die Rangfolge.</p><p class="muted">Bei Teamspielen werden jedem Spieler die vollständigen Teamstatistiken angerechnet. Gelöschte Spiele zählen nicht.</p></section>`;
}
function rivalTable() { const r = S.stats.rivalries; return `<h2>Best of Three</h2>${r.length ? `<div class="tablewrap rivalry-tablewrap"><table class="rivalry-table"><colgroup><col><col class="rivalry-win-col"><col class="rivalry-win-col"></colgroup><thead><tr><th scope="col">Begegnung</th><th scope="col" aria-label="Bienenboys-Siege" title="Bienenboys-Siege">🐝</th><th scope="col" aria-label="Scheunentor-Siege" title="Scheunentor-Siege">🚪</th></tr></thead><tbody>${r.map(x => `<tr><td class="rivalry-teams"><span class="rivalry-bee-name gold" aria-label="Bienenboys: ${esc(names(x.bee.ids))}"><span class="rivalry-name-icon" aria-hidden="true">🐝</span><span class="rivalry-name-text">${esc(names(x.bee.ids))}</span></span><span class="rivalry-gate-name" aria-label="Scheunentor: ${esc(names(x.gate.ids))}"><span class="rivalry-name-icon" aria-hidden="true">🚪</span><span class="rivalry-name-text">${esc(names(x.gate.ids))}</span></span></td><td class="rivalry-win-cell gold">${x.bee.wins}</td><td class="rivalry-win-cell">${x.gate.wins}</td></tr>`).join('')}</tbody></table></div><p class="legend">🐝 Bienenboys · 🚪 Scheunentor · Zahlen = Siege</p>` : empty('Eine Rivalität erscheint nach zwei direkten Begegnungen.')}`; }
function notices() { return S.stats.notices.map(n => { const r = n.after, old = n.before; let title = '', text = ''; if (n.type === 'switch') {
    title = 'NEUE BIENENBOYS!';
    text = `Die neuen Bienenboys haben ${old.bee.ids.map(id => players().find(p => p.id === id)?.name || 'Unbekannt').join(' und ')} eingeölt. Neue Bienenboys: ${names(r.bee.ids)} – Neues Ergebnis ${r.bee.wins}:${r.gate.wins}`;
}
else if (n.type === 'new') {
    title = 'NEUE RIVALITÄT!';
    text = `Ein neues Best of Three wurde eröffnet! Bienenboys: ${names(r.bee.ids)} · Scheunentor: ${names(r.gate.ids)} · Neues Ergebnis ${r.bee.wins}:${r.gate.wins}`;
}
else if (n.type === 'removed') {
    title = 'RIVALITÄT ENTFERNT';
    text = `${names(old.bee.ids)} vs. ${names(old.gate.ids)} – weniger als zwei gültige Begegnungen.`;
}
else {
    title = 'RIVALITÄTS-UPDATE';
    text = `Bienenboys: ${names(r.bee.ids)} · Scheunentor: ${names(r.gate.ids)} · Neues Ergebnis ${r.bee.wins}:${r.gate.wins}`;
} const kind = { correction: 'Korrektur', delete: 'Löschung', restoreOriginal: 'Wiederherstellung des Originals', restoreDeleted: 'Wiederherstellung' }[n.kind]; return `<div class="banner"><div class="headline">${kind ? esc(kind) + ' · ' : ''}${esc(title)}</div><p>${esc(text)}</p></div>`; }).join(''); }
function exportButtons(scope) { return `<div class="two">${btn('JSON exportieren', 'export', `data-scope="${scope}" data-format="json" ${!S.online || S.busy ? 'disabled' : ''}`, 'secondary')}${btn('CSV / Excel exportieren', 'export', `data-scope="${scope}" data-format="csv" ${!S.online || S.busy ? 'disabled' : ''}`, 'secondary')}</div>`; }
function dashboard() { const t = S.meta, active = t.status === 'active'; return `${back('#/', 'Startseite')}${stateBadge()}<div class="eyebrow ${active ? 'green' : ''}">${active ? '● TURNIER LÄUFT' : 'TURNIER BEENDET · NUR LESEN'}</div><h1>${esc(t.name)}</h1><p class="muted">${day(t.startedAt)}</p><div class="dashboard-counts"><span><b>${t.playerCount}</b> Spieler</span><span class="count-separator" aria-hidden="true">·</span><span><b>${t.matchCount}</b> Spiele</span></div>${active ? `<div class="actions dashboard-actions">${btn('+ Neues Spiel', 'openMatch', !S.online || players().length < 2 || S.busy ? 'disabled' : '')}${btn('+ Spieler hinzufügen', 'openPlayers', !S.online || S.busy ? 'disabled' : '', 'secondary')}</div>${players().length < 2 ? '<p class="muted">Mindestens zwei Spieler für ein Spiel erforderlich.</p>' : ''}` : ''}<div class="stack">${notices()}</div>${leaderTable()}${rivalTable()}<div class="actions"><a class="cardlink" href="${base()}/history">Alle Spiele anzeigen →</a>${active && S.authorized ? btn('Spielernamen bearbeiten', 'openPlayers', !S.online || S.busy ? 'disabled' : '', 'secondary') : ''}</div><h2>Turniereinstellungen</h2>${S.authorized ? `<div class="panel stack"><label>Bearbeiter<select id="actor"><option value="">${players().length ? 'Eigenen Namen wählen' : 'Organisator'}</option>${players().map(p => `<option value="${esc(p.id)}" ${getActor() === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label><small>Selbst angegebener Name, keine verifizierte Identität.</small></div>` : ''}<div class="actions">${active ? btn('Turnier beenden', 'end', !S.online || S.busy ? 'disabled' : '', 'danger') : btn('Turnier fortsetzen', 'resume', !S.online || !!S.state.activeId || S.busy ? 'disabled' : '', 'secondary')}</div>${!active && S.state.activeId ? '<p class="muted">Ein anderes Turnier läuft bereits.</p>' : ''}`; }
function playerPage() { return `${back(base())}<h1>Spieler verwalten</h1><div class="panel stack" style="margin-top:16px"><label>Neuer Spieler<input id="new-player" maxlength="80" value="${esc(S.newName)}" placeholder="Name"></label>${btn('+ Spieler hinzufügen', 'addPlayer', !canWrite() ? 'disabled' : '')}</div><h2>Spielernamen ändern</h2><div class="stack">${players().map(p => `<div class="panel fieldrow"><input aria-label="Name von ${esc(p.name)}" data-field="rename" data-id="${esc(p.id)}" value="${esc(S.renames[p.id] ?? p.name)}" maxlength="80">${btn('Speichern', 'renamePlayer', `data-id="${esc(p.id)}" ${!canWrite() ? 'disabled' : ''}`, 'small secondary')}</div>`).join('') || empty('Noch keine Spieler.')}</div><p class="legend">Registrierte Spieler können nicht entfernt werden.</p>`; }
function getDraft(r) { if (S.draft)
    return S.draft; if (r.view === 'edit') {
    const m = S.matches?.find(x => x.id === r.matchId);
    if (!m)
        return null;
    S.draft = { cups: m.cups, a: [m.a[0], m.a[1] || 'solo'], b: [m.b[0], m.b[1] || 'solo'], ra: m.ra, rb: m.rb, revision: m.revision, id: m.id };
}
else
    S.draft = { cups: 0, a: ['', ''], b: ['', ''], ra: 0, rb: 0 }; return S.draft; }
function scored(d) { try {
    if (!d.a.every(Boolean) || !d.b.every(Boolean))
        return null;
    return score({ cups: d.cups, a: d.a.filter(x => x !== 'solo'), b: d.b.filter(x => x !== 'solo'), ra: d.ra, rb: d.rb }, new Set(players().map(p => p.id)));
}
catch {
    return null;
} }
function cupSvg(cups, remaining, side) { const rows = cups === 10 ? 4 : 3; let c = 0, svg = ''; for (let row = 0; row < rows; row++)
    for (let j = 0; j <= row; j++) {
        const x = 70 + (j - row / 2) * 26, y = 15 + (side === 'a' ? rows - 1 - row : row) * 26, filled = c++ < remaining;
        svg += `<circle cx="${x}" cy="${y}" r="10.8" fill="${filled ? (side === 'a' ? '#EF3E42' : '#7299ED') : 'none'}" stroke="${filled ? (side === 'a' ? '#FF8888' : '#A8C6FF') : '#777'}" stroke-width="1.7" ${filled ? '' : 'stroke-dasharray="3 3"'}/>`;
    } return `<svg viewBox="0 0 140 ${rows === 4 ? 110 : 84}" aria-hidden="true">${svg}</svg>`; }
function teamForm(d, side, s) {
    const remain = side === 'a' ? d.ra : d.rb, other = side === 'a' ? d.b : d.a, cap = side.toUpperCase();
    const selected = `<div class="team-players"><h3>TEAM ${cap}</h3><div class="team-selects">${[0, 1].map(i => `<label>Spieler ${i + 1}<select data-field="select-player" data-side="${side}" data-index="${i}"><option value="">Auswählen</option>${[...players()].sort((a, b) => a.name.localeCompare(b.name, 'de')).filter(p => p.id === d[side][i] || (!other.includes(p.id) && !d[side].includes(p.id))).map(p => `<option value="${esc(p.id)}" ${d[side][i] === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}${i === 1 ? `<option value="solo" ${d[side][i] === 'solo' ? 'selected' : ''}>Alleine spielen</option>` : ''}</select></label>`).join('')}</div></div>`;
    const counter = `<div class="team-counter"><small>Eigene Becher übrig</small><div class="counter">${btn('−', 'cup', `data-side="${side}" data-delta="-1" aria-label="Team ${cap}: einen Becher abziehen" ${!d.cups || remain === 0 ? 'disabled' : ''}`, 'secondary')}<b>${remain}</b>${btn('+', 'cup', `data-side="${side}" data-delta="1" aria-label="Team ${cap}: einen Becher hinzufügen" ${!d.cups || remain === d.cups ? 'disabled' : ''}`, 'secondary')}</div></div>`;
    const cups = `<div class="cups">${d.cups ? cupSvg(d.cups, remain, side) : '<span class="muted">Zuerst Spielformat wählen</span>'}</div>`;
    const validCups = d.cups && ((d.ra === 0) !== (d.rb === 0));
    const points = s ? s['points' + cap] : validCups ? POINTS[d.cups - (side === 'a' ? d.rb : d.ra)] : '–';
    const result = `<div class="team-points"><div class="score">${points}</div><small>Punkte pro Spieler · Team ${cap}</small></div>`;
    return `<section class="table-end ${side}">${side === 'a' ? selected + counter + cups + result : result + cups + counter + selected}</section>`;
}
function tableWinner(d, s) {
    const validCups = d.cups && ((d.ra === 0) !== (d.rb === 0));
    const winner = s ? names(s[s.winner]) : validCups ? (d.rb === 0 ? 'Team A' : 'Team B') : '';
    return `<div class="table-center"><div class="center-line" aria-hidden="true"></div><div class="table-winner ${winner ? 'has-winner' : ''}"><span class="eyebrow">${winner ? '🏆 GEWINNER' : 'MATCH RESULT'}</span><strong>${winner ? esc(winner) : '–'}</strong>${winner && !s ? '<small>Spieler noch auswählen</small>' : !winner ? '<small>Genau ein Team muss 0 Becher übrig haben.</small>' : ''}</div><div class="center-line" aria-hidden="true"></div></div>`;
}
function matchPage(r) { const d = getDraft(r); if (r.view === 'edit' && S.matches?.find(x => x.id === r.matchId)?.isDeleted)
    return back(base() + '/history') + empty('Dieses Spiel ist gelöscht. Bitte zuerst wiederherstellen.'); if (!d)
    return `<div class="panel">${S.matches ? 'Spiel nicht gefunden.' : 'Spiel wird geladen …'}</div>`; const s = scored(d), stale = r.view === 'edit' && S.matches?.find(x => x.id === d.id)?.revision !== d.revision; return `${back(r.view === 'edit' ? base() + '/history' : base())}${stateBadge()}<h1>${r.view === 'edit' ? 'Spiel korrigieren' : 'Neues Spiel'}</h1>${S.conflictDraft ? `<div class="banner">Deine vorherige Eingabe: ${esc(names(S.conflictDraft.a.filter(x => x !== 'solo')))} vs. ${esc(names(S.conflictDraft.b.filter(x => x !== 'solo')))} · ${S.conflictDraft.cups} Becher · ${S.conflictDraft.ra}:${S.conflictDraft.rb}. Bitte prüfe die aktuelle Version.</div>` : ''}${stale ? `<div class="banner">Dieses Spiel wurde inzwischen geändert. ${btn('Aktuelles Ergebnis laden', 'reloadDraft', '', 'secondary')}</div>` : ''}<h2>Spielformat</h2><div class="two format">${[6, 10].map(n => btn(n + ' Becher', 'format', `data-value="${n}" aria-pressed="${d.cups === n}"`, d.cups === n ? 'selected' : '')).join('')}</div><h2>Teams & Ergebnis</h2><div class="pong-table">${teamForm(d, 'a', s)}${tableWinner(d, s)}${teamForm(d, 'b', s)}</div><div style="margin-top:14px" class="stack match-submit">${!s ? '<p class="muted">Format, alle Spieler und ein gültiges Ergebnis auswählen.</p>' : ''}${btn('Ergebnis bestätigen', 'confirmMatch', !s || !canWrite() || stale ? 'disabled' : '', 'full')}</div>`; }
const kinds = { create: 'Erstellt', correction: 'Korrektur', restoreOriginal: 'Original wiederhergestellt', delete: 'Gelöscht', restoreDeleted: 'Wiederhergestellt', addPlayer: 'Spieler hinzugefügt', renamePlayer: 'Name geändert', endTournament: 'Turnier beendet', resumeTournament: 'Turnier fortgesetzt' };
function auditSummary(s) { if (!s)
    return '–'; if (typeof s === 'string')
    return s; return `${names(s.a)} vs. ${names(s.b)} · ${s.cups} Becher · ${s.ra}:${s.rb} · ${s.pointsA}:${s.pointsB} Pkt.${s.isDeleted ? ' · gelöscht' : ''}`; }
function historyCard(m) { const audit = S.audits[m.id]; return `<article class="panel history-card ${m.isDeleted ? 'deleted' : ''}"><div class="row between"><span class="eyebrow">SPIEL #${m.number} · ${esc(fmt(m.createdAt))}</span><small>${m.cups} Becher</small></div>${m.isDeleted ? '<div class="error">GELÖSCHT · Nicht in der Statistik</div>' : ''}<div class="two">${['a', 'b'].map(side => `<div class="result"><div class="teamname ${m.winner === side ? 'green' : ''}">${m.winner === side ? '🏆 ' : ''}${esc(names(m[side]))}</div><div class="number">${side === 'a' ? m.ra : m.rb}</div><small>Becher übrig</small><b>+${side === 'a' ? m.pointsA : m.pointsB} Pkt.</b></div>`).join('')}</div>${m.everCorrected ? `<div class="audit"><b class="gold">⚠ ERGEBNIS NACHTRÄGLICH KORRIGIERT</b><div>Original: ${esc(auditSummary(m.original))}</div><div>Aktuell: ${esc(auditSummary(m))}</div>${m.lastCorrection ? `<div>Geändert: ${esc(fmt(m.lastCorrection.at))} · ${esc(m.lastCorrection.actorName)}</div>` : ''}${!m.isDeleted && S.meta.status === 'active' ? btn('Korrektur nicht korrekt – Original wiederherstellen', 'restoreOriginal', `data-id="${esc(m.id)}" ${!S.online || S.busy ? 'disabled' : ''}`, 'secondary small') : ''}</div>` : ''}${btn(audit ? 'Änderungshistorie schließen' : 'Änderungshistorie anzeigen', 'audit', `data-id="${esc(m.id)}"`, 'secondary small')}${audit ? `<div class="audit">${audit.map(h => `<div class="audit-entry"><b>${esc(kinds[h.kind] || h.kind)}</b><div>${esc(fmt(h.at))} · ${esc(h.actorName)}</div><div>Vorher: ${esc(auditSummary(h.before))}</div><div>Nachher: ${esc(auditSummary(h.after))}</div></div>`).join('') || 'Keine Einträge'}</div>` : ''}${S.meta.status === 'active' ? `<div class="two">${m.isDeleted ? btn('Wiederherstellen', 'restoreDeleted', `data-id="${esc(m.id)}" ${!S.online || S.busy ? 'disabled' : ''}`, 'secondary small') : btn('Bearbeiten', 'openEdit', `data-id="${esc(m.id)}" ${!S.online || S.busy ? 'disabled' : ''}`, 'secondary small')}${!m.isDeleted ? btn('Löschen', 'deleteMatch', `data-id="${esc(m.id)}" ${!S.online || S.busy ? 'disabled' : ''}`, 'danger small') : ''}</div>` : ''}</article>`; }
function history() { return `${back(base())}<h1>Alle Spiele</h1><div class="muted">${esc(S.meta.name)} · ${S.meta.matchCount} gültige Spiele</div><details class="export-details"><summary>Datenauswertung & Export</summary><div class="stack export-content"><h3>Dieses Turnier</h3>${exportButtons('single')}<h3>Alle Turniere</h3>${exportButtons('all')}</div></details><h2>Nach Spielern filtern</h2><div class="filters">${btn('Alle', 'clearFilters', '', 'chip ' + (!S.filters.length ? 'selected' : ''))}${[...players()].sort((a, b) => a.name.localeCompare(b.name, 'de')).map(p => btn(p.name, 'filter', `data-id="${esc(p.id)}" aria-pressed="${S.filters.includes(p.id)}"`, 'chip ' + (S.filters.includes(p.id) ? 'selected' : ''))).join('')}</div><h2>Spielverlauf</h2><div class="stack">${S.matches ? S.matches.filter(m => S.filters.every(id => [...m.a, ...m.b].includes(id))).map(historyCard).join('') || empty('Keine passenden Spiele.') : 'Spiele werden geladen …'}</div>`; }
let lastMatchHTML = null;
function updateCupControls(html) {
    // Keep the tapped buttons mounted during consecutive taps.
    const next = document.createElement('template');
    next.innerHTML = html;
    const pairs = [];
    for (const selector of ['.table-end.a .counter', '.table-end.b .counter', '.table-end.a .cups', '.table-end.b .cups', '.table-end.a .team-points', '.table-end.b .team-points', '.table-center', '.match-submit']) {
        const current = root.querySelector(selector), fresh = next.content.querySelector(selector);
        if (!current || !fresh) return false;
        pairs.push([current, fresh, selector.endsWith('.counter')]);
    }
    for (const [current, fresh, counter] of pairs) {
        if (counter) {
            current.querySelector('b').textContent = fresh.querySelector('b').textContent;
            const buttons = fresh.querySelectorAll('button');
            current.querySelectorAll('button').forEach((button, i) => { button.disabled = buttons[i].disabled; });
        } else if (current.innerHTML !== fresh.innerHTML) current.innerHTML = fresh.innerHTML;
    }
    return true;
}
function render(cupOnly = false) { if (!F)
    return; const focused = document.activeElement, field = focused?.id || '', dataField = focused?.dataset?.field, fieldIndex = focused?.dataset?.index, fieldId = focused?.dataset?.id, fieldSide = focused?.dataset?.side, exportOpen = root.querySelector('.export-details')?.open, selection = focused?.tagName === 'INPUT' ? (() => { try {
    return [focused.selectionStart, focused.selectionEnd];
}
catch {
    return null;
} })() : null; authButton.textContent = S.authorized ? 'Abmelden' : 'Bearbeiten'; const r = route(); let html = ''; if (S.err)
    html = `<div class="panel error">${esc(S.err)} ${btn('Neu laden', 'reload', '', 'secondary small')}</div>`; if (r.view === 'home')
    html += home();
else if (r.view === 'new')
    html += createPage();
else if (!S.meta || !S.stats || S.stats.revision !== S.meta.revision) {
    html += back('#/') + '<div class="panel">Turnierstand wird synchronisiert …</div>';
}
else if (['history', 'edit'].includes(r.view) && !matchesCoherent())
    html += back(base()) + '<div class="panel">Spielhistorie wird synchronisiert …</div>';
else if (r.view === 'leaderboard-info')
    html += leaderboardInfo();
else if (r.view === 'players')
    html += playerPage();
else if (['match', 'edit'].includes(r.view))
    html += matchPage(r);
else if (r.view === 'history')
    html += history();
else
    html += dashboard();
const isMatch = ['match', 'edit'].includes(r.view) && html.includes('class="pong-table"');
if (isMatch && lastMatchHTML === html && root.querySelector('.pong-table')) return;
if (isMatch && cupOnly && updateCupControls(html)) { lastMatchHTML = html; return; }
lastMatchHTML = isMatch ? html : null;
root.innerHTML = html; if (exportOpen && root.querySelector('.export-details')) root.querySelector('.export-details').open = true; const target = field ? $(field) : dataField ? [...root.querySelectorAll('[data-field]')].find(x => x.dataset.field === dataField && x.dataset.index === fieldIndex && x.dataset.id === fieldId && x.dataset.side === fieldSide) : null; if (target && target.tagName !== 'SELECT' && !modal.open) {
    target.focus({ preventScroll: true });
    if (selection && selection[0] != null)
        try {
            target.setSelectionRange(...selection);
        }
        catch { }
} }
async function authGate(fn) { if (!S.online) {
    toast('Keine bestätigte Serververbindung.');
    return;
} if (!S.authorized) {
    showModal('Bearbeitungs-PIN', `<label>Gemeinsame PIN<input id="pin" type="password" autocomplete="off" maxlength="256"></label><p class="error" id="modal-error"></p>${btn('Freischalten', 'authorize')}${btn('Abbrechen', 'close', '', 'secondary')}`);
    S.pending = fn;
    return;
} await actorGate(fn); }
async function actorGate(fn) { if (S.meta && players().length && !players().some(p => p.id === getActor())) {
    showModal('Wer bist du?', `<p class="muted">Wähle deinen eigenen Spielernamen für die Änderungshistorie.</p><select id="choose-actor"><option value="">Bitte auswählen</option>${players().map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>${btn('Weiter', 'chooseActor')}${btn('Abbrechen', 'close', '', 'secondary')}`);
    S.pending = fn;
    return;
} await fn(); }
function errorMessage(e) { return e?.message || String(e); }
async function save(action, fields = {}, id = null) { if (S.busy || !S.online) {
    toast('Speichern momentan nicht möglich.');
    return null;
} const payload = { action, ...(S.meta ? { tournamentId: S.meta.id, actorId: getActor() || null } : {}), ...fields }; const key = JSON.stringify(Object.fromEntries(Object.entries(payload).filter(([k]) => k !== 'password'))); const old = S.retry; const requestId = id || (old?.key === key ? old.id : crypto.randomUUID()); S.retry = { key, id: requestId }; S.busy = true; body.querySelectorAll('button').forEach(b => b.disabled = true); render(); try {
    const result = await F.call({ ...payload, requestId });
    S.retry = null;
    if (result.ok)
        toast(result.unchanged ? 'Keine Änderung notwendig.' : 'Gespeichert.');
    return result;
}
catch (e) {
    if (!['functions/unavailable', 'functions/deadline-exceeded', 'functions/internal', 'functions/unknown'].includes(e.code))
        S.retry = null;
    if (e.code === 'functions/permission-denied' && !errorMessage(e).includes('Löschpasswort')) {
        S.authorized = false;
    }
    if (e.code === 'functions/aborted') {
        closeModal();
        toast(errorMessage(e));
        S.conflictDraft = S.draft ? structuredClone(S.draft) : null;
        S.draft = null;
        if (payload.matchId) {
            try {
                const current = await F.getDocFromServer(documentRef('tournaments', S.meta.id, 'matches', payload.matchId));
                if (current.exists() && S.matches)
                    S.matches = S.matches.map(m => m.id === payload.matchId ? { ...current.data(), id: current.id } : m);
            }
            catch { }
        }
    }
    else {
        if (modal.open && $('modal-error'))
            $('modal-error').textContent = errorMessage(e);
        else
            toast(errorMessage(e));
    }
    return null;
}
finally {
    S.busy = false;
    body.querySelectorAll('button').forEach(b => b.disabled = false);
    render();
} }
function matchConfirm(s, d) {
    const team = side => `<div class="confirm-team ${s.winner === side ? 'confirm-winner' : ''}">${s.winner === side ? '<span class="confirm-winner-label">🏆 Gewinner</span>' : ''}<strong>${esc(names(s[side]))}</strong></div>`;
    const hits = side => `<strong class="confirm-hits ${s.winner === side ? 'confirm-winning-hits' : ''}">${side === 'a' ? s.hitA : s.hitB}</strong>`;
    showModal('Ergebnis bestätigen', `<div class="confirm-scoreboard">${team('a')}<div class="confirm-score"><span class="eyebrow">Getroffene Becher</span>${hits('a')}<span class="confirm-separator" aria-hidden="true">:</span>${hits('b')}</div>${team('b')}</div><p class="error" id="modal-error" role="alert"></p>${btn('Ergebnis endgültig speichern', 'saveMatch')}${btn('Zurück zur Bearbeitung', 'close', '', 'secondary')}`);
}
async function submitMatch(duplicateConfirmed = false) { const d = S.draft, s = d && scored(d); if (!s)
    return; const match = { a: s.a, b: s.b, cups: s.cups, ra: s.ra, rb: s.rb }; const r = await save(d.id ? 'editMatch' : 'createMatch', { match, ...(d.id ? { matchId: d.id, expectedRevision: d.revision } : { duplicateConfirmed }) }); if (r?.duplicate) {
    showModal('Mögliches Duplikat', `<p>Innerhalb der letzten fünf Minuten wurde ein identisches Ergebnis zwischen diesen Teams gespeichert (Spiel #${r.number}).</p><p class="error" id="modal-error"></p>${btn('Trotzdem speichern', 'duplicate')}${btn('Abbrechen', 'close', '', 'secondary')}`);
}
else if (r?.ok) {
    closeModal();
    go(d.id ? base() + '/history' : base());
} }
async function loadExport(t) { const ref = documentRef('tournaments', t.id); for (let attempt = 0; attempt < 3; attempt++) {
    const before = await F.getDocFromServer(ref);
    if (!before.exists())
        throw Error('Turnier nicht mehr verfügbar.');
    const meta = { ...before.data(), id: t.id };
    const groups = await Promise.all(['players', 'matches', 'matchHistory', 'tournamentHistory', 'dashboard'].map(k => F.getDocsFromServer(collection('tournaments', t.id, k))));
    const after = await F.getDocFromServer(ref);
    if (after.data().revision !== meta.revision)
        continue;
    const [p, m, h, th, d] = groups.map(g => g.docs.map(x => ({ ...x.data(), id: x.id })));
    const stats = standings(p, m);
    return { meta, players: p, matches: m.sort((a, b) => a.number - b.number), matchHistory: h.sort((a, b) => a.at - b.at), tournamentHistory: th.sort((a, b) => a.at - b.at), statistics: stats, notifications: d.filter(x => x.revision === meta.revision).flatMap(x => x.rows.filter(r => r.type === 'notice').map(r => r.data)) };
} throw Error('Turnier wird gerade geändert. Export bitte erneut versuchen.'); }
async function doExport(scope, format) { if (S.busy || !S.online)
    return; S.busy = true; render(); toast('Export wird erstellt …'); try {
    const list = scope === 'all' ? S.list : [S.meta];
    const data = [];
    for (const t of list)
        data.push(await loadExport(t));
    const name = 'pong-society-' + (scope === 'all' ? 'alle-turniere' : S.meta.id);
    if (format === 'json')
        download(new Blob([JSON.stringify({ schemaVersion: 1, exportedAt: new Date().toISOString(), tournaments: data }, null, 2)], { type: 'application/json' }), name + '.json');
    else
        download(zipFiles(exportFiles(data)), name + '-csv.zip');
    toast('Export erstellt.');
}
catch (e) {
    toast(errorMessage(e));
}
finally {
    S.busy = false;
    render();
} }
root.addEventListener('input', e => { const x = e.target; if (x.id === 'tname')
    S.create.name = x.value;
else if (x.dataset.field === 'createName')
    S.create.names[Number(x.dataset.index)] = x.value;
else if (x.id === 'new-player')
    S.newName = x.value;
else if (x.dataset.field === 'rename') {
    S.renameBase ??= {};
    S.renameBase[x.dataset.id] ??= players().find(p => p.id === x.dataset.id)?.name;
    S.renames[x.dataset.id] = x.value;
} });
root.addEventListener('change', e => { const x = e.target; if (x.id === 'actor') {
    setActor(x.value);
    return;
} if (x.dataset.field === 'select-player' && S.draft) {
    S.draft[x.dataset.side][Number(x.dataset.index)] = x.value;
    x.blur(); // Do not reopen the native iPhone picker after a choice.
    render();
} });
modal.addEventListener('close', () => { if (!modal.open)
    body.replaceChildren(); });
async function act(action, el) {
    const d = el.dataset, r = route(), m = () => S.matches?.find(x => x.id === d.id);
    switch (action) {
        case 'reload':
            location.reload();
            break;
        case 'close':
            S.pending = null;
            closeModal();
            break;
        case 'openNew':
            await authGate(() => go('/new'));
            break;
        case 'addCreate':
            S.create.names.push('');
            render();
            break;
        case 'removeCreate':
            S.create.names.splice(Number(d.index), 1);
            render();
            break;
        case 'createTournament':
            await authGate(async () => { const res = await save('createTournament', { name: S.create.name, names: S.create.names.filter(x => x.trim()) }); if (res?.ok)
                go('/t/' + res.tournamentId); });
            break;
        case 'openPlayers':
            await authGate(() => go('/t/' + S.meta.id + '/players'));
            break;
        case 'openMatch':
            await authGate(() => go('/t/' + S.meta.id + '/match'));
            break;
        case 'openEdit':
            await authGate(() => go('/t/' + S.meta.id + '/edit/' + d.id));
            break;
        case 'addPlayer':
            await authGate(async () => { const res = await save('addPlayer', { name: S.newName }); if (res?.ok) {
                S.newName = '';
                render();
            } });
            break;
        case 'renamePlayer':
            await authGate(async () => { const p = players().find(x => x.id === d.id); const raw = await F.getDocFromServer(documentRef('tournaments', S.meta.id, 'players', p.id)); if (raw.data().name !== (S.renameBase?.[p.id] ?? p.name)) {
                delete S.renames[p.id];
                delete S.renameBase[p.id];
                render();
                toast('Name wurde inzwischen geändert. Bitte erneut prüfen.');
                return;
            } const res = await save('renamePlayer', { playerId: p.id, name: S.renames[p.id] ?? p.name, expectedRevision: raw.data().revision }); if (res?.ok) {
                delete S.renames[p.id];
                delete S.renameBase?.[p.id];
                render();
            } });
            break;
        case 'format':
            if (S.draft.cups !== Number(d.value)) {
                S.draft.cups = Number(d.value);
                S.draft.ra = S.draft.rb = 0;
                render();
            }
            break;
        case 'cup': {
            const k = d.side === 'a' ? 'ra' : 'rb';
            S.draft[k] = Math.max(0, Math.min(S.draft.cups, S.draft[k] + Number(d.delta)));
            render(true);
            break;
        }
        case 'confirmMatch':
            await authGate(() => { const s = scored(S.draft); if (s)
                matchConfirm(s, S.draft); });
            break;
        case 'saveMatch':
            await submitMatch();
            break;
        case 'duplicate':
            await submitMatch(true);
            break;
        case 'reloadDraft':
            S.draft = null;
            render();
            break;
        case 'filter':
            S.filters = S.filters.includes(d.id) ? S.filters.filter(x => x !== d.id) : [...S.filters, d.id];
            render();
            break;
        case 'clearFilters':
            S.filters = [];
            render();
            break;
        case 'audit':
            if (S.audits[d.id]) {
                delete S.audits[d.id];
                render();
            }
            else {
                const snap = await F.getDocsFromServer(F.query(collection('tournaments', S.meta.id, 'matchHistory'), F.where('matchId', '==', d.id)));
                S.audits[d.id] = snap.docs.map(x => x.data()).sort((a, b) => a.at - b.at);
                render();
            }
            break;
        case 'restoreOriginal':
            await authGate(() => showModal('Original wiederherstellen?', `<p>Alle ursprünglichen Spieler, das Spielformat und die Becherwerte werden wiederhergestellt. Die Änderung bleibt dokumentiert.</p><p class="error" id="modal-error"></p>${btn('Original wiederherstellen', 'applyRestore', `data-id="${d.id}" data-rev="${m().revision}"`)}${btn('Abbrechen', 'close', '', 'secondary')}`));
            break;
        case 'applyRestore': {
            const res = await save('restoreOriginal', { matchId: d.id, expectedRevision: Number(d.rev) });
            if (res?.ok) {
                delete S.audits[d.id];
                closeModal();
                render();
            }
            break;
        }
        case 'deleteMatch':
        case 'restoreDeleted':
            await authGate(() => showModal(action === 'deleteMatch' ? 'Spiel löschen?' : 'Gelöschtes Spiel wiederherstellen?', `<p>${action === 'deleteMatch' ? 'Das Spiel bleibt sichtbar, zählt aber nicht mehr in der Statistik.' : 'Das Spiel wird wieder in die Statistik aufgenommen.'}</p><label>Löschpasswort<input id="delete-password" type="password" autocomplete="off" maxlength="256"></label><p class="error" id="modal-error"></p>${btn('Bestätigen', 'applyDelete', `data-mode="${action}" data-id="${d.id}" data-rev="${m().revision}"`)}${btn('Abbrechen', 'close', '', 'secondary')}`));
            break;
        case 'applyDelete': {
            const password = $('delete-password').value;
            const res = await save(d.mode, { matchId: d.id, expectedRevision: Number(d.rev), confirm: true, password });
            if (res?.ok) {
                delete S.audits[d.id];
                closeModal();
                render();
            }
            break;
        }
        case 'end':
            await authGate(() => showModal('Turnier wirklich beenden?', `<p>Das laufende Turnier wird abgeschlossen.</p>${btn('Ja, weiter', 'end2')}${btn('Abbrechen', 'close', '', 'secondary')}`));
            break;
        case 'end2':
            showModal('Schreibschutz aktivieren?', `<p>Nach dem Beenden können keine Spiele hinzugefügt, korrigiert, gelöscht oder wiederhergestellt werden.</p>${btn('Verstanden, weiter', 'end3')}${btn('Abbrechen', 'close', '', 'secondary')}`);
            break;
        case 'end3':
            showModal('Letzte Bestätigung', `<label>BEENDEN eingeben<input id="endtext" autocomplete="off"></label><p class="error" id="modal-error"></p>${btn('Turnier endgültig beenden', 'end4', '', 'danger')}${btn('Abbrechen', 'close', '', 'secondary')}`);
            break;
        case 'end4':
            if ($('endtext').value !== 'BEENDEN') {
                $('modal-error').textContent = 'Bitte exakt BEENDEN eingeben.';
                break;
            }
            if ((await save('endTournament', { confirmFirst: true, confirmReadOnly: true, confirmText: 'BEENDEN' }))?.ok)
                closeModal();
            break;
        case 'resume':
            await authGate(() => showModal('Turnier fortsetzen?', `<p>Das Turnier wird wieder für Änderungen freigegeben.</p><p class="error" id="modal-error"></p>${btn('Fortsetzen bestätigen', 'resume2')}${btn('Abbrechen', 'close', '', 'secondary')}`));
            break;
        case 'resume2':
            if ((await save('resumeTournament', { confirm: true }))?.ok)
                closeModal();
            break;
        case 'authorize': {
            if (S.busy)
                return;
            S.busy = true;
            el.disabled = true;
            const pin = $('pin').value;
            try {
                const res = await F.call({ action: 'authorize', pin });
                S.authorized = res.authorized;
                const fn = S.pending;
                S.pending = null;
                S.busy = false;
                closeModal();
                render();
                if (fn)
                    await actorGate(fn);
                else
                    toast('Bearbeitungsrechte aktiviert.');
            }
            catch (e) {
                $('modal-error').textContent = errorMessage(e);
            }
            finally {
                S.busy = false;
                if (el.isConnected)
                    el.disabled = false;
                render();
            }
            break;
        }
        case 'chooseActor': {
            const id = $('choose-actor').value;
            if (!id) {
                toast('Bitte eigenen Namen auswählen.');
                break;
            }
            setActor(id);
            const fn = S.pending;
            S.pending = null;
            closeModal();
            render();
            if (fn)
                await fn();
            break;
        }
        case 'export':
            await doExport(d.scope, d.format);
            break;
    }
}
document.addEventListener('click', async (e) => { const el = e.target.closest('[data-action]'); if (!el || el.disabled)
    return; if (S.busy && !['close'].includes(el.dataset.action))
    return; try {
    await act(el.dataset.action, el);
}
catch (err) {
    toast(errorMessage(err));
} });
authButton.addEventListener('click', async () => { if (!F || S.busy)
    return; if (S.authorized) {
    if (!S.online) {
        toast('Zum Abmelden ist eine Serververbindung erforderlich.');
        return;
    }
    try {
        await F.logout();
        S.authorized = false;
        render();
        toast('Abgemeldet.');
    }
    catch (e) {
        toast(errorMessage(e));
    }
}
else
    await authGate(() => toast('Bearbeitungsrechte aktiviert.')); });
window.addEventListener('hashchange', () => { closeModal(); startRoute(); window.scrollTo(0, 0); });
window.addEventListener('offline', () => { updateOnline(); render(); });
window.addEventListener('online', () => { if (!F)
    return; for (const k of Object.keys(S.server))
    S.server[k] = false; updateOnline(); render(); const refs = [['state', documentRef('appState', 'public'), false], ['list', collection('tournaments'), true]]; const r = route(); if (r.id) {
    refs.push(['meta', documentRef('tournaments', r.id), false], ['dash', collection('tournaments', r.id, 'dashboard'), true]);
    if (['history', 'edit'].includes(r.view))
        refs.push(['matches', collection('tournaments', r.id, 'matches'), true]);
} Promise.all(refs.map(async ([key, ref, isCollection]) => { try {
    await (isCollection ? F.getDocsFromServer(ref) : F.getDocFromServer(ref));
    S.server[key] = true;
}
catch {
    S.server[key] = false;
} })).then(() => { updateOnline(); render(); }); F.authStatus().then(v => { S.authorized = v; render(); }).catch(() => { }); });
try {
    F = await import('./firebase-client.js?v=1.6');
    listen(documentRef('appState', 'public'), 'state', snap => { S.state = snap.exists() ? snap.data() : { activeId: null }; }, S.globalOff);
    listen(collection('tournaments'), 'list', snap => { S.list = snap.docs.map(d => ({ ...d.data(), id: d.id })); }, S.globalOff);
    startRoute();
    F.authStatus().then(v => { S.authorized = v; render(); }).catch(e => toast(errorMessage(e)));
}
catch (e) {
    root.innerHTML = `<section class="panel stack"><h1>PONG SOCIETY<span class="red">.</span></h1><p class="error">${esc(errorMessage(e))}</p><p>Die Anwendung ist noch nicht mit einer Datenbank verbunden. Bitte die Einrichtungsanleitung im Projekt befolgen.</p><button data-action="reload">Erneut versuchen</button></section>`;
    authButton.disabled = true;
}
