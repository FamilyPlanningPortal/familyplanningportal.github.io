import { sb, isConfigured, usernameToEmail, isUsernameEmail } from './supa.js';
import { state } from './store.js';
import { esc, toast, errMsg, must, modal } from './util.js';
import { loadRefs } from './refs.js';
import * as A from './admin.js';
import * as B from './barangay.js';

const app = document.getElementById('app');

const ADMIN_ROUTES = [
  ['dashboard', 'Dashboard', A.dashboard],
  ['inventory', 'Supply Inventory', A.inventory],
  ['distribute', 'Distribute to Barangay', A.distribute],
  ['reports', 'Barangay Reports', A.reports],
  ['commodity', 'Report by Commodity', A.byCommodity],
  ['accounts', 'Barangays & Accounts', A.accounts],
  ['settings', 'Settings', A.settings],
];
const BRGY_ROUTES = [
  ['home', 'Home', B.home],
  ['report', 'Monthly Report', B.report],
  ['stock', 'Stock Received', B.stock],
  ['history', 'Report History', B.history],
];

const CREDIT = '<div class="credit">Developed by <b>Ernie Jhun Tundaan</b><br>© 2026 Family Planning Portal</div>';
const LOGO = '<img class="logo" src="assets/logo.svg" alt="" width="40" height="40">';

function parseHash() {
  const [name, q] = location.hash.slice(1).split('?');
  return { name, params: Object.fromEntries(new URLSearchParams(q || '')) };
}

async function start() {
  if (!isConfigured) {
    app.innerHTML = `<div class="auth"><div class="auth-card">
      ${LOGO}<h1>Almost ready</h1>
      <p class="muted">Open <code>js/config.js</code> and paste your Supabase Project URL and anon key, then reload.</p>
    </div></div>`;
    return;
  }
  const { data } = await sb.auth.getSession();
  state.session = data.session;
  sb.auth.onAuthStateChange((_event, session) => {
    const was = state.session?.user?.id;
    state.session = session;
    if (was !== session?.user?.id) boot();
  });
  boot();
}

async function boot() {
  window.onhashchange = null;
  if (!state.session) return renderLogin();
  app.innerHTML = '<div class="center muted">Loading…</div>';
  try {
    const p = must(await sb.from('profiles').select('*, barangay:barangays(*)')
      .eq('id', state.session.user.id).maybeSingle());
    state.profile = p;
    if (!p || p.role === 'pending' || (p.role === 'barangay' && !p.barangay_id)) return renderPending();
    await loadRefs();
  } catch (e) {
    app.innerHTML = `<div class="auth"><div class="auth-card"><h1>Can't load the portal</h1>
      <p class="alert alert-bad">${esc(errMsg(e))}</p>
      <button class="btn" id="out">Sign out</button></div></div>`;
    app.querySelector('#out').onclick = () => sb.auth.signOut();
    return;
  }
  renderShell();
  window.onhashchange = route;
  route();
}

function renderLogin(mode = location.hash === '#signup' ? 'signup' : 'login') {
  const signup = mode === 'signup';
  app.innerHTML = `<div class="auth">
    <form class="auth-card" id="authForm">
      ${LOGO}
      <h1>Family Planning Portal</h1>
      <p class="muted">Babak Super Health Center</p>
      ${signup ? `
        <label class="field">Full name<input class="input" name="full_name" required autocomplete="name"></label>
        <label class="field">Email<input class="input" name="user" type="email" required autocomplete="email"></label>`
      : `<label class="field">Username<input class="input" name="user" required autocomplete="username" placeholder="BHS name (e.g. BHS San Antonio) or email"></label>`}
      <label class="field">Password<input class="input" name="password" type="password" required minlength="6" autocomplete="${signup ? 'new-password' : 'current-password'}"></label>
      <button class="btn btn-primary btn-block" type="submit">${signup ? 'Create Admin account' : 'Sign in'}</button>
      <p class="auth-switch">${signup ? '<a href="#" id="sw">Back to sign in</a>' : 'Forgot your password? Ask the Admin to reset it.'}</p>
    </form>
    ${CREDIT}
  </div>`;
  const sw = app.querySelector('#sw');
  if (sw) sw.onclick = (e) => { e.preventDefault(); history.replaceState(null, '', location.pathname); renderLogin('login'); };
  app.querySelector('#authForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      if (signup) {
        const { data, error } = await sb.auth.signUp({
          email: f.get('user'), password: f.get('password'),
          options: { data: { full_name: f.get('full_name') }, emailRedirectTo: location.origin + location.pathname },
        });
        if (error) throw error;
        if (!data.session) {
          toast('Account created. Check your email to confirm it, then sign in.');
          renderLogin('login');
        }
      } else {
        const { error } = await sb.auth.signInWithPassword({ email: usernameToEmail(f.get('user')), password: f.get('password') });
        if (error) throw new Error(error.message === 'Invalid login credentials' ? 'Wrong username or password.' : error.message);
      }
    } catch (err) {
      toast(errMsg(err), 'bad');
      btn.disabled = false;
    }
  };
}

function renderPending() {
  app.innerHTML = `<div class="auth"><div class="auth-card">
    ${LOGO}
    <h1>Waiting for approval</h1>
    <p class="muted">Your account is created. The Admin needs to assign it to your barangay before you can use the portal.</p>
    <div class="row gap"><button class="btn" id="re">Check again</button><button class="btn" id="out">Sign out</button></div>
  </div></div>`;
  app.querySelector('#re').onclick = () => boot();
  app.querySelector('#out').onclick = () => sb.auth.signOut();
}

const routes = () => (state.profile.role === 'admin' ? ADMIN_ROUTES : BRGY_ROUTES);

function renderShell() {
  const isAdmin = state.profile.role === 'admin';
  const sub = isAdmin ? state.settings.facility_name : (state.profile.barangay?.facility_name || '');
  app.innerHTML = `<div class="shell">
    <nav class="side" aria-label="Main">
      <div class="brand">${LOGO}<div><div class="brand-name">FP Portal</div><div class="brand-sub">${esc(sub)}</div></div></div>
      <div class="nav">${routes().map(([k, l]) => `<a href="#${k}" data-route="${k}">${esc(l)}</a>`).join('')}</div>
      <div class="me">
        <div class="me-name">${esc(state.profile.full_name || (isUsernameEmail(state.profile.email) ? '' : state.profile.email))}</div>
        <div class="me-role">${isAdmin ? 'Admin' : 'Barangay Level · ' + esc(state.profile.barangay?.name || '')}</div>
        <button class="btn-link" id="chpw">Change password</button> · <button class="btn-link" id="logout">Sign out</button>
      </div>
      ${CREDIT}
    </nav>
    <main id="view" class="main"></main>
  </div>`;
  app.querySelector('#logout').onclick = () => sb.auth.signOut();
  app.querySelector('#chpw').onclick = changePassword;
}

function changePassword() {
  const m = modal(`
    <form class="stack" id="cpf">
      <h2 class="modal-title">Change password</h2>
      <label class="field">New password<input class="input" name="pw" type="password" minlength="6" required autocomplete="new-password"></label>
      <label class="field">Type it again<input class="input" name="pw2" type="password" minlength="6" required autocomplete="new-password"></label>
      <div class="modal-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn btn-primary" type="submit">Save</button></div>
    </form>`);
  m.el.querySelector('#cpf').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    if (fd.pw !== fd.pw2) return toast('The two passwords are not the same.', 'bad');
    const { error } = await sb.auth.updateUser({ password: fd.pw });
    if (error) return toast(errMsg(error), 'bad');
    m.close();
    toast('Password changed.');
  };
}

async function route() {
  const { name, params } = parseHash();
  const list = routes();
  const r = list.find((x) => x[0] === name) || list[0];
  app.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === r[0]));
  const view = document.getElementById('view');
  view.innerHTML = '<div class="muted">Loading…</div>';
  try {
    await r[2](view, params);
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="alert alert-bad">Something went wrong: ${esc(errMsg(e))}</div>`;
  }
}

start();
