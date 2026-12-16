import { firebaseConfig } from "./firebase-config.js";

const bridge = window.statementSorterPersonal;
const area = document.querySelector("#account-area");
const backdrop = document.querySelector("#account-backdrop");
const form = document.querySelector("#account-form");
const title = document.querySelector("#account-title");
const description = document.querySelector("#account-desc");
const error = document.querySelector("#account-modal-error");
const nameField = document.querySelector("#account-name-field");
const nameInput = document.querySelector("#account-name");
const emailInput = document.querySelector("#account-email");
const passwordInput = document.querySelector("#account-password");
const confirmButton = document.querySelector("#account-confirm");
const toggleButton = document.querySelector("#account-toggle");

let authMode = "login";
let currentUser = null;
let auth = null;
let db = null;
let authApi = null;
let firestoreApi = null;

const signedInCopy = "Sign in to keep statements, caps, one-offs, and savings goals with this account.";
const registerCopy = "Create an account to keep statements, caps, one-offs, and savings goals with this account.";
const statementSortKey = "statement-sorter-statement-sort";
const savedSorts = {
  "saved-desc": (a, b) => compareText(b.savedAt, a.savedAt),
  "saved-asc": (a, b) => compareText(a.savedAt, b.savedAt),
  "period-desc": (a, b) => compareText(b.endDate, a.endDate) || compareText(b.savedAt, a.savedAt),
  "period-asc": (a, b) => compareText(a.endDate, b.endDate) || compareText(a.savedAt, b.savedAt),
  "spent-desc": (a, b) => (Number(b.totalSpent) || 0) - (Number(a.totalSpent) || 0) || compareText(b.savedAt, a.savedAt),
  name: (a, b) => String(a.fileName || "").localeCompare(String(b.fileName || ""), "en", { sensitivity: "base" }) || compareText(b.savedAt, a.savedAt),
};

const savedSection = document.querySelector("#saved-section");
const savedList = document.querySelector("#saved-list");
const savedEmpty = document.querySelector("#saved-empty");
const savedStatus = document.querySelector("#saved-status");
const savedError = document.querySelector("#saved-error");
const savedSort = document.querySelector("#saved-sort");
const saveStatementButton = document.querySelector("#save-statement");
const saveEarlierButton = document.querySelector("#save-earlier");
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
let savedStatements = [];
let comparePick = null;

const firebaseReady = (async () => {
  const appModule = await import("https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js");
  authApi = await import("https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js");
  firestoreApi = await import("https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js");
  const firebaseApp = appModule.initializeApp(firebaseConfig);
  auth = authApi.getAuth(firebaseApp);
  db = firestoreApi.getFirestore(firebaseApp);
  authApi.onAuthStateChanged(auth, async (user) => {
    if (user) await loadUserState(user);
    else clearUserState();
    renderAccount();
    await refreshSavedStatements();
  });
})().catch(() => {
  auth = null;
});

bridge.accountBridge.signedIn = () => currentUser !== null;
bridge.accountBridge.scheduleSave = () => {
  clearTimeout(bridge.accountBridge.timer);
  bridge.accountBridge.timer = setTimeout(() => {
    savePersonal().catch(() => {
      const note = document.querySelector("#account-save-error");
      if (!note) return;
      note.hidden = false;
      note.textContent = "Couldn't save those notes to the account. Try again in a moment.";
    });
  }, 250);
};

function friendlyAuthError(err) {
  const code = err && err.code;
  const map = {
    "auth/email-already-in-use": "An account with that email already exists.",
    "auth/invalid-email": "Enter a valid email address.",
    "auth/weak-password": "Password must be at least 6 characters.",
    "auth/wrong-password": "Incorrect email or password.",
    "auth/user-not-found": "Incorrect email or password.",
    "auth/invalid-credential": "Incorrect email or password.",
    "auth/too-many-requests": "Too many attempts — please wait a moment and try again.",
    "auth/operation-not-allowed": "Email sign-in isn't turned on for this project yet.",
    "auth/network-request-failed": "Couldn't reach the account service. Check the connection and try again.",
  };
  return map[code] || (err && err.message) || "Something went wrong. Please try again.";
}

function showModalError(message) {
  error.hidden = false;
  error.textContent = message;
}

async function loadUserState(user) {
  currentUser = user;
  const snap = await firestoreApi.getDoc(firestoreApi.doc(db, "users", user.uid));
  const data = snap.exists() ? snap.data() : null;
  if (!data || !Array.isArray(data.goals)) {
    await firestoreApi.setDoc(
      firestoreApi.doc(db, "users", user.uid),
      {
        ...bridge.readPersonal(),
        displayName: user.displayName || "",
        createdAt: new Date().toISOString(),
      },
      { merge: true },
    );
    return;
  }
  bridge.applyPersonal(data);
}

function clearUserState() {
  const wasSignedIn = currentUser !== null;
  currentUser = null;
  savedStatements = [];
  comparePick = null;
  if (wasSignedIn) bridge.reloadLocalPersonal();
}

async function savePersonal() {
  if (!currentUser || !db) return;
  const note = document.querySelector("#account-save-error");
  await firestoreApi.setDoc(firestoreApi.doc(db, "users", currentUser.uid), bridge.readPersonal(), { merge: true });
  if (note) note.hidden = true;
}

async function registerAccount(email, password, displayName) {
  const cred = await authApi.createUserWithEmailAndPassword(auth, email, password);
  await authApi.updateProfile(cred.user, { displayName });
  await firestoreApi.setDoc(firestoreApi.doc(db, "users", cred.user.uid), {
    ...bridge.readPersonal(),
    displayName,
    createdAt: new Date().toISOString(),
  });
}

function setModalMode(mode) {
  authMode = mode;
  const isRegister = mode === "register";
  title.textContent = isRegister ? "Create account" : "Sign in";
  description.textContent = isRegister ? registerCopy : signedInCopy;
  nameField.hidden = !isRegister;
  confirmButton.textContent = isRegister ? "Create account" : "Sign in";
  toggleButton.textContent = isRegister ? "Have an account?" : "Need an account?";
  passwordInput.autocomplete = isRegister ? "new-password" : "current-password";
  error.hidden = true;
}

function openModal(mode) {
  setModalMode(mode || "login");
  backdrop.classList.add("open");
  emailInput.value = "";
  passwordInput.value = "";
  nameInput.value = "";
  emailInput.focus();
}

function closeModal() {
  backdrop.classList.remove("open");
}

function renderAccount() {
  area.replaceChildren();
  if (currentUser) {
    const chip = document.createElement("span");
    chip.className = "signed-in-chip";
    chip.textContent = `@ ${currentUser.displayName || currentUser.email}`;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ghost";
    button.textContent = "Sign out";
    button.addEventListener("click", async () => {
      clearTimeout(bridge.accountBridge.timer);
      try {
        await savePersonal();
      } catch {
        // Sign-out still returns to the notes kept in this browser.
      }
      await authApi.signOut(auth);
    });
    const note = document.createElement("p");
    note.id = "account-save-error";
    note.className = "error account-save-error";
    note.hidden = true;
    area.append(chip, button, note);
    return;
  }

  const button = document.createElement("button");
  button.type = "button";
  button.className = "primary";
  button.textContent = "Sign in";
  button.addEventListener("click", () => openModal("login"));
  area.append(button);
}

function compareText(left, right) {
  return String(left || "").localeCompare(String(right || ""));
}

function savedSortValue() {
  return savedSorts[savedSort.value] ? savedSort.value : "saved-desc";
}

function sortedStatements() {
  const compare = savedSorts[savedSortValue()];
  return savedStatements.slice().sort(compare);
}

function formatStatementDate(iso) {
  if (!iso) return "No date";
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  return new Date(year, month - 1, day).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatSavedAt(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Saved";
  return `Saved ${date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
}

function statementSpan(item) {
  const start = formatStatementDate(item.startDate);
  const end = formatStatementDate(item.endDate);
  if (!item.startDate && !item.endDate) return "No dated transactions";
  return start === end ? start : `${start} – ${end}`;
}

function showSavedError(message) {
  savedError.hidden = false;
  savedError.textContent = message;
}

function showSavedStatus(message) {
  savedStatus.hidden = false;
  savedStatus.textContent = message;
}

function renderSavedList() {
  const signedIn = currentUser !== null;
  savedSection.hidden = !signedIn;
  if (!signedIn) return;
  savedSort.value = savedSortValue();
  const items = sortedStatements();
  savedEmpty.hidden = items.length > 0;
  savedList.hidden = items.length === 0;
  savedList.replaceChildren();
  for (const item of items) {
    const row = document.createElement("li");
    const name = document.createElement("p");
    name.className = "saved-name";
    name.textContent = item.fileName || "Statement";
    const meta = document.createElement("p");
    meta.className = "saved-meta";
    meta.textContent = `${statementSpan(item)} · ${money.format(Number(item.totalSpent) || 0)} spent`;
    const when = document.createElement("p");
    when.className = "saved-when";
    when.textContent = formatSavedAt(item.savedAt);
    const actions = document.createElement("div");
    actions.className = "saved-actions";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "text-btn";
    open.textContent = "Open";
    open.addEventListener("click", () => {
      const result = statementResult(item);
      if (!result) {
        showSavedError("That saved statement can't be opened.");
        return;
      }
      comparePick = null;
      savedStatus.hidden = true;
      bridge.openStatement(result);
      renderSavedList();
    });
    const compare = document.createElement("button");
    compare.type = "button";
    compare.className = "text-btn";
    const picked = comparePick === item.id;
    compare.textContent = picked ? "Cancel" : "Compare";
    compare.setAttribute("aria-pressed", picked ? "true" : "false");
    compare.addEventListener("click", () => pickForCompare(item));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "text-btn danger";
    remove.textContent = "Remove";
    remove.addEventListener("click", () => removeStatement(item));
    actions.append(open, compare, remove);
    if (picked) row.classList.add("picked");
    row.append(name, actions, meta, when);
    savedList.append(row);
  }
}

function statementResult(item) {
  if (!item || !item.result || !Array.isArray(item.result.transactions)) return null;
  return item.result;
}

function pickForCompare(item) {
  savedError.hidden = true;
  const result = statementResult(item);
  if (!result) {
    showSavedError("That saved statement can't be compared.");
    return;
  }
  if (comparePick === item.id) {
    comparePick = null;
    savedStatus.hidden = true;
    renderSavedList();
    return;
  }
  if (!comparePick) {
    if (savedStatements.filter((saved) => statementResult(saved)).length < 2) {
      showSavedError("Save another statement before comparing.");
      return;
    }
    comparePick = item.id;
    showSavedStatus(`Pick another saved statement to compare with ${item.fileName || "that statement"}.`);
    renderSavedList();
    return;
  }
  const first = savedStatements.find((saved) => saved.id === comparePick);
  const firstResult = statementResult(first);
  comparePick = null;
  if (!firstResult || !bridge.compareStatements(firstResult, result)) {
    showSavedError("Those saved statements can't be compared.");
    renderSavedList();
    return;
  }
  renderSavedList();
  showSavedStatus(`Comparing ${first.fileName || "the first statement"} with ${item.fileName || "the second"}.`);
}

async function refreshSavedStatements() {
  savedError.hidden = true;
  if (!currentUser || !db) {
    savedStatements = [];
    renderSavedList();
    return;
  }
  try {
    const snap = await firestoreApi.getDocs(
      firestoreApi.collection(db, "users", currentUser.uid, "statements"),
    );
    savedStatements = snap.docs.map((item) => ({ id: item.id, ...item.data() }));
    renderSavedList();
  } catch {
    showSavedError("Couldn't load the saved statements. Try again in a moment.");
    renderSavedList();
  }
}

async function saveStatement(role) {
  savedError.hidden = true;
  try {
    await firebaseReady;
  } catch {
    showSavedError("Couldn't reach the account service. Check the connection and try again.");
    return;
  }
  if (!currentUser) {
    openModal("login");
    return;
  }
  const snapshot = bridge.statementSnapshot(role);
  if (!snapshot) return;
  if (JSON.stringify(snapshot.result).length > 900000) {
    showSavedError("That statement is too large to save on the account.");
    return;
  }
  const button = role === "previous" ? saveEarlierButton : saveStatementButton;
  button.disabled = true;
  try {
    const id = crypto.randomUUID();
    await firestoreApi.setDoc(firestoreApi.doc(db, "users", currentUser.uid, "statements", id), {
      fileName: snapshot.fileName,
      savedAt: new Date().toISOString(),
      startDate: snapshot.startDate,
      endDate: snapshot.endDate,
      totalSpent: snapshot.totalSpent,
      totalReceived: snapshot.totalReceived,
      result: snapshot.result,
    });
    await refreshSavedStatements();
    showSavedStatus(`Saved ${snapshot.fileName}.`);
  } catch {
    showSavedError("Couldn't save that statement. Try again in a moment.");
  } finally {
    button.disabled = false;
  }
}

async function removeStatement(item) {
  if (!currentUser || !db) return;
  savedError.hidden = true;
  try {
    await firestoreApi.deleteDoc(firestoreApi.doc(db, "users", currentUser.uid, "statements", item.id));
    savedStatements = savedStatements.filter((saved) => saved.id !== item.id);
    if (comparePick === item.id) comparePick = null;
    renderSavedList();
    showSavedStatus(`Removed ${item.fileName || "that statement"}.`);
  } catch {
    showSavedError("Couldn't remove that statement. Try again in a moment.");
  }
}

const storedSort = localStorage.getItem(statementSortKey);
if (storedSort && savedSorts[storedSort]) savedSort.value = storedSort;
savedSort.addEventListener("change", () => {
  const value = savedSortValue();
  savedSort.value = value;
  localStorage.setItem(statementSortKey, value);
  renderSavedList();
});
saveStatementButton.addEventListener("click", () => saveStatement("current"));
saveEarlierButton.addEventListener("click", () => saveStatement("previous"));

renderAccount();
renderSavedList();

toggleButton.addEventListener("click", () => {
  setModalMode(authMode === "login" ? "register" : "login");
});

document.querySelector("#account-cancel").addEventListener("click", closeModal);
backdrop.addEventListener("click", (event) => {
  if (event.target === backdrop) closeModal();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && backdrop.classList.contains("open")) closeModal();
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = emailInput.value.trim();
  const password = passwordInput.value;
  const displayName = nameInput.value.trim();
  confirmButton.disabled = true;
  error.hidden = true;

  try {
    await firebaseReady;
    if (!auth || !db) throw new Error("Couldn't reach the account service. Check the connection and try again.");
    if (authMode === "register") {
      if (!displayName) throw new Error("Enter a display name.");
      await registerAccount(email, password, displayName);
    } else {
      await authApi.signInWithEmailAndPassword(auth, email, password);
    }
    closeModal();
  } catch (err) {
    showModalError(friendlyAuthError(err));
  } finally {
    confirmButton.disabled = false;
  }
});
