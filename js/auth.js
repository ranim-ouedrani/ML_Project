/* ============================================================================
   auth.js — authentification : connexion, création de compte, choix du type d'utilisateur.
   Application 100 % front-end : les comptes sont gardés dans le navigateur (localStorage), mots de passe
   hachés (SHA-256 + sel). C'est adapté à une démonstration ; une vraie sécurité demande un serveur.
   ========================================================================== */
(() => {
  const $ = id => document.getElementById(id), KEY = "route_users", SES = "route_session";
  const ADMIN_CODE = "ROUTE2026";                       // code requis pour créer un compte administrateur
  const LABEL = { admin: "Administrateur", user: "Usager", amb: "Ambulancier" };
  let mode = "login", role = "admin", mem = null, fails = 0, lockUntil = 0;

  const ls = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
               set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* stockage indisponible */ } },
               del: k => { try { localStorage.removeItem(k); } catch (e) { /* idem */ } } };
  const ses = { get: () => { try { return sessionStorage.getItem(SES); } catch (e) { return null; } },        // session propre à chaque onglet :
                set: v => { try { sessionStorage.setItem(SES, v); } catch (e) { /* indisponible */ } },             // deux comptes peuvent être ouverts en même temps
                del: () => { try { sessionStorage.removeItem(SES); } catch (e) { /* idem */ } } };
  const users = () => { if (mem) return mem; try { mem = JSON.parse(ls.get(KEY)); } catch (e) { mem = null; } return mem; };
  const save = u => { mem = u; ls.set(KEY, JSON.stringify(u)); };

  async function hash(salt, pw) {
    const s = salt + ":" + pw;
    try { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join(""); }
    catch (e) { let h = 5381; for (const c of s) h = ((h << 5) + h + c.charCodeAt(0)) | 0; return "f" + (h >>> 0).toString(16); }   // repli si SubtleCrypto est absent
  }
  const mk = async (name, pw, r) => { const salt = Math.random().toString(36).slice(2); return { name, role: r, salt, hash: await hash(salt, pw) }; };
  async function seed() {                               // comptes de démonstration (premier lancement)
    if (!users()) save([await mk("admin", "admin123", "admin"), await mk("usager", "usager123", "user"), await mk("ambulance", "amb123", "amb")]);
  }

  const err = m => { $("auErr").textContent = m; };
  function setMode(m) {
    mode = m; err("");
    document.querySelectorAll("#authMode button").forEach(b => b.classList.toggle("on", b.dataset.m === m));
    $("rowPass2").hidden = m !== "register"; $("rowCode").hidden = m !== "register" || role !== "admin";
    $("auSubmit").textContent = m === "login" ? "Se connecter" : "Créer le compte"; $("auDemo").hidden = m !== "login";
    $("auPass").autocomplete = m === "login" ? "current-password" : "new-password";
  }
  function setRolePick(r) {
    role = r; document.querySelectorAll("#rolePick button").forEach(b => b.classList.toggle("on", b.dataset.role === r));
    $("rowCode").hidden = mode !== "register" || r !== "admin"; err("");
  }
  function open(u) {
    ses.set(u.name); Roles.setRole(u.role); $("roleBadge").textContent = u.name + " · " + LABEL[u.role];
    $("authForm").reset(); err(""); fails = 0;
  }

  $("authMode").onclick = e => { const b = e.target.closest("button"); if (b) setMode(b.dataset.m); };
  $("rolePick").onclick = e => { const b = e.target.closest("button"); if (b) setRolePick(b.dataset.role); };
  $("switchRole").onclick = () => { ses.del(); Roles.setRole(null); };      // « Se déconnecter »

  $("authForm").onsubmit = async e => {
    e.preventDefault(); err("");
    const name = $("auUser").value.trim(), pw = $("auPass").value, list = users();
    if (Date.now() < lockUntil) return err("Trop d’essais. Réessayez dans " + Math.ceil((lockUntil - Date.now()) / 1000) + " s.");
    if (!name || !pw) return err("Renseignez le nom d’utilisateur et le mot de passe.");
    if (mode === "register") {
      if (name.length < 3) return err("Nom d’utilisateur : 3 caractères minimum.");
      if (pw.length < 6) return err("Mot de passe : 6 caractères minimum.");
      if (pw !== $("auPass2").value) return err("Les deux mots de passe sont différents.");
      if (list.some(u => u.name.toLowerCase() === name.toLowerCase())) return err("Ce nom d’utilisateur existe déjà.");
      if (role === "admin" && $("auCode").value !== ADMIN_CODE) return err("Code administrateur incorrect.");
      const u = await mk(name, pw, role); save([...list, u]); return open(u);
    }
    const u = list.find(x => x.name.toLowerCase() === name.toLowerCase());
    if (!u || u.hash !== await hash(u.salt, pw)) {
      if (++fails >= 5) { lockUntil = Date.now() + 30000; fails = 0; }
      return err("Nom d’utilisateur ou mot de passe incorrect.");
    }
    if (u.role !== role) return err("Ce compte est de type « " + LABEL[u.role] + " ». Choisissez ce type ci-dessus.");
    open(u);
  };

  seed().then(() => {                                   // reprise de session
    const u = (users() || []).find(x => x.name === ses.get());
    if (u) open(u); else Roles.setRole(null);
  });
  setMode("login"); setRolePick("admin");
})();
