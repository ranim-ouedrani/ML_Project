"""
export_models.py — convertit les modèles Keras + prétraitements (.pkl) en un fichier JavaScript (js/models.js)
pour que l'application les exécute directement dans le navigateur (aucun serveur, aucun TensorFlow).

Usage :   pip install h5py joblib numpy "scikit-learn==1.6.1"
          python export_models.py
À relancer après chaque ré-entraînement (les .keras / .pkl sont lus tels quels).
"""
import json, re, zipfile, io, os, warnings
import numpy as np, h5py, joblib
warnings.filterwarnings("ignore")
ROOT = os.path.dirname(os.path.abspath(__file__))
MODELS = {   # nom → (fichier .keras, fichier .pkl)
    "trafic":   ("trafic_model/modele_trafic.keras", "trafic_model/preprocessing.pkl"),
    "total":    ("mlp_regularise_models/mlp_regularise_total.keras", "mlp_regularise_models/preprocessing_total.pkl"),
    "restante": ("mlp_regularise_models/mlp_regularise_restante.keras", "mlp_regularise_models/preprocessing_restante.pkl"),
    "gravite":  ("gravite_model/modele_gravite_ann.keras", "gravite_model/preprocesseur_gravite.pkl"),
}
r6 = lambda a: [float(f"{x:.6g}") for x in np.asarray(a, dtype=np.float64).ravel()]

def load_keras(path):
    """Lit un .keras (archive zip) sans TensorFlow : couches Dense + poids."""
    z = zipfile.ZipFile(path); cfg = json.loads(z.read("config.json"))
    dense = [l["config"] for l in cfg["config"]["layers"] if l["class_name"] == "Dense"]
    h = h5py.File(io.BytesIO(z.read("model.weights.h5")), "r")["layers"]
    names = sorted((k for k in h.keys() if k.startswith("dense")), key=lambda k: int(k.split("_")[1]) if "_" in k else 0)
    layers = []
    for c, n in zip(dense, names):
        W, b = h[n]["vars"]["0"][()], h[n]["vars"]["1"][()]
        layers.append({"in": W.shape[0], "out": W.shape[1], "act": c["activation"], "W": r6(W), "b": r6(b)})
    return layers                      # Dropout / régularisation L2 : sans effet à l'inférence

out = {}
for name, (kp, pp) in MODELS.items():
    layers = load_keras(os.path.join(ROOT, kp)); pre = joblib.load(os.path.join(ROOT, pp))
    m = {"layers": layers}
    if name == "gravite":                                   # ColumnTransformer : num (imputation + standardisation), bin, cat (One-Hot)
        tr = {t[0]: t for t in pre.transformers_}; num = tr["num"][1].named_steps["scaler"]; ohe = tr["cat"][1].named_steps["onehot"]
        m.update(numeric=list(tr["num"][2]), mean=r6(num.mean_), scale=r6(num.scale_), binary=list(tr["bin"][2]), cat_cols=list(tr["cat"][2]),
                 categories=[list(c) for c in ohe.categories_], classes=[1, 2, 3, 4])
        mp = os.path.join(ROOT, "gravite_model", "model_metrics.json"); ep = os.path.join(ROOT, "gravite_model", "exemples_classes.json")
        m["metrics"] = json.load(open(mp, encoding="utf-8")) if os.path.exists(mp) else {}
        m["examples"] = json.load(open(ep, encoding="utf-8")).get("exemples", {}) if os.path.exists(ep) else {}
    elif name == "trafic":
        sc, ohe = pre["scaler"], pre["ohe"]
        m.update(columns=pre["colonnes"], std_cols=pre["colonnes_a_standardiser"], mean=r6(sc.mean_), scale=r6(sc.scale_),
                 weather=list(ohe.categories_[0]), classes=[str(c) for c in pre["label_encoder"].classes_], regroupement=pre["regroupement"])
    elif name in ("total", "restante"):
        ct = pre["preprocesseur"]; num = ct.named_transformers_["numerique"]; cat = ct.named_transformers_["categoriel"]
        m.update(numeric=list(pre["numeric_features"]), mean=r6(num.mean_), scale=r6(num.scale_),
                 cat_cols=list(pre["categorical_features"]), categories=[list(c) for c in cat.categories_], target=pre["target"])
    n_in = len(m["columns"]) if name == "trafic" else len(m["numeric"]) + len(m.get("binary", [])) + sum(len(c) for c in m["categories"])
    assert layers[0]["in"] == n_in, name
    out[name] = m
    print(f"{name:9s} {layers[0]['in']:>3d} entrées → {[l['out'] for l in layers]}")

with open(os.path.join(ROOT, "js", "models.js"), "w", encoding="utf-8") as f:
    f.write("/* Généré par export_models.py — ne pas modifier à la main. */\nwindow.MODELS = " + json.dumps(out, ensure_ascii=False, separators=(",", ":")) + ";\n")
print("js/models.js écrit :", round(os.path.getsize(os.path.join(ROOT, "js", "models.js")) / 1024), "Ko")
