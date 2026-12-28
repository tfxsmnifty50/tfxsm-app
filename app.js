import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail,
  signOut, deleteUser, reauthenticateWithCredential, EmailAuthProvider } from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, Timestamp } from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js';
import { getStorage, ref, uploadBytes, getDownloadURL } from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-storage.js';
import config from './firebase-config.js';

const app = initializeApp(config);
const auth = getAuth(app), db = getFirestore(app), storage = getStorage(app);
const $ = (id) => document.getElementById(id);
const say = (text) => ($('msg').textContent = text);
const ymd = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
const addDay = (s) => new Date(Date.parse(s + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
const trading = (s, holidays) => ![0, 6].includes(new Date(s + 'T00:00:00Z').getUTCDay()) && !holidays.includes(s);
let holidays = [], users = [], signingUp = false, pendingName = '';

/* The n-th trading day, counting today if the market is open today. */
function lastDay(n) {
  let day = ymd(new Date());
  for (;;) {
    if (trading(day, holidays) && --n === 0) return day;
    day = addDay(day);
  }
}
function daysLeft(end) {
  let n = 0;
  for (let day = ymd(new Date()); day <= end; day = addDay(day)) if (trading(day, holidays)) n++;
  return n;
}

async function run(task, done = '') {
  say('Please wait…');
  try { await task(); say(done); }
  catch (e) {
    const known = {
      'auth/invalid-credential': 'Wrong email or password.',
      'auth/email-already-in-use': 'This email already has an account.',
      'auth/too-many-requests': 'Too many tries. Please wait and try again.',
      'auth/network-request-failed': 'No internet connection.',
    };
    say(known[e.code] || 'Something went wrong: ' + (e.code || e.message));
  }
}

/* Login and sign up */
$('mode').onclick = () => {
  signingUp = !signingUp;
  $('nameRow').hidden = !signingUp;
  $('submit').textContent = signingUp ? 'Create account' : 'Log in';
  $('mode').textContent = signingUp ? 'Have an account? Log in' : 'New here? Create an account';
};
$('authForm').onsubmit = (e) => {
  e.preventDefault();
  pendingName = $('name').value.trim();
  run(() => (signingUp ? createUserWithEmailAndPassword : signInWithEmailAndPassword)(auth, $('email').value, $('password').value));
};
$('forgot').onclick = () => {
  if (!$('email').value) return say('Type your email first.');
  run(() => sendPasswordResetEmail(auth, $('email').value), 'If this email has an account, a reset link has been sent.');
};
$('logout').onclick = () => signOut(auth);
$('remove').onclick = () => {
  const password = prompt('This permanently deletes your account and any remaining plan days. Type your password to confirm.');
  if (!password) return;
  run(async () => {
    const user = auth.currentUser;
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
    await deleteDoc(doc(db, 'users', user.uid));
    await deleteUser(user);
  }, 'Account deleted.');
};

onAuthStateChanged(auth, (user) => {
  for (const id of ['auth', 'home', 'admin']) $(id).hidden = true;
  $('logout').hidden = !user;
  if (!user) { $('auth').hidden = false; if ($('msg').textContent !== 'Account deleted.') say(''); return; }
  run(() => load(user));
});

async function load(user) {
  const ref = doc(db, 'users', user.uid);
  let snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, { email: user.email, name: pendingName });
    snap = await getDoc(ref);
  }
  holidays = (await getDoc(doc(db, 'config', 'app'))).data()?.holidays || [];
  if ((await getDoc(doc(db, 'admins', user.uid))).exists()) return loadAdmin();

  const me = snap.data();
  const left = me.expiresOn ? daysLeft(me.expiresOn) : 0;
  const active = !!me.expiresAt && me.expiresAt.toMillis() > Date.now();
  $('hello').textContent = me.name || me.email;
  $('planName').textContent = active ? `${me.plan}-day plan` : 'No active plan';
  $('daysLeft').textContent = active ? `${left} trading day${left === 1 ? '' : 's'} left` : '';
  $('until').textContent = active ? `Valid until ${me.expiresOn}` : 'Your account has no active plan right now.';
  $('levelsCard').hidden = !active;
  if (active) {
    const levels = (await getDoc(doc(db, 'levels', 'latest'))).data();
    $('levelsDate').textContent = !levels ? 'Not published yet.'
      : levels.date === ymd(new Date()) ? `For ${levels.date}` : `Old levels from ${levels.date}. Today's are not published yet.`;
    const publishedLevels = levels?.levels || [...(levels?.red || []), ...(levels?.blue || [])];
    $('levelsHeading').hidden = !publishedLevels.length;
    $('levels').hidden = !publishedLevels.length;
    $('levels').textContent = publishedLevels.join('\n');
    $('levelsImage').hidden = !levels?.imageUrl;
    $('levelsImage').src = levels?.imageUrl || '';
    $('note').textContent = levels?.note || '';
  }
  $('home').hidden = false;
}

/* Admin panel */
async function loadAdmin() {
  $('aDate').value = ymd(new Date());
  $('holidays').value = holidays.join(', ');
  users = (await getDocs(collection(db, 'users'))).docs.map((d) => ({ id: d.id, ...d.data() }));
  drawUsers();
  $('admin').hidden = false;
}
const list = (text) => text.split(',').map((s) => s.trim()).filter(Boolean);
$('holidayDate').onchange = () => {
  const date = $('holidayDate').value;
  if (!date) return;
  const dates = list($('holidays').value);
  if (dates.includes(date)) return say('That holiday date is already in the list.');
  $('holidays').value = [...dates, date].join(', ');
  $('holidayDate').value = '';
  say('Date added. Save holidays to apply.');
};
const parseLevels = (text) => text.split(/[,\r\n]+/).map((value) => value.trim()).filter(Boolean).map((value) => {
  const match = value.trim().match(/^(?:\*\*)?\s*(Level\s+\d+\s*:)?\s*(-?\d+(?:\.\d+)?)\s*(?:\*\*)?\s*$/i);
  if (!match) return null;
  const label = match[1] ? match[1].replace(/\s*:\s*$/, ': ') : '';
  return `${label}${match[2]}`;
});

$('aImage').onchange = () => {
  const file = $('aImage').files[0];
  $('imagePreview').hidden = !file;
  if (!file) {
    $('imagePreview').removeAttribute('src');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    $('imagePreview').src = reader.result;
    $('imagePreview').hidden = false;
  };
  reader.readAsDataURL(file);
};

$('levelsForm').onsubmit = (e) => {
  e.preventDefault();
  const levels = parseLevels($('aLevels').value);
  const image = $('aImage').files[0];
  if (!levels.length && !image) return say('Add levels, an image, or both.');
  if (levels.some((level) => !level)) return say('Use one level per line, like Level 1: 25674.75.');
  if (image && (!image.type.startsWith('image/') || image.size > 5 * 1024 * 1024)) {
    return say('Choose an image smaller than 5 MB.');
  }
  run(async () => {
    let imageUrl = '';
    if (image) {
      const safeName = image.name.replace(/[^a-zA-Z0-9_.-]/g, '_');
      const imageRef = ref(storage, `levels/${$('aDate').value}-${Date.now()}-${safeName}`);
      await uploadBytes(imageRef, image);
      imageUrl = await getDownloadURL(imageRef);
    }
    await setDoc(doc(db, 'levels', 'latest'), {
      date: $('aDate').value,
      levels,
      note: $('aNote').value.trim(),
      ...(imageUrl ? { imageUrl } : {}),
    });
  }, 'Levels published.');
};
$('holidayForm').onsubmit = (e) => {
  e.preventDefault();
  const dates = list($('holidays').value);
  if (!dates.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))) return say('Use dates like 2027-01-26.');
  run(async () => { await setDoc(doc(db, 'config', 'app'), { holidays: dates }); holidays = dates; drawUsers(); }, 'Holidays saved.');
};

function drawUsers() {
  const term = $('find').value.toLowerCase();
  $('users').replaceChildren(...users.filter((u) => `${u.name} ${u.email}`.toLowerCase().includes(term)).map((u) => {
    const li = document.createElement('li'), info = document.createElement('span'), row = document.createElement('div');
    const active = u.expiresAt && u.expiresAt.toMillis() > Date.now();
    info.textContent = `${u.name || '(no name)'} · ${u.email} — ${active ? `${daysLeft(u.expiresOn)} days left` : 'no plan'}`;
    const select = document.createElement('select');
    select.setAttribute('aria-label', `Plan for ${u.email}`);
    for (const [value, label] of [[4, '4 days'], [8, '8 days'], [15, '15 days'], [0, 'Remove plan']]) select.add(new Option(label, value));
    const button = document.createElement('button');
    button.textContent = 'Apply';
    button.onclick = () => {
      const n = Number(select.value);
      if (!confirm(`${n ? `Start a new ${n}-day plan from today` : 'Remove the plan'} for ${u.email}?`)) return;
      const expiresOn = n ? lastDay(n) : '';
      const change = { plan: n, expiresOn, expiresAt: n ? Timestamp.fromDate(new Date(`${expiresOn}T23:59:59+05:30`)) : null };
      run(async () => { await updateDoc(doc(db, 'users', u.id), change); Object.assign(u, change); drawUsers(); }, 'Plan updated.');
    };
    row.append(select, button);
    li.append(info, row);
    return li;
  }));
}
$('find').oninput = drawUsers;

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
