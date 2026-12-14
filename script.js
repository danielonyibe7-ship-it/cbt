import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  query, where, orderBy, limit
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect,
  signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

// 1. Paste YOUR config from the Firebase console
const firebaseConfig = {
  apiKey: "AIzaSyCWfNJqu9U9aTdR15HTb0-8wQq7_tGwt6E",
  authDomain: "phy101-650d5.firebaseapp.com",
  projectId: "phy101-650d5",
  storageBucket: "phy101-650d5.firebasestorage.app",
  messagingSenderId: "350358186615",
  appId: "1:350358186615:web:4265378d55580cc06ff472" 
};

// 2. Your Gmail (the admin). Use lowercase.
const ADMIN_EMAIL = "danielonyibe7@gmail.com";

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);
const $ = (id) => document.getElementById(id);

let me = null, profile = null, isAdmin = false;
let quizzes = [], myResults = {}, allResults = [];
let cur = null, timer = null;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function show(id) {
  document.querySelectorAll(".view").forEach((v) => (v.hidden = v.id !== id));
  document.querySelectorAll("nav button[data-view]").forEach((b) =>
    b.classList.toggle("active", b.dataset.view === id));
  window.scrollTo(0, 0);
}

// ---------- Login / profile ----------
$("googleBtn").onclick = async () => {
  const provider = new GoogleAuthProvider();
  try {
    await signInWithPopup(auth, provider);
  } catch (e) {
    if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") {
      signInWithRedirect(auth, provider);
    } else {
            $("loginMsg").textContent = "Sign in failed: " + e.code;
    }
  }
};

$("logout").onclick = () => signOut(auth);

onAuthStateChanged(auth, async (user) => {
  me = user;
  if (!user) {
    $("nav").hidden = true;
    show("login");
    return;
  }
  isAdmin = (user.email || "").toLowerCase() === ADMIN_EMAIL.toLowerCase();
  $("adminTab").hidden = !isAdmin;
  $("nav").hidden = false;
  const snap = await getDoc(doc(db, "users", user.uid));
  profile = snap.exists() ? snap.data() : null;
  if (!profile) { go("profile"); return; }
  await loadAll();
  go("dash");
});

$("saveProfile").onclick = async () => {
  const name = $("pName").value.trim();
  if (!name) { $("pMsg").textContent = "Please enter your full name."; return; }
  profile = { name, reg: $("pReg").value.trim(), photo: me.photoURL || "", email: me.email };
  await setDoc(doc(db, "users", me.uid), profile);
  $("pMsg").textContent = "";
  await loadAll();
  go("dash");
};

document.querySelectorAll("nav button[data-view]").forEach((b) => {
  b.onclick = () => go(b.dataset.view);
});

function go(view) {
  $("nav").hidden = false;
  if (view === "profile") {
    $("pName").value = profile ? profile.name : (me.displayName || "");
    $("pReg").value = profile ? profile.reg || "" : "";
    show("profile");
  } else if (view === "dash") { renderDash(); show("dash"); }
  else if (view === "board") openBoard();
  else if (view === "admin") { renderAdmin(); show("admin"); }
}

// ---------- Load data ----------
async function loadAll() {
  const [q, r] = await Promise.all([
    getDocs(query(collection(db, "quizzes"), orderBy("time", "desc"))),
    getDocs(query(collection(db, "results"), where("uid", "==", me.uid)))
  ]);
  quizzes = q.docs.map((d) => ({ id: d.id, ...d.data() }));
  myResults = {};
  r.docs.forEach((d) => { const x = d.data(); myResults[x.quizId] = x; });
}

// ---------- Dashboard ----------
function renderDash() {
  $("hello").textContent = "Hi, " + profile.name.split(" ")[0] + " 👋";
  const box = $("quizList");
  box.textContent = "";
  if (!quizzes.length) {
    box.appendChild(el("div", "empty", "No quizzes yet. Check back soon!"));
    return;
  }
  quizzes.forEach((q) => {
    const c = el("div", "card quiz");
    c.appendChild(el("h3", "", q.title));
    c.appendChild(el("div", "meta", q.questions.length + " questions · " + q.minutes + " min"));
    const done = myResults[q.id];
    if (done) {
      c.appendChild(el("span", "tag good", done.score == null ? "Submitted" : "Score: " + done.score + "/" + done.total));
      const b = el("button", "ghost", "View corrections");
      b.onclick = () => showResult(q);
      c.appendChild(b);
    } else if (q.open) {
      c.appendChild(el("span", "tag", "Open"));
      const b = el("button", "", "Start quiz");
      b.onclick = () => startQuiz(q);
      c.appendChild(b);
    } else {
      c.appendChild(el("span", "tag off", "Closed"));
    }
    box.appendChild(c);
  });
}

// ---------- Taking a quiz ----------
function startQuiz(q) {
  if (!confirm("Start " + q.title + "? You have " + q.minutes + " minutes and the timer cannot be paused.")) return;
  const sk = "start_" + q.id + "_" + me.uid;
  let start = Number(localStorage.getItem(sk));
  if (!start) { start = Date.now(); localStorage.setItem(sk, start); }
  let picks = new Array(q.questions.length).fill(-1);
  try {
    const saved = JSON.parse(localStorage.getItem("picks_" + q.id + "_" + me.uid));
    if (saved && saved.length === picks.length) picks = saved;
  } catch (e) {}
  cur = { q, picks, i: 0, end: start + q.minutes * 60000 };
  $("nav").hidden = true;
  show("quiz");
  renderQ();
  tick();
  clearInterval(timer);
  timer = setInterval(tick, 1000);
}

function tick() {
  const left = cur.end - Date.now();
  if (left <= 0) { clearInterval(timer); submitQuiz(true); return; }
  const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
  $("timer").textContent = String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  $("timer").classList.toggle("low", left < 60000);
}

function renderQ() {
  const { q, picks, i } = cur;
  const item = q.questions[i];
  $("qTitle").textContent = q.title;
  $("qNum").textContent = "Question " + (i + 1) + " of " + q.questions.length;
  $("qText").textContent = item.q;

  const opts = $("opts");
  opts.textContent = "";
  item.options.forEach((o, n) => {
    const b = el("button", "opt" + (picks[i] === n ? " picked" : ""), String.fromCharCode(65 + n) + ".  " + o);
    b.onclick = () => {
      picks[i] = n;
      localStorage.setItem("picks_" + q.id + "_" + me.uid, JSON.stringify(picks));
      renderQ();
    };
    opts.appendChild(b);
  });

  const pal = $("palette");
  pal.textContent = "";
  picks.forEach((p, n) => {
    const b = el("button", (n === i ? "now" : p >= 0 ? "done" : ""), String(n + 1));
    b.onclick = () => { cur.i = n; renderQ(); };
    pal.appendChild(b);
  });
  $("prev").disabled = i === 0;
  $("next").disabled = i === q.questions.length - 1;
}

$("prev").onclick = () => { if (cur.i > 0) { cur.i--; renderQ(); } };
$("next").onclick = () => { if (cur.i < cur.q.questions.length - 1) { cur.i++; renderQ(); } };
$("submitQuiz").onclick = () => submitQuiz(false);

async function submitQuiz(auto) {
  if (!auto) {
    const left = cur.picks.filter((p) => p < 0).length;
    const msg = left ? "You have " + left + " unanswered question(s). Submit anyway?" : "Submit your answers?";
    if (!confirm(msg)) return;
  }
  clearInterval(timer);
  const { q, picks } = cur;
  const started = Number(localStorage.getItem("start_" + q.id + "_" + me.uid)) || Date.now();
  const ref = doc(db, "results", q.id + "_" + me.uid);
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        quizId: q.id, uid: me.uid, name: profile.name, reg: profile.reg || "",
        photo: profile.photo || "", picks, score: null, total: q.questions.length,
        seconds: Math.min(Math.round((Date.now() - started) / 1000), q.minutes * 60),
        time: Date.now()
      });
    }
    const key = (await getDoc(doc(db, "keys", q.id))).data();
    const mine = (await getDoc(ref)).data();
    const score = mine.picks.reduce((s, p, n) => s + (p === key.answers[n] ? 1 : 0), 0);
    if (mine.score == null) await updateDoc(ref, { score });
    mine.score = score;
    myResults[q.id] = mine;
    localStorage.removeItem("picks_" + q.id + "_" + me.uid);
    localStorage.removeItem("start_" + q.id + "_" + me.uid);
    cur = null;
    showResult(q);
  } catch (e) {
    alert("Could not submit. Check your internet and tap Submit again.");
    if (Date.now() < cur.end) timer = setInterval(tick, 1000);
  }
}

// ---------- Result + corrections ----------
async function showResult(q) {
  $("nav").hidden = false;
  show("result");
  const box = $("resBox");
  box.textContent = "Loading...";
  try {
    const r = myResults[q.id];
    const key = (await getDoc(doc(db, "keys", q.id))).data();
    box.textContent = "";

    const sc = el("div", "card score");
    sc.appendChild(el("div", "meta", q.title));
    sc.appendChild(el("p", "big", r.score + " / " + r.total));
    sc.appendChild(el("div", "tag good", Math.round((r.score / r.total) * 100) + "%"));
    box.appendChild(sc);

    q.questions.forEach((item, n) => {
      const c = el("div", "card corr");
      c.appendChild(el("div", "meta", "Question " + (n + 1)));
      c.appendChild(el("p", "qtext", item.q));
      item.options.forEach((o, k) => {
        let cls = "opt";
        if (k === key.answers[n]) cls += " right";
        else if (k === r.picks[n]) cls += " wrong";
        let label = String.fromCharCode(65 + k) + ".  " + o;
        if (k === r.picks[n]) label += "   (your answer)";
        c.appendChild(el("div", cls, label)).style.padding = "13px";
      });
      if (r.picks[n] < 0) c.appendChild(el("div", "meta", "You did not answer this one."));
      if (key.explains[n]) c.appendChild(el("div", "explain", "💡 " + key.explains[n]));
      box.appendChild(c);
    });
  } catch (e) {
    box.textContent = "Could not load corrections. Try again.";
  }
}
$("backDash").onclick = () => go("dash");

// ---------- Leaderboard ----------
async function openBoard() {
  show("board");
  $("boardList").textContent = "Loading...";
  const snap = await getDocs(query(collection(db, "results"), limit(2000)));
  allResults = snap.docs.map((d) => d.data());
  const sel = $("boardSel");
  sel.textContent = "";
  const all = el("option", "", "Overall (all quizzes)");
  all.value = "all";
  sel.appendChild(all);
  quizzes.forEach((q) => {
    const o = el("option", "", q.title);
    o.value = q.id;
    sel.appendChild(o);
  });
  renderBoard();
}
$("boardSel").onchange = renderBoard;

function renderBoard() {
  const pick = $("boardSel").value;
  const rows = {};
  allResults.filter((r) => r.score != null && (pick === "all" || r.quizId === pick)).forEach((r) => {
    const u = rows[r.uid] || (rows[r.uid] = { uid: r.uid, name: r.name, photo: r.photo, score: 0, total: 0, sec: 0 });
    u.score += r.score; u.total += r.total; u.sec += r.seconds;
  });
  const list = Object.values(rows)
    .map((u) => ({ ...u, pct: u.total ? u.score / u.total : 0 }))
    .sort((a, b) => b.pct - a.pct || a.sec - b.sec);

  const box = $("boardList");
  box.textContent = "";
  if (!list.length) { box.appendChild(el("div", "empty", "No scores yet.")); return; }
  list.forEach((u, n) => {
    const c = el("div", "card lb" + (u.uid === me.uid ? " me" : ""));
    c.appendChild(el("div", "rank", n === 0 ? "🥇" : n === 1 ? "🥈" : n === 2 ? "🥉" : String(n + 1)));
    if (u.photo) { const im = el("img", "avatar"); im.src = u.photo; im.alt = ""; c.appendChild(im); }
    else c.appendChild(el("div", "avatar"));
    c.appendChild(el("div", "who", u.name));
    const p = el("div", "pts", Math.round(u.pct * 100) + "%");
    p.appendChild(el("div", "meta", u.score + "/" + u.total));
    c.appendChild(p);
    box.appendChild(c);
  });
}

// ---------- Admin ----------
function addQBlock() {
  const b = el("div", "qblock");
  b.innerHTML =
    '<label>Question</label><textarea class="aq" placeholder="Type the question"></textarea>' +
    '<input class="ao" placeholder="Option A"><input class="ao" placeholder="Option B">' +
    '<input class="ao" placeholder="Option C"><input class="ao" placeholder="Option D">' +
    '<label>Correct answer</label><select class="ac"><option value="0">A</option><option value="1">B</option><option value="2">C</option><option value="3">D</option></select>' +
    '<input class="ae" placeholder="Explanation (shown in corrections)">';
  const rm = el("button", "danger", "Remove question");
  rm.onclick = () => b.remove();
  b.appendChild(rm);
  $("qBlocks").appendChild(b);
}
$("addQ").onclick = addQBlock;

function renderAdmin() {
  if (!$("qBlocks").children.length) addQBlock();
  const box = $("manage");
  box.textContent = "";
  if (!quizzes.length) { box.appendChild(el("div", "empty", "No quizzes posted yet.")); return; }
  quizzes.forEach((q) => {
    const c = el("div", "card manage-row");
    const g = el("div", "grow");
    g.appendChild(el("h3", "", q.title));
    g.appendChild(el("div", "meta", q.questions.length + " questions · " + q.minutes + " min · " + (q.open ? "Open" : "Closed")));
    const t = el("button", "ghost", q.open ? "Close" : "Reopen");
    t.onclick = async () => { await updateDoc(doc(db, "quizzes", q.id), { open: !q.open }); await loadAll(); renderAdmin(); };
    const d = el("button", "danger", "Delete");
    d.onclick = async () => {
      if (!confirm("Delete " + q.title + "?")) return;
      await deleteDoc(doc(db, "quizzes", q.id));
      await deleteDoc(doc(db, "keys", q.id));
      await loadAll(); renderAdmin();
    };
    c.append(g, t, d);
    box.appendChild(c);
  });
}

$("saveQuiz").onclick = async () => {
  const title = $("aTitle").value.trim();
  const minutes = Number($("aMin").value);
  const questions = [], answers = [], explains = [];
  for (const b of document.querySelectorAll(".qblock")) {
    const text = b.querySelector(".aq").value.trim();
    const opts = [...b.querySelectorAll(".ao")].map((i) => i.value.trim());
    if (!text || opts.some((o) => !o)) { $("aMsg").textContent = "Fill every question and all four options."; return; }
    questions.push({ q: text, options: opts });
    answers.push(Number(b.querySelector(".ac").value));
    explains.push(b.querySelector(".ae").value.trim());
  }
  if (!title || !minutes || !questions.length) { $("aMsg").textContent = "Add a title, the time and at least one question."; return; }
  const id = "z" + Date.now();
  try {
    await setDoc(doc(db, "quizzes", id), { title, minutes, open: true, time: Date.now(), questions });
    await setDoc(doc(db, "keys", id), { answers, explains });
    $("aTitle").value = "";
    $("qBlocks").textContent = "";
    $("aMsg").textContent = "Quiz posted!";
    await loadAll();
    renderAdmin();
  } catch (e) {
    $("aMsg").textContent = "Could not post. Check that you are logged in as admin.";
  }
};
