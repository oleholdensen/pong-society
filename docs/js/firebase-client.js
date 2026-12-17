import { firebaseConfig, appCheckSiteKey, region } from './firebase-config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import { getAuth, connectAuthEmulator, browserLocalPersistence, inMemoryPersistence, setPersistence, onAuthStateChanged, signInAnonymously, signOut } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import { getFirestore, connectFirestoreEmulator, doc, collection, onSnapshot, getDocFromServer, getDocsFromServer, query, where } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { getFunctions, connectFunctionsEmulator, httpsCallable } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-functions.js';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app-check.js';
export const emulator = ['localhost', '127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).get('emulator') === '1';
if (!emulator && (!firebaseConfig.projectId || !firebaseConfig.apiKey || !appCheckSiteKey))
    throw Error('Firebase ist noch nicht eingerichtet. Bitte README.md Schritte 3–8 durchführen und die Web-Konfiguration samt App-Check-Site-Key eintragen.');
const config = emulator ? { apiKey: 'demo-api-key', authDomain: 'demo-pong-society.firebaseapp.com', projectId: 'demo-pong-society', appId: '1:123:web:demo' } : firebaseConfig;
const app = initializeApp(config);
if (!emulator)
    initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(appCheckSiteKey), isTokenAutoRefreshEnabled: true });
export const auth = getAuth(app), db = getFirestore(app), functions = getFunctions(app, region);
if (emulator) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
    connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}
try { await setPersistence(auth, browserLocalPersistence); } catch { await setPersistence(auth, inMemoryPersistence); }
let authReady = new Promise(resolve => { const off = onAuthStateChanged(auth, () => { off(); resolve(); }); });
export async function identity() { await authReady; return auth.currentUser || (await signInAnonymously(auth)).user; }
export async function call(data) { await identity(); return (await httpsCallable(functions, 'pong', { timeout: 65000 })(data)).data; }
export async function authStatus() { await authReady; if (!auth.currentUser)
    return false; return (await call({ action: 'status' })).authorized; }
export async function logout() { await call({ action: 'logout' }); await signOut(auth); }
export { doc, collection, onSnapshot, getDocFromServer, getDocsFromServer, query, where };
