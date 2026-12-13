"""
app.py — serveur local (aucune dépendance) : python app.py [port]  →  http://localhost:8000

• Sert l'application (index.html) et relaie les messages entre comptes ouverts dans des navigateurs différents :
  administrateur dans Brave, ambulancier dans Chrome ou sur un téléphone du même réseau (adresse « Réseau » affichée ci-dessous).
• Sans serveur, l'application fonctionne aussi en ouvrant index.html, mais les comptes ne communiquent
  alors qu'entre onglets d'un même navigateur.
"""
import http.server, json, os, socket, socketserver, sys, threading, urllib.parse, webbrowser

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
os.chdir(os.path.dirname(os.path.abspath(__file__)))
STATE = {"seq": 0, "msgs": [], "snap": None, "snapn": 0}              # messages + dernier instantané de la simulation
LOCK = threading.Lock()

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")                  # toujours la dernière version des fichiers
        super().end_headers()

    def log_message(self, fmt, *args):                                 # on n'affiche pas les appels /api (trop fréquents)
        if "/api/" not in (args[0] if args else ""):
            super().log_message(fmt, *args)

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(body))); self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        if u.path == "/api/sub":
            q = urllib.parse.parse_qs(u.query); since = int(q.get("since", ["-1"])[0]); sn = int(q.get("sn", ["0"])[0])
            with LOCK:                                                 # since = -1 : première connexion, on ne rejoue pas l'historique
                msgs = [] if since < 0 else [m for m in STATE["msgs"] if m["id"] > since]
                out = {"last": STATE["seq"], "msgs": msgs, "sn": STATE["snapn"], "snap": STATE["snap"] if STATE["snapn"] > sn else None}
            return self._json(out)
        return super().do_GET()

    def do_POST(self):
        if self.path != "/api/pub":
            return self._json({"error": "introuvable"}, 404)
        try:
            m = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        except ValueError:
            return self._json({"error": "JSON invalide"}, 400)
        with LOCK:
            if m.get("topic") == "snap":
                STATE["snap"] = m; STATE["snapn"] += 1
            else:
                STATE["seq"] += 1; m["id"] = STATE["seq"]; STATE["msgs"].append(m); del STATE["msgs"][:-300]
        self._json({"ok": True})

def lan_ip():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1)); return s.getsockname()[0]
    except OSError:
        return None

socketserver.ThreadingTCPServer.allow_reuse_address = True
socketserver.ThreadingTCPServer.daemon_threads = True
with socketserver.ThreadingTCPServer(("", PORT), Handler) as httpd:
    print(f"Application : http://localhost:{PORT}")
    if lan_ip():
        print(f"Réseau      : http://{lan_ip()}:{PORT}   (autre appareil du même Wi-Fi)")
    print("Ctrl+C pour arrêter.")
    webbrowser.open(f"http://localhost:{PORT}")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nArrêt.")
