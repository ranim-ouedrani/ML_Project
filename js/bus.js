/* ============================================================================
   bus.js — messagerie entre comptes ouverts en même temps.
   • Même navigateur : BroadcastChannel (instantané, fonctionne aussi en ouvrant index.html directement).
   • Navigateurs ou appareils différents (ex. administrateur dans Brave, ambulancier dans Chrome ou sur un
     téléphone) : relais par le serveur local `python app.py` (interrogation toutes les 350 ms).
   Messages : { from, uid, topic, data, ts } — topics : snap, cmd, ack, presence.
   ========================================================================== */
const Bus = (() => {
  const me = Math.random().toString(36).slice(2, 8), subs = [], seen = new Set();
  let n = 0, since = -1, sn = 0, online = false;
  const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("route-intelligente") : null;

  function emit(m) {                                                   // dédoublonnage : un même message peut arriver par les deux canaux
    if (!m || m.from === me || seen.has(m.uid)) return;
    seen.add(m.uid); if (seen.size > 600) seen.delete(seen.values().next().value);
    subs.forEach(f => { try { f(m); } catch (e) { console.error(e); } });
  }
  if (bc) bc.onmessage = e => emit(e.data);

  function publish(topic, data) {
    const m = { from: me, uid: me + "-" + (++n), topic, data, ts: Date.now() };
    if (bc) bc.postMessage(m);
    if (online) fetch("/api/pub", { method: "POST", body: JSON.stringify(m) }).catch(() => { online = false; });
  }

  async function poll() {
    try {
      const j = await (await fetch("/api/sub?since=" + since + "&sn=" + sn, { cache: "no-store" })).json();
      online = true; since = j.last; sn = j.sn; (j.msgs || []).forEach(emit); if (j.snap) emit(j.snap);
    } catch (e) { online = false; }
    setTimeout(poll, online ? 350 : 4000);
  }
  if (/^https?:/.test(location.protocol)) poll();                      // relais serveur disponible seulement via http://

  return { me, publish, subscribe: f => subs.push(f), get online() { return online; } };
})();
