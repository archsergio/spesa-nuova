/* Primo avvio: copia archivio e foto dalla vecchia app (stesso sito e stesso browser). La vecchia non viene modificata. */
(function () {
try {
if (localStorage.getItem("spesa_nuova_copiato")) return;
const pairs = ["archive_v3", "pantry_v1", "custom_fresh_v1", "genre_v1", "last_store_v1"];
for (const k of pairs) {
const old = localStorage.getItem("spesa_consapevole_" + k);
const cur = localStorage.getItem("spesa_nuova_" + k);
if (old !== null && (cur === null || cur === "[]")) localStorage.setItem("spesa_nuova_" + k, old);
}
const open = name => new Promise((ok, no) => {
const q = indexedDB.open(name, 1);
q.onupgradeneeded = () => { if (!q.result.objectStoreNames.contains("photos")) q.result.createObjectStore("photos"); };
q.onsuccess = () => ok(q.result);
q.onerror = () => no(q.error);
});
(async () => {
const from = await open("spesa_consapevole_photos_v1");
const to = await open("spesa_nuova_photos_v1");
const rows = await new Promise(ok => {
const out = [];
from.transaction("photos").objectStore("photos").openCursor().onsuccess = e => {
const c = e.target.result;
if (!c) return ok(out);
out.push([c.key, c.value]);
c.continue();
};
});
const tx = to.transaction("photos", "readwrite");
const store = tx.objectStore("photos");
for (const [key, value] of rows) store.keyPath ? store.put(value) : store.put(value, key);
tx.oncomplete = () => {
localStorage.setItem("spesa_nuova_copiato", "1");
if (rows.length) location.reload();
};
})().catch(e => console.warn(e));
} catch (e) { alert("Copia automatica non riuscita: usa Importa backup JSON."); }
})();
const $ = id => document.getElementById(id);
const STORAGE_KEY = "spesa_nuova_archive_v3";
const LEGACY_STORAGE_KEYS = ["spesa_nuova_archive_v2", "spesa_nuova_archive_v1", "spesa_nuova_archive"];
const LAST_STORE_KEY = "spesa_nuova_last_store_v1";
const PANTRY_KEY = "spesa_nuova_pantry_v1";

/* === IndexedDB storage per le foto personalizzate (risolve il limite di ~5 MB di localStorage) === */
const PHOTO_DB_NAME = "spesa_nuova_photos_v1";
const PHOTO_STORE_NAME = "photos";
const photoCache = new Map();
let photoDbPromise = null;

function openPhotoDB() {
  if (photoDbPromise) return photoDbPromise;
  photoDbPromise = new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) { reject(new Error("IndexedDB non disponibile")); return; }
    const req = indexedDB.open(PHOTO_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PHOTO_STORE_NAME)) {
        db.createObjectStore(PHOTO_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return photoDbPromise;
}

async function idbPutPhoto(key, dataUrl) {
  if (!key) return;
  if (dataUrl) photoCache.set(String(key), dataUrl);
  else photoCache.delete(String(key));
  try {
    const db = await openPhotoDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(PHOTO_STORE_NAME, "readwrite");
      const store = tx.objectStore(PHOTO_STORE_NAME);
      const req = dataUrl ? store.put(dataUrl, String(key)) : store.delete(String(key));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn("IDB putPhoto error:", e);
  }
}

async function idbGetPhoto(key) {
  if (!key) return "";
  const k = String(key);
  if (photoCache.has(k)) return photoCache.get(k);
  try {
    const db = await openPhotoDB();
    const val = await new Promise((resolve) => {
      const tx = db.transaction(PHOTO_STORE_NAME, "readonly");
      const req = tx.objectStore(PHOTO_STORE_NAME).get(k);
      req.onsuccess = () => resolve(req.result || "");
      req.onerror = () => resolve("");
    });
    if (val) photoCache.set(k, val);
    return val;
  } catch (e) {
    return "";
  }
}

async function idbLoadAllPhotos() {
  try {
    const db = await openPhotoDB();
    await new Promise((resolve) => {
      const tx = db.transaction(PHOTO_STORE_NAME, "readonly");
      const store = tx.objectStore(PHOTO_STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (cur) {
          if (cur.value) photoCache.set(String(cur.key), cur.value);
          cur.continue();
        } else {
          resolve();
        }
      };
      req.onerror = () => resolve();
    });
  } catch (e) {}
}

async function migrateBase64PhotosToIDB() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return;
    let changed = false;
    for (const item of list) {
      if (!item || !item.id) continue;
      const key = String(item.id);
      const inlineImg = (typeof item.customImg === "string" && item.customImg.startsWith("data:image/"))
        ? item.customImg
        : ((typeof item.img === "string" && item.img.startsWith("data:image/")) ? item.img : "");
      if (inlineImg) {
        await idbPutPhoto(key, inlineImg);
        item.customImg = null;
        item.hasIdbPhoto = true;
        if (typeof item.img === "string" && item.img.startsWith("data:image/")) item.img = "";
        if (item.raw && typeof item.raw._customImg === "string") delete item.raw._customImg;
        changed = true;
      } else if (item.hasIdbPhoto) {
        await idbGetPhoto(key);
      }
    }
    if (changed) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    }
  } catch (e) {
    console.warn("migrateBase64PhotosToIDB error:", e);
  }
}


const SECTION_ORDER = [
  "Frutta e Verdura",
  "Pasta, pane e derivati",
  "Legumi",
  "Carne e Salumi",
  "Pesce e prodotti ittici",
  "Latticini, Formaggi e uova",
  "Alternative vegetali",
  "Frutta secca",
  "Condimenti, Oli e Spezie",
  "Dolci, Snack e Colazione",
  "Bevande",
  "Conserve e Piatti pronti",
  "Altro"
];

const PANTRY_ESSENTIALS = [
  { id: "p_pesce_azzurro", area: "1. Dispensa a lunga conservazione", name: "Pesce azzurro e ittici: sgombro, tonno al naturale, sardine, alici, merluzzo, nasello, salmone, gamberi", note: "Basi proteiche per ricette rapide di pranzo o cena, con Omega-3 utili per il fegato." },
  { id: "p_legumi_vetro", area: "1. Dispensa a lunga conservazione", name: "Legumi già cotti o secchi: ceci, lenticchie, fagioli cannellini, borlotti, piselli", note: "Aggiungono fibre e proteine per moderare il picco glicemico nei piatti unici." },
  { id: "p_semi_frutta_secca", area: "1. Dispensa a lunga conservazione", name: "Semi oleosi e frutta secca al naturale (non salata): noci, mandorle, nocciole, semi di chia, lino o zucca", note: "Ideali su yogurt, avena o insalate per aumentare sazietà e grassi insaturi." },
  { id: "p_cereali_integrali", area: "1. Dispensa a lunga conservazione", name: "Pasta (inclusa integrale o di legumi), riso Basmati/Venere, pane di segale, farina integrale/avena, fiocchi d'avena", note: "Porzioni misurate e preferenza per integrali e legumi." },
  { id: "p_conserve_dispensa", area: "1. Dispensa a lunga conservazione", name: "Conserve e condimenti: passata e polpa di pomodoro, concentrato, sughi/pesto, olive, carciofi, melanzane, olio EVO, aceto, limone, cacao amaro, cannella, curcuma, erbe aromatiche", note: "Ingredienti base di dispensa per insaporire e preparare le ricette." },
  { id: "f_verdure_barriera", area: "2. Frigorifero (spesa fresca)", name: "Verdure fresche: finocchi, radicchio, rucola, lattuga, zucchine, broccoli, cavolfiori, carote, pomodorini, spinaci", note: "Le fibre delle verdure aiutano a contenere la risposta glicemica." },
  { id: "f_latticini_uova", area: "2. Frigorifero (spesa fresca)", name: "Latticini e uova: latte, bevanda vegetale senza zuccheri, yogurt bianco/greco senza zuccheri, kefir, ricotta, fiocchi di latte, stracchino/mozzarella, uova", note: "Basi proteiche per colazioni, spuntini o secondi piatti." }
];

const METABOLIC_RECIPES = [
  // COLAZIONE (1 persona)
  { id: "c_01", title: "Yogurt greco 0% con cacao amaro e noci", meal: "colazione", portion: "1 persona", minutes: 5, ingredients: "150 g yogurt greco bianco 0% grassi, 1 cucchiaino cacao amaro, 2 gherigli di noce (10 g), cannella.", steps: "Mescola yogurt, cacao e cannella; unisci le noci tritate.", metabolicNote: "Carico glicemico basso, proteine sazianti, zero zuccheri aggiunti." },
  { id: "c_02", title: "Porridge d'avena integrale con mandorle", meal: "colazione", portion: "1 persona", minutes: 8, ingredients: "35 g fiocchi d'avena integrale, 150 ml bevanda vegetale senza zuccheri, 6 mandorle (10 g), cannella.", steps: "Cuoci avena e bevanda a fuoco dolce per 5-6 min; completa con mandorle.", metabolicNote: "Beta-glucani utili per glicemia post-prandiale e colesterolo." },
  { id: "c_03", title: "Uova strapazzate con pomodorini e segale", meal: "colazione", portion: "1 persona", minutes: 7, ingredients: "2 uova, 80 g pomodorini, 1 fetta pane di segale (25 g), 1 cucchiaino olio EVO (5 g).", steps: "Rosola pomodorini con poco olio, aggiungi le uova e strapazza dolcemente.", metabolicNote: "Colazione proteica a basso impatto su insulina e steatosi." },

  // PRANZO (1 persona)
  { id: "p_01", title: "Cous cous di verdure e ceci (porzione singola)", meal: "pranzo", portion: "1 persona", minutes: 12, ingredients: "40 g cous cous integrale, 90 g ceci cotti sciacquati, 150 g zucchine e carote a cubetti, 1 cucchiaio olio EVO (10 g), limone.", steps: "Cuoci le verdure con poco olio, idrata il cous cous con acqua calda e unisci ceci e limone.", metabolicNote: "Fibra e legumi riducono il picco glicemico; porzione calibrata per fegato grasso." },
  { id: "p_02", title: "Insalata di pollo, rucola e avocado", meal: "pranzo", portion: "1 persona", minutes: 12, ingredients: "120 g petto di pollo grigliato a cubetti, 120 g rucola e lattuga, 40 g avocado, 1 cucchiaio olio EVO (10 g), limone.", steps: "Unisci verdure, pollo e avocado; condisci con olio EVO e succo di limone.", metabolicNote: "Pasto completo magro, ricco di fibre e grassi monoinsaturi." },
  { id: "p_03", title: "Straccetti di pollo ai broccoli e curcuma", meal: "pranzo", portion: "1 persona", minutes: 15, ingredients: "130 g straccetti di pollo, 200 g cimette di broccoli, 1 cucchiaio olio EVO (10 g), curcuma, pepe nero.", steps: "Cuoci i broccoli al vapore, salta il pollo con curcuma e poco olio e unisci i broccoli.", metabolicNote: "Ottimo profilo epatico: crucifere, curcuma e quota proteica magra." },

  // CENA (1 persona)
  { id: "s_01", title: "Merluzzo al cartoccio con contorno delicato", meal: "cena", portion: "1 persona", minutes: 18, ingredients: "160 g filetto di merluzzo, 200 g contorno delicato (misto verdure), 1 cucchiaio olio EVO (10 g), erbe.", steps: "Adagia pesce e verdure su carta forno, condisci con olio ed erbe e cuoci a 180 °C.", metabolicNote: "Cena leggera a basso carico lipidico, ideale per steatosi epatica." },
  { id: "s_02", title: "Vellutata di finocchi e porri con tofu", meal: "cena", portion: "1 persona", minutes: 20, ingredients: "220 g finocchi e porri, 90 g tofu al naturale a cubetti, 1 cucchiaio olio EVO (10 g).", steps: "Stufa le verdure, frulla e completa con il tofu rosolato a parte.", metabolicNote: "Saziante, a basso indice glicemico e delicata sul fegato." },

  // TORTE SALATE (1 persona)
  { id: "t_01", title: "Torta salata integrale spinaci e ricotta magra", meal: "torte_salate", portion: "1 persona", minutes: 28, ingredients: "60 g pasta sfoglia o brisée integrale, 180 g spinaci strizzati, 90 g ricotta vaccina magra, 1 uovo piccolo, noce moscata.", steps: "Mescola spinaci, ricotta, uovo e noce moscata, versa sulla base e cuoci a 180 °C per 22-25 min.", metabolicNote: "Porzione singola con fibre e proteine per limitare il carico glicemico." },
  { id: "t_02", title: "Tortino salato di zucchine e farina di ceci", meal: "torte_salate", portion: "1 persona", minutes: 25, ingredients: "180 g zucchine grattugiate, 45 g farina di ceci, 100 ml acqua, 1 cucchiaino olio EVO (5 g), rosmarino.", steps: "Pastella farina di ceci e acqua, unisci zucchine e rosmarino e cuoci in stampino monodose.", metabolicNote: "Senza farine raffinate, alto potere saziante e indice glicemico contenuto." },

  // HUMMUS (1 persona)
  { id: "h_01", title: "Hummus classico di ceci con verdure crude", meal: "hummus", portion: "1 persona", minutes: 8, ingredients: "110 g ceci lessati sciacquati, 10 g tahina, succo di limone, aglio, 150 g di verdure a bastoncini (carote, sedano, finocchi).", steps: "Frulla ceci, tahina, limone e poca acqua fino a crema; servi con crudités.", metabolicNote: "Grassi buoni e fibre riducono l'impatto glicemico rispetto al pane bianco." },
  { id: "h_02", title: "Hummus di zucca e ceci arrostiti", meal: "hummus", portion: "1 persona", minutes: 12, ingredients: "90 g ceci cotti, 80 g polpa di zucca cotta, 8 g tahina, cumino, limone.", steps: "Frulla zucca, ceci e tahina con cumino e limone fino a consistenza liscia.", metabolicNote: "Dolcezza naturale senza zuccheri aggiunti, ricco di carotenoidi e fibre." },

  // INSALATA DI POLLO (1 persona)
  { id: "i_01", title: "Insalata di pollo mediterranea con pomodori e olive", meal: "insalata_pollo", portion: "1 persona", minutes: 12, ingredients: "120 g petto di pollo cotto, 100 g pomodorini, 60 g lattuga, 4 olive taggiasche, 1 cucchiaio olio EVO (10 g), origano.", steps: "Taglia pollo e pomodori, unisci lattuga e olive e condisci con olio EVO e origano.", metabolicNote: "Pasto bilanciato a basso carico glicemico e grassi controllati." },
  { id: "i_02", title: "Insalata di pollo, finocchi e arancia amara/limone", meal: "insalata_pollo", portion: "1 persona", minutes: 12, ingredients: "120 g pollo alla piastra, 140 g finocchi affettati, 1 cucchiaio olio EVO (10 g), succo di limone.", steps: "Amalgama pollo a straccetti, finocchi sottili, olio EVO e limone.", metabolicNote: "Fresco e digeribile, ideale per contenere trigliceridi e steatosi." },

  // PIZZA (1 persona)
  { id: "z_01", title: "Pizza monodose integrale margherita leggera", meal: "pizza", portion: "1 persona", minutes: 18, ingredients: "90 g impasto integrale (o base integrale sottile), 80 g passata di pomodoro, 60 g mozzarella light ben sgocciolata, 1 cucchiaino olio EVO (5 g).", steps: "Stendi la base, condisci con pomodoro e mozzarella, inforna al massimo calore per 12-15 min e aggiungi l'olio a fine cottura.", metabolicNote: "Porzione singola integrale: abbinala a un'insalata verde iniziale per frenare la glicemia." },
  { id: "z_02", title: "Pizza di cavolfiore e farina d'avena con verdure", meal: "pizza", portion: "1 persona", minutes: 24, ingredients: "150 g cavolfiore tritato e strizzato, 30 g farina d'avena, 1 albume, 70 g pomodorini, 50 g fiordilatte light.", steps: "Forma un disco sottile con cavolfiore, avena e albume, pre-cuoci 12 min, farcisci e completa in forno.", metabolicNote: "Riduce nettamente i carboidrati netti rispetto a una pizza tradizionale." },

  // COUS COUS DI VERDURE (1 persona)
  { id: "v_01", title: "Cous cous integrale con peperoni, zucchine e menta", meal: "cous_cous_verdure", portion: "1 persona", minutes: 14, ingredients: "45 g cous cous integrale, 180 g peperoni e zucchine a cubetti, 1 cucchiaio olio EVO (10 g), menta fresca.", steps: "Salta le verdure con poco olio, unisci il cous cous sgranato con acqua calda e profuma con menta.", metabolicNote: "Porzione singola con fibre vegetali; per il piatto unico aggiungi 90 g di ceci o pesce." },
  { id: "v_02", title: "Cous cous di cavolfiore (low-carb) con melanzane", meal: "cous_cous_verdure", portion: "1 persona", minutes: 15, ingredients: "180 g cavolfiore grattugiato a chicchi, 120 g melanzane a cubetti, 1 cucchiaio olio EVO (10 g), prezzemolo.", steps: "Rosola melanzane e cavolfiore in padella antiaderente con olio EVO e prezzemolo.", metabolicNote: "Alternativa a bassissimo impatto glicemico, ottima per fegato grasso." },

  // STRACCETTI DI POLLO (1 persona)
  { id: "r_01", title: "Straccetti di pollo al limone e zucchine", meal: "straccetti_pollo", portion: "1 persona", minutes: 14, ingredients: "130 g straccetti di pollo, 180 g zucchine a rondelle, 1 cucchiaio olio EVO (10 g), scorza e succo di limone.", steps: "Cuoci le zucchine, rosola gli straccetti a fiamma vivace e sfuma con limone.", metabolicNote: "Ricco di proteine magre, pochi grassi saturi e zero zuccheri aggiunti." },
  { id: "r_02", title: "Straccetti di pollo con funghi e rosmarino", meal: "straccetti_pollo", portion: "1 persona", minutes: 15, ingredients: "130 g straccetti di pollo, 160 g funghi champignon, 1 cucchiaio olio EVO (10 g), rosmarino, aglio.", steps: "Trifola i funghi, aggiungi gli straccetti e il rosmarino fino a doratura.", metabolicNote: "Sapore pieno senza panne o creme pesanti, adatto al controllo metabolico." },

  // DOLCI (1 persona)
  { id: "d_01", title: "Coppetta di yogurt greco, cacao amaro e lamponi", meal: "dolci", portion: "1 persona", minutes: 5, ingredients: "150 g yogurt greco 0%, 60 g lamponi freschi, 1 cucchiaino cacao amaro, cannella.", steps: "Alterna yogurt, cacao e lamponi in una coppetta monodose.", metabolicNote: "Dolce a bassissimo carico glicemico e senza zuccheri raffinati." },
  { id: "d_02", title: "Mela cotta alla cannella con granella di nocciole", meal: "dolci", portion: "1 persona", minutes: 15, ingredients: "1 mela media (150 g), cannella, 1 cucchiaino nocciole tritate (5 g).", steps: "Cuoci la mela a spicchi in forno o microonde con cannella e spolvera con nocciole.", metabolicNote: "Pectina e fibre rallentano l'assorbimento degli zuccheri naturali della frutta." }
]

let stream = null, timer = null, detector = null;
let currentProduct = null;
let currentEntryId = null;
let selectedIds = new Set();
let isStartingScan = false;
let pantryFilter = "all";
let recipeMealFilter = "colazione";
let archiveSortMode = "genre";
let manualSaveFeedback = "";

if ("serviceWorker" in navigator) {
  addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

const TABS = [
  ["tabScan", "viewScan"],
  ["tabArchive", "viewArchive"],
  ["tabRank", "viewRank"],
  ["tabAlt", "viewAlt"],
  ["tabPantry", "viewPantry"],
  ["tabRecipes", "viewRecipes"]
];

function resolveGenre(p) {
  if (p && (p._freshReference || String(p.code || "").startsWith("FRESH_"))) {
    return p.genre || (Array.isArray(p.categories_tags) && p.categories_tags[0]) || "Frutta e Verdura";
  }
  return typeof detectProductGenre === "function" ? detectProductGenre(p) : "Altro";
}

function resolveSubtype(p) {
  return typeof detectProductSubtype === "function" ? detectProductSubtype(p) : "generic";
}

function resolveSubGenreRank(genre, p) {
  return typeof getSubGenreRank === "function" ? getSubGenreRank(genre, p) : 50;
}

function ensureExtraTabsAndViews() {
  const tabAlt = $("tabAlt");
  const tabBar = tabAlt?.parentElement;
  const viewAlt = $("viewAlt");
  const container = viewAlt?.parentElement;

  if (tabBar && !$("tabPantry")) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "tabPantry";
    btn.className = tabAlt.className.replace(/\bactive\b/g, "").trim();
    btn.textContent = "Dispensa";
    tabBar.appendChild(btn);
  }
  if (tabBar && !$("tabRecipes")) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "tabRecipes";
    btn.className = tabAlt.className.replace(/\bactive\b/g, "").trim();
    btn.textContent = "Ricette";
    tabBar.appendChild(btn);
  }
  if (container && !$("viewPantry")) {
    const sec = document.createElement("section");
    sec.id = "viewPantry";
    sec.className = "hidden";
    sec.innerHTML = `
      <div class="card">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px">
          <div>
            <h2 style="margin:0">Dispensa Base</h2>
            <div id="pantrySummary" class="muted" style="margin-top:2px"></div>
          </div>
          <button type="button" id="resetPantryBtn" class="secondary" style="padding:6px 10px;font-size:0.85rem">Azzera spunte</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px">
          <button type="button" class="secondary pantry-filter active" data-pfilter="all" style="padding:6px 10px;font-size:0.85rem">Tutti</button>
          <button type="button" class="secondary pantry-filter" data-pfilter="missing" style="padding:6px 10px;font-size:0.85rem">Da comprare</button>
          <button type="button" class="secondary pantry-filter" data-pfilter="stocked" style="padding:6px 10px;font-size:0.85rem">In casa</button>
        </div>
        <div id="pantryList"></div>
      </div>`;
    container.appendChild(sec);
  }
  if (container && !$("viewRecipes")) {
    const sec = document.createElement("section");
    sec.id = "viewRecipes";
    sec.className = "hidden";
    sec.innerHTML = `
      <div class="card">
        <div style="margin-bottom:10px">
          <h2 style="margin:0">Ricette · Diabete Tipo 2 &amp; Fegato Grasso</h2>
          <div class="muted" style="margin-top:3px;line-height:1.4">
            Porzioni calibrate per 1 persona, pensate per diabete mellito e fegato grasso.
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px">
          <button type="button" class="secondary recipe-meal-filter active" data-rmeal="colazione" style="padding:6px 10px;font-size:0.85rem">Colazione</button>
          <button type="button" class="secondary recipe-meal-filter" data-rmeal="pranzo" style="padding:6px 10px;font-size:0.85rem">Pranzo</button>
          <button type="button" class="secondary recipe-meal-filter" data-rmeal="cena" style="padding:6px 10px;font-size:0.85rem">Cena</button>
          <button type="button" class="secondary recipe-meal-filter" data-rmeal="torte_salate" style="padding:6px 10px;font-size:0.85rem">Torte salate</button>
          <button type="button" class="secondary recipe-meal-filter" data-rmeal="hummus" style="padding:6px 10px;font-size:0.85rem">Hummus</button>
          <button type="button" class="secondary recipe-meal-filter" data-rmeal="insalata_pollo" style="padding:6px 10px;font-size:0.85rem">Insalata di pollo</button>
          <button type="button" class="secondary recipe-meal-filter" data-rmeal="pizza" style="padding:6px 10px;font-size:0.85rem">Pizza</button>
          <button type="button" class="secondary recipe-meal-filter" data-rmeal="cous_cous_verdure" style="padding:6px 10px;font-size:0.85rem">Cous cous di verdure</button>
          <button type="button" class="secondary recipe-meal-filter" data-rmeal="straccetti_pollo" style="padding:6px 10px;font-size:0.85rem">Straccetti di pollo</button>
          <button type="button" class="secondary recipe-meal-filter" data-rmeal="dolci" style="padding:6px 10px;font-size:0.85rem">Dolci</button>
        </div>
        <div id="recipesList"></div>
      </div>`;
    container.appendChild(sec);
  }

  if ($("resetPantryBtn") && !$("resetPantryBtn").dataset.bound) {
    $("resetPantryBtn").dataset.bound = "1";
    $("resetPantryBtn").onclick = () => {
      if (confirm("Vuoi togliere tutte le spunte dalla Dispensa base?")) {
        savePantryChecked(new Set());
        renderPantry();
      }
    };
  }
  document.querySelectorAll(".pantry-filter").forEach(btn => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = "1";
    btn.onclick = () => {
      pantryFilter = btn.dataset.pfilter || "all";
      renderPantry();
    };
  });
  document.querySelectorAll(".recipe-meal-filter").forEach(btn => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = "1";
    btn.onclick = () => {
      recipeMealFilter = btn.dataset.rmeal || "colazione";
      renderRecipes();
    };
  });
}

function renderRecipes() {
  ensureExtraTabsAndViews();
  const listEl = $("recipesList");
  if (!listEl) return;
  const items = METABOLIC_RECIPES.filter(r => r.meal === recipeMealFilter);
  document.querySelectorAll(".recipe-meal-filter").forEach(b => {
    b.classList.toggle("active", b.dataset.rmeal === recipeMealFilter);
  });
  listEl.innerHTML = items.map(r => `
    <div class="traffic-card" style="margin-bottom:10px;border-left:4px solid #0d9488">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px">
        <div class="traffic-heading">${esc(r.title)}</div>
        <span class="badge green">${esc(r.portion || "1 persona")} · ${r.minutes} min</span>
      </div>
      <p style="margin:6px 0 4px"><b>Ingredienti:</b> ${esc(r.ingredients)}</p>
      <p style="margin:4px 0"><b>Preparazione:</b> ${esc(r.steps)}</p>
      <div class="muted" style="margin-top:4px;font-size:0.86rem">${esc(r.metabolicNote)}</div>
    </div>`).join("");
}

function getPantryChecked() {
  try {
    const raw = localStorage.getItem(PANTRY_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch (e) {
    return new Set();
  }
}

function savePantryChecked(setObj) {
  try { localStorage.setItem(PANTRY_KEY, JSON.stringify(Array.from(setObj))); } catch (e) {}
}

function renderPantry() {
  ensureExtraTabsAndViews();
  const listEl = $("pantryList");
  const summaryEl = $("pantrySummary");
  if (!listEl) return;
  const checkedSet = getPantryChecked();
  const totalCount = PANTRY_ESSENTIALS.length;
  const stockedCount = PANTRY_ESSENTIALS.filter(item => checkedSet.has(item.id)).length;
  if (summaryEl) {
    summaryEl.textContent = `In casa: ${stockedCount}/${totalCount} · Da comprare: ${totalCount - stockedCount}`;
  }
  const filtered = PANTRY_ESSENTIALS.filter(item => {
    const isStocked = checkedSet.has(item.id);
    if (pantryFilter === "missing") return !isStocked;
    if (pantryFilter === "stocked") return isStocked;
    return true;
  });
  if (!filtered.length) {
    listEl.innerHTML = `<p class="muted">Nessun alimento in questo filtro.</p>`;
    return;
  }
  listEl.innerHTML = filtered.map(item => {
    const isChecked = checkedSet.has(item.id);
    return `
      <label class="archive-item" style="cursor:pointer;gap:10px;${isChecked ? "opacity:0.75" : ""}">
        <input type="checkbox" class="pantry-check" data-pid="${esc(item.id)}" ${isChecked ? "checked" : ""}>
        <div class="archive-body" style="cursor:pointer">
          <b style="${isChecked ? "text-decoration:line-through" : ""}">${esc(item.name)}</b>
          <div class="muted" style="margin-top:3px;line-height:1.4">${esc(item.note)}</div>
        </div>
      </label>`;
  }).join("");
  listEl.querySelectorAll(".pantry-check").forEach(cb => {
    cb.onchange = () => {
      const next = getPantryChecked();
      if (cb.checked) next.add(cb.dataset.pid);
      else next.delete(cb.dataset.pid);
      savePantryChecked(next);
      renderPantry();
    };
  });
}


function syncFreshQuickBoxVisibility() {
  const box = $("freshQuickBox");
  const resultVisible = Boolean($("result") && !$("result").classList.contains("hidden"));
  const scanActive = Boolean($("viewScan") && !$("viewScan").classList.contains("hidden"));
  const shouldShow = scanActive && !resultVisible;
  document.body.classList.toggle("viewing-product-detail", !shouldShow);
  if (box) {
    box.classList.toggle("hidden", !shouldShow);
    if (!shouldShow) box.open = false;
  }
}

function switchTab(activeTabId) {
  ensureExtraTabsAndViews();
  stopScan();
  TABS.forEach(([tabId, viewId]) => {
    const active = tabId === activeTabId;
    $(tabId)?.classList.toggle("active", active);
    $(viewId)?.classList.toggle("hidden", !active);
  });
  if (activeTabId === "tabArchive") renderArchive();
  if (activeTabId === "tabRank") renderRanking();
  if (activeTabId === "tabAlt") loadAlternatives();
  if (activeTabId === "tabPantry") renderPantry();
  if (activeTabId === "tabRecipes") renderRecipes();
  syncFreshQuickBoxVisibility();
}

function bindTabs() {
  ensureExtraTabsAndViews();
  TABS.forEach(([tabId]) => {
    const el = $(tabId);
    if (el && !el.dataset.tabBound) {
      el.dataset.tabBound = "1";
      el.onclick = () => switchTab(tabId);
    }
  });
}

function val(obj, keys) {
  for (const k of keys) {
    const v = obj?.[k];
    if (v !== undefined && v !== null && v !== "" && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
}
function fmt(v, u = "g") {
  return v === null ? "n.d." : `${v.toLocaleString("it-IT", { maximumFractionDigits: 1 })} ${u}`;
}
function fmtEuro(v) {
  return v === null || !Number.isFinite(v) ? "n.d." : `${v.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
}
function per(v, p) { return v === null ? null : v * p / 100; }
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function normalizeStoreKey(store) {
  return String(store || "").trim().toLowerCase().replace(/\s+/g, " ");
}
function makeEntryId(code, store, fallbackIdx = 0) {
  const cleanCode = String(code || "").trim() || `item_${fallbackIdx}`;
  const cleanStore = normalizeStoreKey(store);
  return cleanStore ? `${cleanCode}__${cleanStore}` : cleanCode;
}
function parseQuantityGrams(p) {
  const qtyText = p?.quantity || "";
  if (qtyText) {
    const m = String(qtyText).toLowerCase().replace(",", ".").match(/(\d+(?:\.\d+)?)\s*(kg|g|cl|l|ml)\b/);
    if (m) {
      const num = parseFloat(m[1]);
      const unit = m[2];
      if (unit === "kg" || unit === "l") return Math.round(num * 1000);
      if (unit === "cl") return Math.round(num * 10);
      return Math.round(num);
    }
  }
  return "";
}

function getEffectiveProductImage(p, entryId = "") {
  if (!p) return "";
  if (p._photoRemoved) return "";
  if (p._customImg && String(p._customImg).startsWith("data:image/")) return p._customImg;
  const idKey = String(entryId || p._entryId || "").trim();
  if (idKey && photoCache.has(idKey)) return photoCache.get(idKey);
  const codeKey = String(p.code || "").trim();
  if (codeKey && photoCache.has(codeKey)) return photoCache.get(codeKey);
  return p.image_front_url || p.image_url || p.image_front_small_url || "";
}

function openImageModal(src, altText) {
  if (!src) return;
  const overlay = document.createElement("div");
  overlay.className = "img-modal";
  overlay.innerHTML = `<img src="${esc(src)}" alt="${esc(altText || "Foto prodotto")}">`;
  overlay.onclick = () => overlay.remove();
  document.body.appendChild(overlay);
}

function safeClassifyAdditive(tag) {
  if (typeof classifyAdditive === "function") return classifyAdditive(tag);
  const clean = String(tag || "").replace(/^en:/i, "").trim().toUpperCase();
  return { code: clean || "ADD", name: "Additivo", risk: "limited", label: "Da valutare" };
}

function extractProductAdditives(p) {
  const foundMap = new Map();
  const tags = Array.isArray(p?.additives_tags) ? p.additives_tags : [];
  for (const t of tags) {
    const info = safeClassifyAdditive(t);
    if (!info) continue;
    const key = info.code && info.code !== "ADD" ? info.code : (info.name || "ADD");
    foundMap.set(key, info);
  }
  const ingRaw = `${p?.ingredients_text_it || ""} ${p?.ingredients_text || ""} ${p?.ingredients_text_de || ""}`;
  const eMatches = ingRaw.toUpperCase().match(/\bE\s*[-–]?\s*\d{3,4}[A-Z]?\b/g) || [];
  for (const rawCode of eMatches) {
    const cleanCode = rawCode.replace(/[^A-Z0-9]/g, "");
    if (!foundMap.has(cleanCode)) foundMap.set(cleanCode, safeClassifyAdditive(cleanCode));
  }
  const nameRules = [
    { rx: /\bnitrito di sodio\b/i, code: "E250" },
    { rx: /\bnitrato di sodio\b/i, code: "E251" },
    { rx: /\bnitrato di potassio\b/i, code: "E252" },
    { rx: /\bbenzoato di sodio\b/i, code: "E211" },
    { rx: /\bpropionato di calcio\b/i, code: "E282" },
    { rx: /\bcaramello all['’]ammonio\b/i, code: "E150C" },
    { rx: /\bcaramello solfito[- ]ammoniacale\b/i, code: "E150D" },
    { rx: /\bdifosfat[oi]\b/i, code: "E450" },
    { rx: /\btrifosfat[oi]\b/i, code: "E451" },
    { rx: /\bpolifosfat[oi]\b/i, code: "E452" },
    { rx: /\bfosfat[oi] di sodio\b/i, code: "E339" },
    { rx: /\bsorbato di potassio\b/i, code: "E202" },
    { rx: /\bacido sorbic[oa]\b/i, code: "E200" },
    { rx: /\bacetat[oi] di sodio\b|\bdiacetato di sodio\b/i, code: "E262" },
    { rx: /\blecitin[ae]\b/i, code: "E322" },
    { rx: /\bacido citrico\b/i, code: "E330" },
    { rx: /\bacido ascorbico\b/i, code: "E300" },
    { rx: /\bcarragenina\b/i, code: "E407" },
    { rx: /\bgomma di xantano|xantano\b/i, code: "E415" },
    { rx: /\bpectin[ae]\b/i, code: "E440" },
    { rx: /\bmono[- ]?e digliceridi\b/i, code: "E471" },
    { rx: /\bstearoil[- ]?2[- ]?lattilato\b/i, code: "E481" },
    { rx: /\bglutammato monosodico\b/i, code: "E621" },
    { rx: /\bacesulfame\b/i, code: "E950" },
    { rx: /\baspartame\b/i, code: "E951" },
    { rx: /\bsaccarina\b/i, code: "E954" },
    { rx: /\bsucralosio\b/i, code: "E955" },
    { rx: /\bglicosidi steviolici|stevia\b/i, code: "E960" }
  ];
  for (const rule of nameRules) {
    if (rule.rx.test(ingRaw) && !foundMap.has(rule.code)) foundMap.set(rule.code, safeClassifyAdditive(rule.code));
  }
  return Array.from(foundMap.values());
}

function formatAdditivesInline(p, ev, compact = false) {
  const list = Array.isArray(ev?.additives) ? ev.additives : extractProductAdditives(p);
  const ingRaw = `${p?.ingredients_text_it || ""} ${p?.ingredients_text || ""}`.trim();
  if (!list.length) {
    return ingRaw
      ? "Nessun additivo rilevato"
      : (compact ? "ingr. n.d. (da verificare in etichetta)" : 'ingr. n.d. <small class="muted">(inserisci gli ingredienti in scheda)</small>');
  }
  const highRisk = list.filter(a => a && a.risk === "high");
  const labels = list.map(a => `${a.code} (${a.name})`).filter(Boolean);
  if (compact) {
    const riskTxt = highRisk.length ? ` · <span style="color:#b91c1c;font-weight:600">Alto rischio: ${esc(highRisk.map(a => a.code).join(", "))}</span>` : "";
    return `${list.length} (${esc(labels.join(", "))})${riskTxt}`;
  }
  const riskNote = highRisk.length > 0
    ? `<br><small style="color:#b91c1c;font-weight:600">Alto rischio: ${highRisk.length} (${esc(highRisk.map(a => a.code).join(", "))})</small>`
    : `<br><small class="muted">Nessuno ad alto rischio</small>`;
  return `<b>${list.length}</b> ${list.length === 1 ? "additivo" : "additivi"}${riskNote}<br><small class="muted">${esc(labels.join(", "))}</small>`;
}

function evaluateProduct(p, portion) {
  p = p || {};
  const n = p.nutriments || {};
  const ingText = p.ingredients_text_it || p.ingredients_text || "";
  const kcalDirect = val(n, ["energy-kcal_100g"]);
  const energyKj = val(n, ["energy-kj_100g"]);
  const kcal = kcalDirect !== null ? kcalDirect : (energyKj !== null ? energyKj / 4.184 : null);
  const fat = val(n, ["fat_100g"]);
  const sat = val(n, ["saturated-fat_100g"]);
  const carbs = val(n, ["carbohydrates_100g"]);
  const sugars = val(n, ["sugars_100g"]);
  const fiber = val(n, ["fiber_100g"]);
  const protein = val(n, ["proteins_100g"]);
  const salt = val(n, ["salt_100g"]);
  const added = val(n, ["added-sugars_100g"]);
  const alcohol = val(n, ["alcohol_100g", "alcohol_value", "alcohol"]);
  const nova = val(p, ["nova_group"]);
  const genreLabel = resolveGenre(p);
  const subtypeLabel = resolveSubtype(p);
  const isDrink = genreLabel === "Bevande" || (alcohol !== null && alcohol > 0);
  const hasKnownAlcohol = alcohol !== null && alcohol > 0.5;
  const simpleFood = typeof isSimpleOrWholeFood === "function" ? isSimpleOrWholeFood(p, ingText, carbs, sugars, sat) : false;
  const additives = extractProductAdditives(p);
  const highRiskAdd = additives.filter(a => a.risk === "high").length;

  const pKcal = per(kcal, portion);
  const pFat = per(fat, portion);
  const pSat = per(sat, portion);
  const pCarbs = per(carbs, portion);
  const pSugars = per(sugars, portion);
  const pFiber = per(fiber, portion);
  const pProtein = per(protein, portion);
  const pSalt = per(salt, portion);
  const pAdded = per(added, portion);

  let diabetes;
  if (pCarbs === null && pSugars === null) {
    diabetes = simpleFood
      ? { color: "green", label: "Verde · basso carico glicemico", reason: "Alimento semplice verificato senza zuccheri rilevanti." }
      : { color: "orange", label: "Da verificare in etichetta", reason: "Valori non presenti: controlla la confezione o compilali manualmente." };
  } else {
    let dScore = 0;
    if (pCarbs !== null) {
      if (pCarbs > 18) dScore += 2;
      else if (pCarbs > 8) dScore += 1;
    }
    if (pSugars !== null) {
      if (pSugars > 10) dScore += 2;
      else if (pSugars > 4) dScore += 1;
    }
    if (pFiber !== null && pFiber >= 3.5 && dScore > 0) dScore -= 1;
    if (dScore >= 3) {
      diabetes = { color: "red", label: "Rosso · carico elevato", reason: `${fmt(pCarbs)} carboidrati e ${fmt(pSugars)} zuccheri nella porzione.` };
    } else if (dScore >= 1) {
      diabetes = { color: "orange", label: "Giallo · attenzione", reason: `${fmt(pCarbs)} carboidrati e ${fmt(pSugars)} zuccheri nella porzione: quota già da considerare nel pasto.` };
    } else {
      diabetes = { color: "green", label: "Verde · favorevole", reason: `${fmt(pCarbs)} carboidrati e ${fmt(pSugars)} zuccheri nella porzione.` };
    }
  }

  const hayName = `${p.product_name_it || ""} ${p.product_name || ""} ${ingText}`.toLowerCase();
  const isNutsOrSeeds = /\b(noci|noce|mandorle|nocciole|pistacchi|anacardi|semi di lino|semi di girasole|semi di zucca|frutta secca)\b/.test(hayName);
  const satIsLowForNuts = isNutsOrSeeds && (pSat === null || pSat <= 3.5) && (pAdded === null || pAdded <= 5);

  let liver;
  if (hasKnownAlcohol) {
    liver = { color: "red", label: "Rosso · contiene alcol", reason: `Alcol ${fmt(alcohol, "% vol")}: sfavorevole per il fegato grasso.` };
  } else if (!satIsLowForNuts && ((pAdded !== null && pAdded > 10) || (pSat !== null && pSat > 5) || (pSugars !== null && pSugars > 12) || (highRiskAdd > 0 && nova === 4))) {
    liver = { color: "red", label: "Rosso · da limitare", reason: "Elevato apporto di zuccheri, grassi saturi o additivi critici nella porzione." };
  } else if (!satIsLowForNuts && ((pAdded !== null && pAdded > 5) || (pSat !== null && pSat > 2.2) || (pSugars !== null && pSugars > 7) || highRiskAdd > 0)) {
    liver = { color: "orange", label: "Giallo · attenzione", reason: "Zuccheri, grassi saturi o additivi da valutare: meglio non sommarli ad altri extra." };
  } else if (pCarbs === null && pSugars === null && pSat === null) {
    liver = { color: "orange", label: "Valori non disponibili", reason: "Nessun dato nutrizionale indicato sulla confezione." };
  } else {
    liver = { color: "green", label: "Verde · favorevole", reason: "Nessuna criticità rilevante su zuccheri, grassi saturi o alcol." };
  }

  const baseEv = {
    kcal, fat, sat, carbs, sugars, fiber, protein, salt, alcohol,
    pKcal, pFat, pSat, pCarbs, pSugars, pFiber, pProtein, pSalt,
    hasKnownAlcohol, simpleFood, diabetes, liver, additives, subtypeLabel
  };
  const redFlags = typeof analyzeIngredientRedFlags === "function" ? analyzeIngredientRedFlags(p, baseEv) : [];

  const meritRes = typeof computeMeritScore === "function"
    ? computeMeritScore({
        product: p, ingText, carbs, sugars, fiber, sat, salt,
        pCarbs, pSugars, pFiber, pSat, pSalt,
        highRiskAdd, modRiskAdd: additives.filter(a => a.risk === "limited" || a.risk === "moderate").length, additivesCount: additives.length,
        isSimpleFood: simpleFood, hasKnownAlcohol,
        diabetesColor: diabetes.color, liverColor: liver.color
      })
    : { score: 50, reasons: [] };

  const rankPoints = meritRes.score;
  const meritReasons = meritRes.reasons;

  let rankColor = "green";
  let rankText = `Verde · Favorevole (${rankPoints}/100)`;
  if (diabetes.color === "red" || liver.color === "red" || highRiskAdd > 0 || hasKnownAlcohol || rankPoints < 40) {
    rankColor = "red";
    rankText = `Rosso · Da limitare (${rankPoints}/100)`;
  } else if (diabetes.color === "orange" || liver.color === "orange" || rankPoints < 60) {
    rankColor = "orange";
    rankText = `Giallo · Attenzione (${rankPoints}/100)`;
  }

  const insufficient = pCarbs === null || pSugars === null || pSat === null;
if (insufficient && !hasKnownAlcohol) {
rankColor = "grey";
rankText = "Dati insufficienti";
diabetes = { color: "grey", label: "Dati insufficienti", reason: "Completa carboidrati, zuccheri e grassi saturi." };
liver = { ...diabetes };
baseEv.diabetes = diabetes;
baseEv.liver = liver;
}
const factors = [];
  if (pSugars !== null) factors.push({ name: "Zuccheri nella porzione", valueText: fmt(pSugars), positive: pSugars <= 4, pct: Math.min(100, Math.round((pSugars / 15) * 100)), minLabel: "0 g", midLabel: "5 g", maxLabel: "15+ g", note: "Gli zuccheri semplici influiscono direttamente su glicemia e fegato." });
  if (pCarbs !== null) factors.push({ name: "Carboidrati totali nella porzione", valueText: fmt(pCarbs), positive: pCarbs <= 12, pct: Math.min(100, Math.round((pCarbs / 30) * 100)), minLabel: "0 g", midLabel: "15 g", maxLabel: "30+ g", note: "Da valutare insieme a fibre e abbinamenti del pasto." });
  if (pFiber !== null) factors.push({ name: "Fibre nella porzione", valueText: fmt(pFiber), positive: pFiber >= 3, pct: Math.max(0, Math.min(100, Math.round(100 - (pFiber / 8) * 100))), minLabel: "8+ g", midLabel: "4 g", maxLabel: "0 g", note: "Le fibre rallentano l'assorbimento degli zuccheri." });
  if (pSat !== null) factors.push({ name: "Grassi saturi nella porzione", valueText: fmt(pSat), positive: pSat <= 1.8, pct: Math.min(100, Math.round((pSat / 6) * 100)), minLabel: "0 g", midLabel: "2 g", maxLabel: "6+ g", note: "Importanti da contenere per fegato e profilo lipidico." });

  return {
    ...baseEv,
    isDrink, rankColor, rankText, rankPoints: rankColor === "grey" ? 0 : rankPoints, meritReasons,
    meritSummary: meritReasons.length ? meritReasons.join(" · ") : "Punteggio base 65/100",
    redFlags, factors
  };
}

function hydrateProductState(rawProd, savedMeta = null, code = "") {
  const isManualEdited = Boolean((savedMeta && savedMeta._manualEdited) || (rawProd && rawProd._manualEdited) || (savedMeta && savedMeta.customNutriments));
  const mergedNut = isManualEdited
    ? { ...((savedMeta && savedMeta.customNutriments) || (rawProd && rawProd.nutriments) || {}) }
    : { ...((rawProd && rawProd.nutriments) || {}), ...((savedMeta && savedMeta.customNutriments) || {}) };
  const resolvedTitle = (savedMeta && savedMeta.name) || (rawProd && (rawProd.product_name_it || rawProd.product_name)) || "";
  const resolvedBrand = (savedMeta && "brand" in savedMeta && savedMeta.brand !== undefined && savedMeta.brand !== "") ? savedMeta.brand : ((rawProd && rawProd.brands) || "");
  const preservedIngredients = (rawProd && (rawProd.ingredients_text_it || rawProd.ingredients_text || rawProd._origIngredientsText)) || (savedMeta && (savedMeta.ingredients_text_it || savedMeta.ingredients_text || savedMeta._origIngredientsText)) || "";
  const preservedAdditivesTags = (Array.isArray(rawProd?.additives_tags) && rawProd.additives_tags.length ? rawProd.additives_tags : null) || (Array.isArray(rawProd?._origAdditivesTags) && rawProd._origAdditivesTags.length ? rawProd._origAdditivesTags : null) || (Array.isArray(savedMeta?.additives_tags) && savedMeta.additives_tags.length ? savedMeta.additives_tags : null) || [];
  return {
    ...(rawProd || {}),
    code: String(code || (rawProd && rawProd.code) || (savedMeta && savedMeta.code) || "").trim(),
    product_name_it: resolvedTitle || (rawProd && rawProd.product_name_it) || "",
    product_name: resolvedTitle || (rawProd && rawProd.product_name) || "",
    brands: resolvedBrand,
    categories_tags: isManualEdited ? [] : ((rawProd && rawProd.categories_tags) || []),
    additives_tags: preservedAdditivesTags,
    _origAdditivesTags: preservedAdditivesTags,
    nova_group: isManualEdited ? null : ((rawProd && rawProd.nova_group) ?? null),
    ingredients_text_it: preservedIngredients,
    ingredients_text: preservedIngredients,
    _origIngredientsText: preservedIngredients,
    image_front_url: (rawProd && rawProd.image_front_url) || (savedMeta && savedMeta.img) || "",
    image_front_small_url: (rawProd && rawProd.image_front_small_url) || "",
    image_url: (rawProd && rawProd.image_url) || (savedMeta && savedMeta.img) || "",
    _manualDraft: Boolean(rawProd && rawProd._manualDraft),
    _manualEdited: isManualEdited,
    _entryId: (savedMeta && savedMeta.id) || (rawProd && rawProd._entryId) || "",
    _customImg: (savedMeta && "customImg" in savedMeta) ? savedMeta.customImg : (rawProd && rawProd._customImg) || null,
    _customMicronutrients: (savedMeta && savedMeta.customMicronutrients) || (rawProd && rawProd._customMicronutrients) || null,
    _photoRemoved: Boolean((savedMeta && savedMeta.photoRemoved) || (rawProd && rawProd._photoRemoved)),
    nutriments: mergedNut
  };
}

function normalizeArchiveItems(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(item => item && typeof item === "object").map((item, idx) => {
    const code = String(item.code || item.raw?.code || "").trim();
    const store = String(item.store || "").trim();
    return { ...item, code, store, id: String(item.id || "").trim() || makeEntryId(code, store, idx) };
  });
}

function migrateArchiveIfNeeded() {
  try {
    const rawCurrent = localStorage.getItem(STORAGE_KEY);
    const currentList = normalizeArchiveItems(rawCurrent ? JSON.parse(rawCurrent) : []);
    const mergedById = new Map(currentList.map(item => [item.id, item]));
    let changed = false;
    for (const oldKey of LEGACY_STORAGE_KEYS) {
      const raw = localStorage.getItem(oldKey);
      if (!raw) continue;
      for (const item of normalizeArchiveItems(JSON.parse(raw))) {
        if (!mergedById.has(item.id)) { mergedById.set(item.id, item); changed = true; }
      }
    }
    const finalList = Array.from(mergedById.values());
    if (changed || rawCurrent === null) localStorage.setItem(STORAGE_KEY, JSON.stringify(finalList));
LEGACY_STORAGE_KEYS.forEach(k => localStorage.removeItem(k));
    return finalList;
  } catch (e) {
    return [];
  }
}

function getArchive() {
  return migrateArchiveIfNeeded();
}

function renderSameCodeArchiveBanner(p) {
  const banner = $("sameCodeArchiveBanner");
  if (!banner) return;
  const code = String(p?.code || "").trim();
  if (!code) { banner.classList.add("hidden"); banner.innerHTML = ""; return; }
  const activeStore = $("storeInput")?.value.trim() || "";
  const currentEntryKey = currentEntryId || makeEntryId(code, activeStore);
  const matches = getArchive().filter(x => String(x.code || "").trim() === code && String(x.id) !== String(currentEntryKey));
  if (!matches.length) { banner.classList.add("hidden"); banner.innerHTML = ""; return; }

  const portion = Math.max(1, Math.min(2000, Number($("portion")?.value) || 100));
  const curEv = evaluateProduct(p, portion);
  const curPriceRaw = parseFloat($("priceInput")?.value);
  const curWeightRaw = parseFloat($("packWeight")?.value);
  const curPrice = Number.isFinite(curPriceRaw) && curPriceRaw > 0 ? curPriceRaw : null;
  const curWeight = Number.isFinite(curWeightRaw) && curWeightRaw > 0 ? curWeightRaw : null;
  const curUnitPrice = (curPrice && curWeight) ? (curPrice / curWeight) * 1000 : curPrice;

  const candidates = [
    { label: activeStore ? `Scansione attuale (${activeStore})` : "Scansione attuale", store: activeStore || "Attuale", score: curEv.rankPoints, price: curPrice, unitPrice: curUnitPrice, hasWeight: Boolean(curPrice && curWeight), isCurrent: true },
    ...matches.map(m => {
      const mProd = hydrateProductState(m.raw, m, m.code);
      const mEv = evaluateProduct(mProd, m.portion || portion);
      const mPrice = (typeof m.price === "number" && m.price > 0) ? m.price : (parseFloat(m.price) > 0 ? parseFloat(m.price) : null);
      const mWeight = (typeof m.packWeight === "number" && m.packWeight > 0) ? m.packWeight : null;
      return { label: m.store ? `In Archivio (${m.store})` : "In Archivio", store: m.store || "Archivio", score: mEv.rankPoints, price: mPrice, unitPrice: (mPrice && mWeight) ? (mPrice / mWeight) * 1000 : mPrice, hasWeight: Boolean(mPrice && mWeight), isCurrent: false };
    })
  ];
  const sorted = [...candidates].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.unitPrice !== null && b.unitPrice !== null) return a.unitPrice - b.unitPrice;
    if (a.unitPrice !== null) return -1;
    if (b.unitPrice !== null) return 1;
    return 0;
  });
  const best = sorted[0], second = sorted[1];
  let verdict = "";
  if (best.score > second.score) {
    verdict = `Conviene <b>${esc(best.label)}</b> per qualità migliore (<b>${best.score}/100</b> vs ${second.score}/100).`;
  } else if (best.unitPrice !== null && second.unitPrice !== null && Math.abs(best.unitPrice - second.unitPrice) >= 0.01) {
    const unitTag = (best.hasWeight && second.hasWeight) ? "/kg-l" : "";
    verdict = `Stessa qualità (<b>${best.score}/100</b>): conviene <b>${esc(best.label)}</b> perché costa meno (<b>${fmtEuro(best.unitPrice)}${unitTag}</b> vs ${fmtEuro(second.unitPrice)}${unitTag}).`;
  } else {
    verdict = `Stessa qualità (<b>${best.score}/100</b>) tra le rilevazioni salvate.`;
  }
  banner.classList.remove("hidden");
  banner.innerHTML = `
    <div class="traffic-card" style="border-left:4px solid #0284c7;background:rgba(2,132,199,0.06)">
      <div class="traffic-heading">Stesso codice in altri supermercati</div>
      <p style="margin:6px 0">${verdict}</p>
      <ul style="margin:6px 0 0;padding-left:18px;font-size:0.88rem">
        ${candidates.map(c => `<li><b>${esc(c.label)}:</b> ${c.score}/100 · ${c.price !== null ? `${fmtEuro(c.price)}${c.hasWeight ? ` (${fmtEuro(c.unitPrice)}/kg-l)` : ""}` : "prezzo n.d."}${c === best ? ` <span class="badge green" style="margin-left:4px">Migliore</span>` : ""}</li>`).join("")}
      </ul>
    </div>`;
}

// Controlla compatibilità di genere E sottotipo (es. pane vs pangrattato, frutta vs funghi/verdure)
function areProductsComparable(prodA, genreA, subA, prodB, genreB, subB) {
  if (genreA !== genreB) return false;
  if (genreA === "Pasta, pane e derivati") {
    if (subA === "breadcrumbs" || subB === "breadcrumbs") return subA === subB;
    if (subA === "bread" || subB === "bread") return subA === subB;
  }
  if (genreA === "Frutta e Verdura") {
    if (subA === "fruit" || subB === "fruit") return subA === subB;
    if (subA === "vegetable" || subB === "vegetable") return subA === subB;
  }
  return true;
}

function renderBetterInArchiveBanner(p, curEv) {
  const banner = $("betterInArchiveBanner");
  if (!banner) return;
  const genre = resolveGenre(p);
  const subtype = resolveSubtype(p);
  const code = String(p?.code || "").trim();
  const activeStoreKey = normalizeStoreKey($("storeInput")?.value.trim() || "");

  const candidates = getArchive()
    .filter(item => String(item.code || "").trim() !== code)
    .map(item => {
      const prod = hydrateProductState(item.raw, item, item.code);
      const candObj = { ...prod, genre: item.genre || prod.genre || "", product_name_it: item.name || prod.product_name_it || "", product_name: item.name || prod.product_name || "", brands: item.brand || prod.brands || "" };
      const itemGenre = resolveGenre(candObj);
      const itemSubtype = resolveSubtype(candObj);
      const ev = evaluateProduct(prod, item.portion || 100);
      const price = (typeof item.price === "number" && item.price > 0) ? item.price : (parseFloat(item.price) > 0 ? parseFloat(item.price) : null);
      const weight = (typeof item.packWeight === "number" && item.packWeight > 0) ? item.packWeight : null;
      const unitPrice = (price && weight) ? (price / weight) * 1000 : null;
      return { item, prod, ev, itemGenre, itemSubtype, price, weight, unitPrice, storeKey: normalizeStoreKey(item.store) };
    })
    .filter(c => {
if (!areProductsComparable(p, genre, subtype, c.prod, c.itemGenre, c.itemSubtype) || c.ev.rankColor === "grey") return false;
if (curEv.rankColor === "grey") return true;
const order = { green: 0, orange: 1, red: 2 };
if (order[c.ev.rankColor] !== order[curEv.rankColor]) return order[c.ev.rankColor] < order[curEv.rankColor];
const diff = c.ev.rankPoints - curEv.rankPoints;
if (diff > 0) return true;
const curUnit = unitPriceOf($("priceInput")?.value, $("packWeight")?.value);
return diff === 0 && c.unitPrice !== null && curUnit !== null && c.unitPrice < curUnit;
});
const topArchive = sortByChoice(candidates).slice(0, 6);
  const catKey = typeof detectProductCategoryKey === "function" ? detectProductCategoryKey(p) : "general";
  const curatedAlts = (typeof ITALIAN_SUPERMARKET_ALTERNATIVES !== "undefined"
    ? (ITALIAN_SUPERMARKET_ALTERNATIVES[catKey] || ITALIAN_SUPERMARKET_ALTERNATIVES.general || [])
    : []).slice(0, 0);

  banner.classList.remove("hidden");
  banner.className = "banner";

  if (topArchive.length > 0) {
    const best = topArchive[0];
    const diffPts = best.ev.rankPoints - curEv.rankPoints;
    const storeNote = best.item.store ? ` · <b>${esc(best.item.store)}</b>` : "";
    const priceNote = best.price !== null ? ` · ${fmtEuro(best.price)}` : "";
    const sugarNote = (best.ev.pSugars !== null && curEv.pSugars !== null)
      ? ` · Zuccheri: ${fmt(best.ev.pSugars)} vs ${fmt(curEv.pSugars)}`
      : "";
    const listHtml = topArchive.map(c => {
      const sTxt = c.item.store ? ` (${esc(c.item.store)})` : "";
      const pTxt = (c.price !== null ? ` · ${fmtEuro(c.price)}` : "") + (c.unitPrice !== null ? ` (${fmtEuro(c.unitPrice)}/kg-l)` : "") + priceAge(c.item || c);
      return `<li><a href="#" class="alt-archive-link" data-entry-id="${esc(c.item.id)}"><b>${esc(c.item.name || "Prodotto")}</b></a>${sTxt}${pTxt} — <b>${c.ev.rankPoints}/100</b></li>`;
    }).join("");

    banner.innerHTML = `
      <div><b>Alternative in Archivio (migliori, o di pari punteggio e meno care):</b></div>
      <div style="margin-top:4px">Spicca <b>${esc(best.item.name || "Prodotto")}</b> (${best.ev.rankPoints}/100${storeNote}${priceNote}${sugarNote}).</div>
      <ul style="margin:6px 0 6px 18px;padding:0">${listHtml}</ul>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">
        <button type="button" class="secondary alt-open-tab-btn" style="padding:5px 10px;font-size:0.82rem">Vedi tutte le alternative (${esc(genre)})</button>
      </div>`;
  } else {
    const curListHtml = curatedAlts.length
      ? `<ul style="margin:6px 0 6px 18px;padding:0">${curatedAlts.map(a => `<li><b>${esc(a.name)}</b>: <span class="muted">${esc(a.benefit)}</span></li>`).join("")}</ul>`
      : "";
    banner.innerHTML = `
      <div><b>Verifica alternative migliori (${curEv.rankPoints}/100):</b> al momento in Archivio non risultano prodotti comparabili con punteggio superiore a questo (${curEv.rankPoints}/100).</div>
      ${curListHtml}
      <div style="margin-top:6px">
        <button type="button" class="secondary alt-open-tab-btn" style="padding:5px 10px;font-size:0.82rem">Esplora alternative (${esc(genre)})</button>
      </div>`;
  }

  banner.querySelectorAll(".alt-archive-link").forEach(a => {
    a.onclick = e => {
      e.preventDefault();
      const target = getArchive().find(x => String(x.id) === String(a.dataset.entryId));
      if (target) openSavedArchiveEntry(target);
    };
  });
  banner.querySelectorAll(".alt-open-tab-btn").forEach(btn => {
    btn.onclick = () => {
      switchTab("tabAlt");
      loadAlternatives();
    };
  });
}

function updateUnitPriceNote() {
  const note = $("unitPriceNote");
  if (!note) return;
  const price = parseFloat($("priceInput")?.value);
  const weight = parseFloat($("packWeight")?.value);
  const portion = parseFloat($("portion")?.value) || 100;
  if (!Number.isFinite(price) || price <= 0) {
    note.textContent = "Inserisci il prezzo visto a scaffale (75 cl = 750) per confrontare anche la convenienza.";
    return;
  }
  if (Number.isFinite(weight) && weight > 0) {
    const perKg = (price / weight) * 1000;
    const perPortion = (price / weight) * portion;
    note.textContent = `Prezzo al kg/l: ${fmtEuro(perKg)} · Costo porzione (${portion} g/ml): ${fmtEuro(perPortion)}`;
  } else {
    note.textContent = `Prezzo confezione: ${fmtEuro(price)} (inserisci il peso/volume in g o ml per calcolare il prezzo al kg/l).`;
  }
}

function openSavedArchiveEntry(item, feedbackMsg = "") {
  if (!item) return;
  try {
    const prod = hydrateProductState(item.raw, item, item.code);
    currentProduct = prod;
    currentEntryId = item.id;
    manualSaveFeedback = feedbackMsg;
    if ($("barcode")) $("barcode").value = item.code || "";
    if ($("portion")) $("portion").value = item.portion || 100;
    if ($("packWeight")) $("packWeight").value = item.packWeight || parseQuantityGrams(prod);
    if ($("priceInput")) $("priceInput").value = item.price || "";
    if ($("storeInput")) $("storeInput").value = item.store || "";
    switchTab("tabScan");
    renderProduct(currentProduct);
    
  window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (e) {
    alert("Impossibile aprire la scheda del prodotto.");
  }
}

function createManualProductDraft(code) {
  return {
    code, product_name: `Prodotto (${code})`, product_name_it: `Prodotto (${code})`,
    brands: "", quantity: "", categories_tags: [],
    nutriments: { "energy-kcal_100g": null, fat_100g: null, "saturated-fat_100g": null, carbohydrates_100g: null, sugars_100g: null, fiber_100g: null, proteins_100g: null, salt_100g: null, alcohol_100g: null },
    ingredients_text_it: "", _manualDraft: true, _manualEdited: false
  };
}

async function findProduct(code, savedMeta = null, forceRemote = false) {
  code = String(code).replace(/\s/g, "");
  if (!/^\d{6,14}$/.test(code)) {
    alert("Inserisci un codice numerico valido di 6-14 cifre.");
    return;
  }
  let lastStore = "";
  try { lastStore = localStorage.getItem(LAST_STORE_KEY) || ""; } catch (e) {}
  const activeStore = savedMeta?.store ?? ($("storeInput")?.value.trim() || lastStore);
  const activeStoreKey = normalizeStoreKey(activeStore);
  const allSameCode = getArchive().filter(x => String(x.code || "").trim() === code);
  const exactStoreEntry = savedMeta || allSameCode.find(x => normalizeStoreKey(x.store) === activeStoreKey) || null;
  const templateEntry = exactStoreEntry || allSameCode[0] || null;

  if (exactStoreEntry && !forceRemote) {
    openSavedArchiveEntry(exactStoreEntry, `Caricato dal tuo Archivio${exactStoreEntry.store ? ` (${exactStoreEntry.store})` : ""}.`);
    return;
  }
  if (templateEntry && !exactStoreEntry && !forceRemote) {
    const clonedProd = hydrateProductState(templateEntry.raw, templateEntry, code);
    currentProduct = clonedProd;
    currentEntryId = makeEntryId(code, activeStore);
    manualSaveFeedback = `Prodotto già in archivio (${templateEntry.store || "altro negozio"}): inserisci prezzo di ${activeStore || "questo negozio"} e salva.`;
    if ($("portion")) $("portion").value = templateEntry.portion || 100;
    if ($("packWeight")) $("packWeight").value = templateEntry.packWeight || parseQuantityGrams(clonedProd);
    if ($("priceInput")) $("priceInput").value = "";
    if ($("storeInput")) $("storeInput").value = activeStore;
    switchTab("tabScan");
    renderProduct(currentProduct);
    return;
  }

  currentProduct = null;
  currentEntryId = null;
  manualSaveFeedback = "";
  if ($("search")) { $("search").disabled = true; $("search").textContent = "Cerco…"; }
  try {
    const fields = "code,product_name,product_name_it,brands,quantity,product_quantity,product_quantity_unit,image_front_url,image_front_small_url,image_url,nutriments,ingredients_text,ingredients_text_it,ingredients_text_de,additives_tags,nova_group,categories_tags";
    const r = await offFetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${fields}`, forceRemote);
    if (!r.ok && r.status !== 404) throw Error("Errore rete");
    const data = await r.json();
    if (data.status !== 1 || !data.product) throw Error("Non trovato");
    currentProduct = hydrateProductState({ ...data.product, _manualDraft: false }, exactStoreEntry, code);
    currentEntryId = exactStoreEntry?.id || makeEntryId(code, activeStore);
    if ($("portion")) $("portion").value = exactStoreEntry?.portion || 100;
    if ($("packWeight")) $("packWeight").value = exactStoreEntry?.packWeight || parseQuantityGrams(currentProduct);
    if ($("priceInput")) $("priceInput").value = exactStoreEntry?.price || "";
    if ($("storeInput")) $("storeInput").value = exactStoreEntry?.store ?? activeStore;
    switchTab("tabScan");
    renderProduct(currentProduct);
  } catch (e) {
if (e.message !== "Non trovato" && !confirm("Non riesco a collegarmi. OK per compilare la scheda a mano, Annulla per riprovare più tardi.")) return;
    currentProduct = hydrateProductState(createManualProductDraft(code), null, code);
    currentEntryId = makeEntryId(code, activeStore);
    manualSaveFeedback = "Prodotto non trovato online: compila nome, marca, valori e premi 'Salva in Archivio'.";
    if ($("portion")) $("portion").value = 100;
    if ($("packWeight")) $("packWeight").value = "";
    if ($("priceInput")) $("priceInput").value = "";
    if ($("storeInput")) $("storeInput").value = activeStore;
    switchTab("tabScan");
    renderProduct(currentProduct);
  } finally {
    if ($("search")) { $("search").disabled = false; $("search").textContent = "Cerca prodotto"; }
  }
}

function renderManualNutrientsEditor(p) {
  const n = p.nutriments || {};
  const kcalDirect = val(n, ["energy-kcal_100g"]);
  const energyKj = val(n, ["energy-kj_100g"]);
  const kcalVal = kcalDirect !== null ? Math.round(kcalDirect * 10) / 10 : (energyKj !== null ? Math.round((energyKj / 4.184) * 10) / 10 : null);
  const statusNote = p._manualEdited
    ? `<div style="margin-top:6px;font-size:0.85rem;font-weight:600;color:#0d9488">Dati personalizzati attivi.</div>`
    : `<div class="muted" style="margin-top:6px;font-size:0.84rem">Se un dato online è errato o mancante, correggilo qui sotto (valori per 100 g/ml).</div>`;
  const feedbackHtml = manualSaveFeedback
    ? `<div style="margin-top:8px;padding:6px 8px;border-radius:6px;background:rgba(13,148,136,0.12);font-size:0.86rem;font-weight:600">${esc(manualSaveFeedback)}</div>`
    : "";
  return `
    <div id="manualNutrientsBox" class="traffic-card" style="margin-bottom:10px;border-left:4px solid #475569">
      <div class="traffic-heading">Correzione manuale (per 100 g / 100 ml)</div>
      ${statusNote}
      <div style="margin-top:8px;display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px">
        <label style="font-size:0.82rem;margin:0">Nome prodotto<input id="edTitle" type="text" value="${esc(p.product_name_it || p.product_name || "")}"></label>
        <label style="font-size:0.82rem;margin:0">Marca<input id="edBrand" type="text" value="${esc(p.brands || "")}"></label>
      </div>
      <div style="margin-top:8px;display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:8px">
        <label style="font-size:0.8rem;margin:0">Kcal<input id="edKcal" type="number" step="0.1" value="${kcalVal ?? ""}"></label>
        <label style="font-size:0.8rem;margin:0">Grassi g<input id="edFat" type="number" step="0.1" value="${val(n, ["fat_100g"]) ?? ""}"></label>
        <label style="font-size:0.8rem;margin:0">Saturi g<input id="edSat" type="number" step="0.1" value="${val(n, ["saturated-fat_100g"]) ?? ""}"></label>
        <label style="font-size:0.8rem;margin:0">Carbo g<input id="edCarbs" type="number" step="0.1" value="${val(n, ["carbohydrates_100g"]) ?? ""}"></label>
        <label style="font-size:0.8rem;margin:0">Zuccheri g<input id="edSugars" type="number" step="0.1" value="${val(n, ["sugars_100g"]) ?? ""}"></label>
        <label style="font-size:0.8rem;margin:0">Fibre g<input id="edFiber" type="number" step="0.1" value="${val(n, ["fiber_100g"]) ?? ""}"></label>
        <label style="font-size:0.8rem;margin:0">Proteine g<input id="edProtein" type="number" step="0.1" value="${val(n, ["proteins_100g"]) ?? ""}"></label>
        <label style="font-size:0.8rem;margin:0">Sale g<input id="edSalt" type="number" step="0.01" value="${val(n, ["salt_100g"]) ?? ""}"></label>
        <label style="font-size:0.8rem;margin:0">Alcol %<input id="edAlcohol" type="number" step="0.1" min="0" max="100" value="${val(n, ["alcohol_100g", "alcohol_value", "alcohol"]) ?? ""}"></label>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px">
        <button type="button" id="applyManualNutrientsBtn" class="secondary" style="padding:7px 12px;font-size:0.85rem">Aggiorna e salva</button>
        <button type="button" id="reloadRemoteBtn" class="secondary" style="padding:7px 12px;font-size:0.85rem">Ricarica online</button>
      </div>
      ${feedbackHtml}
    </div>`;
}

function buildCustomNutrientsSnapshot(p) {
  const n = p.nutriments || {};
  const alc = val(n, ["alcohol_100g", "alcohol_value", "alcohol"]);
  if (!p._manualEdited && alc === null) return null;
  return {
    "energy-kcal_100g": n["energy-kcal_100g"] ?? null,
    fat_100g: n.fat_100g ?? null,
    "saturated-fat_100g": n["saturated-fat_100g"] ?? null,
    carbohydrates_100g: n.carbohydrates_100g ?? null,
    sugars_100g: n.sugars_100g ?? null,
    fiber_100g: n.fiber_100g ?? null,
    proteins_100g: n.proteins_100g ?? null,
    salt_100g: n.salt_100g ?? null,
    alcohol_100g: alc
  };
}

function sanitizeManualOverrides(p, newTitle, newBrand) {
  const prevTitle = String(p.product_name_it || p.product_name || "").trim();
  if (newTitle) { p.product_name_it = newTitle; p.product_name = newTitle; }
  if (newBrand !== undefined) p.brands = newBrand;
  if (newTitle && newTitle !== prevTitle) {
    p.categories_tags = [];
    p.nova_group = null;
  }
}

function compressImageFileToDataUrl(file, maxSide = 400, quality = 0.7) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Lettura file fallita"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Immagine non valida"));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          if (width >= height) { height = Math.round((height * maxSide) / width); width = maxSide; }
          else { width = Math.round((width * maxSide) / height); height = maxSide; }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width; canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function persistCurrentPhotoState() {
  if (!currentProduct) return;
  try {
    const storeVal = $("storeInput")?.value.trim() || "";
    const entryId = currentEntryId || makeEntryId(currentProduct.code, storeVal);
    currentEntryId = entryId;
    currentProduct._entryId = entryId;

    if (currentProduct._photoRemoved) {
      await idbPutPhoto(entryId, "");
      if (currentProduct.code) await idbPutPhoto(currentProduct.code, "");
    } else if (currentProduct._customImg && String(currentProduct._customImg).startsWith("data:image/")) {
      await idbPutPhoto(entryId, currentProduct._customImg);
    }

    const archive = getArchive();
    let idx = archive.findIndex(x => String(x.id) === String(entryId));
    if (idx === -1) idx = archive.findIndex(x => String(x.code || "").trim() === String(currentProduct.code || "").trim());
    if (idx !== -1) {
      const cleanRaw = { ...currentProduct };
      delete cleanRaw._customImg;
      const fallbackUrl = currentProduct._photoRemoved ? "" : (currentProduct.image_front_url || currentProduct.image_url || "");
      archive[idx] = {
        ...archive[idx],
        img: fallbackUrl,
        customImg: null,
        hasIdbPhoto: Boolean(!currentProduct._photoRemoved && (currentProduct._customImg || photoCache.has(String(entryId)))),
        customMicronutrients: currentProduct._customMicronutrients || null,
        photoRemoved: Boolean(currentProduct._photoRemoved),
        raw: cleanRaw
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(archive));
    }
  } catch (e) {
    alert("Impossibile salvare la foto: " + (e?.message || "errore archiviazione"));
  }
}

function ensurePhotoControls() {
  const mount = $("photoControlsMount");
  if (!mount) return;
  if (!$("photoControlsWrap")) {
    const wrap = document.createElement("div");
    wrap.id = "photoControlsWrap";
    wrap.style.cssText = "display:flex;flex-wrap:wrap;gap:6px";
    wrap.innerHTML = `<input type="file" id="customPhotoInput" accept="image/*" style="display:none"><button type="button" id="changePhotoBtn" class="secondary" style="padding:6px 11px;font-size:0.82rem">Cambia / Aggiungi foto</button><button type="button" id="removePhotoBtn" class="secondary" style="padding:6px 11px;font-size:0.82rem">Rimuovi foto</button>`;
    mount.appendChild(wrap);
    $("changePhotoBtn").onclick = () => $("customPhotoInput")?.click();
    $("customPhotoInput").onchange = async e => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file || !currentProduct) return;
      try {
        currentProduct._customImg = await compressImageFileToDataUrl(file);
        currentProduct._photoRemoved = false;
        manualSaveFeedback = "Foto aggiornata!";
        await persistCurrentPhotoState();
        renderProduct(currentProduct);
        renderArchive();
      } catch (err) {
        alert("Impossibile caricare l'immagine.");
      }
    };
    $("removePhotoBtn").onclick = async () => {
      if (!currentProduct) return;
      currentProduct._customImg = null;
      currentProduct._photoRemoved = true;
      currentProduct.image_front_url = "";
      currentProduct.image_front_small_url = "";
      currentProduct.image_url = "";
      await persistCurrentPhotoState();
      renderProduct(currentProduct);
      renderArchive();
    };
  }
}

function ensureSmartPanelsContainer() {
  let host = $("smartCoachPanels");
  if (!host && $("result")) {
    host = document.createElement("div");
    host.id = "smartCoachPanels";
    host.style.marginTop = "14px";
    const traffic = $("trafficLights");
    if (traffic && traffic.parentNode) traffic.parentNode.insertBefore(host, traffic.nextSibling);
    else $("result").appendChild(host);
  }
  return host;
}

function bindManualNutrientsEvents() {
  const applyBtn = $("applyManualNutrientsBtn");
  if (applyBtn) applyBtn.onclick = () => saveCurrentToArchive(true);
  const reloadBtn = $("reloadRemoteBtn");
  if (reloadBtn) {
    reloadBtn.onclick = () => {
      if (!currentProduct?.code) return;
      if (confirm("Vuoi scaricare di nuovo i dati originali da Open Food Facts?")) findProduct(currentProduct.code, null, true);
    };
  }
}

function renderSmartCoachPanels(p, ev, portion) {
  const host = ensureSmartPanelsContainer();
  if (!host) return;
  let extraHtml = "";
  try {
    const advice = typeof buildPortionAndTherapyAdvice === "function" ? buildPortionAndTherapyAdvice(p, ev, portion) : null;
    const tailoredPlan = typeof buildTailoredProductPlan === "function" ? buildTailoredProductPlan(p, ev, portion) : null;
    const portionHtml = advice ? `<div class="traffic-card" style="margin-bottom:10px;border-left:4px solid #2563eb"><div class="traffic-heading">Porzione &amp; Zuccheri</div><p style="margin:6px 0">${advice.sugarSentence}</p><p style="margin:6px 0">${advice.portionSentence}</p><p class="hint" style="margin:6px 0 0">${esc(advice.therapyNote)}</p></div>` : "";
    const flagsHtml = ev.redFlags.length ? `<div class="traffic-card" style="margin-bottom:10px;border-left:4px solid #dc2626"><div class="traffic-heading">Segnalazioni Ingredienti &amp; Valori (${ev.redFlags.length})</div>${ev.redFlags.map(f => `<div style="margin-top:8px;padding-top:6px;border-top:1px solid rgba(0,0,0,0.08)"><span class="badge ${f.level}" style="margin-bottom:4px"><span class="dot ${f.level}"></span> ${esc(f.title)}</span><p class="traffic-reason" style="margin:4px 0 0">${esc(f.detail)}</p></div>`).join("")}</div>` : "";
    const tailoredHtml = tailoredPlan ? `<div class="traffic-card" style="margin-bottom:10px;border-left:4px solid #0d9488"><div class="traffic-heading">Momento &amp; Abbinamento</div><p style="margin:6px 0"><b>Momento:</b> ${esc(tailoredPlan.bestTiming)}</p><ul style="margin:4px 0 8px;padding-left:18px">${tailoredPlan.pairingSteps.map(step => `<li style="margin-bottom:4px">${esc(step)}</li>`).join("")}</ul><div style="padding:8px;border-radius:8px;background:rgba(13,148,136,0.09)"><b>${esc(tailoredPlan.recipe.title)}</b><div class="muted" style="margin-top:3px">${esc(tailoredPlan.recipe.steps)}</div></div></div>` : "";
    extraHtml = portionHtml + flagsHtml + tailoredHtml;
  } catch (e) {}
  host.innerHTML = renderManualNutrientsEditor(p) + extraHtml;
  bindManualNutrientsEvents();
}


function renderMicronutrientsSection(p) {
  if (typeof getMicronutrientProfile !== "function") return "";
  const prof = getMicronutrientProfile(p);
  const cm = p?._customMicronutrients || {};
  const tableHtml = prof ? `
    <div style="overflow-x:auto;margin-top:8px">
      <table class="compare-table" style="width:100%;font-size:0.88rem">
        <thead><tr><th style="width:28%">Voce</th><th>Valore / Profilo per 100 g (${esc(prof.source)})</th></tr></thead>
        <tbody>
          <tr><td><b>Acqua</b></td><td>${esc(prof.water)}</td></tr>
          <tr><td><b>Minerali</b></td><td>${esc(prof.minerals)}</td></tr>
          <tr><td><b>Vitamine</b></td><td>${esc(prof.vitamins)}</td></tr>
          <tr><td><b>Antiossidanti</b></td><td>${esc(prof.antioxidants)}</td></tr>
        </tbody>
      </table>
    </div>` : `<div class="muted" style="font-size:0.84rem;margin-top:6px">Prodotto non ancora nella lista base (frutta, verdura, frutta secca, pesce). Puoi inserire qui sotto acqua, minerali, vitamine e antiossidanti.</div>`;

  return `
    <div id="microBox" class="card" style="margin-top:12px;padding:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <b>Acqua, minerali, vitamine e antiossidanti</b>
        <button type="button" id="toggleMicroEditBtn" class="secondary" style="padding:4px 9px;font-size:0.78rem">Modifica / Inserisci</button>
      </div>
      ${tableHtml}
      <div id="microEditor" class="hidden" style="margin-top:10px;display:none;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px">
        <label style="font-size:0.8rem">Acqua<input id="microWater" type="text" value="${esc(cm.water || "")}" placeholder="es. 86 g/100 g"></label>
        <label style="font-size:0.8rem">Minerali<input id="microMinerals" type="text" value="${esc(cm.minerals || "")}" placeholder="es. Potassio 110 mg"></label>
        <label style="font-size:0.8rem">Vitamine<input id="microVitamins" type="text" value="${esc(cm.vitamins || "")}" placeholder="es. Vit. C 5 mg"></label>
        <label style="font-size:0.8rem">Antiossidanti<input id="microAntiox" type="text" value="${esc(cm.antioxidants || "")}" placeholder="es. Quercetina"></label>
        <div style="grid-column:1/-1;display:flex;gap:8px">
          <button type="button" id="saveMicroBtn" style="padding:6px 12px;font-size:0.84rem">Salva valori extra</button>
        </div>
      </div>
    </div>`;
}

function renderProduct(p) {
  const portion = Math.max(1, Math.min(2000, Number($("portion")?.value) || 100));
  const ev = evaluateProduct(p, portion);
  updateUnitPriceNote();
  ensurePhotoControls();
  const genreLabel = resolveGenre(p);
  if ($("name")) $("name").textContent = p.product_name_it || p.product_name || "Prodotto senza nome";
  if ($("brand")) $("brand").textContent = [p.brands, p.quantity, genreLabel, p.code ? `Cod. ${p.code}` : ""].filter(Boolean).join(" · ");

  const imgUrl = getEffectiveProductImage(p);
  if ($("heroPhotoBox") && $("prodImg")) {
    if (imgUrl) {
      $("prodImg").src = imgUrl;
      $("heroPhotoBox").classList.remove("hidden");
      $("prodImg").onclick = () => openImageModal(imgUrl, p.product_name_it || p.product_name);
    } else {
      $("prodImg").removeAttribute("src");
      $("heroPhotoBox").classList.add("hidden");
    }
  }
  const badge = $("overallBadge");
  if (badge) { badge.className = `badge ${ev.rankColor}`; badge.innerHTML = `<span class="dot ${ev.rankColor}"></span> ${ev.rankText}`; }

  renderSameCodeArchiveBanner(p);
  renderBetterInArchiveBanner(p, ev);

  if ($("trafficLights")) {
    $("trafficLights").innerHTML = `
      <div class="traffic-card"><div class="traffic-heading"><span class="dot ${ev.diabetes.color}"></span> Diabete / Glicemia</div><p class="traffic-status">${ev.diabetes.label}</p><p class="traffic-reason">${esc(ev.diabetes.reason)}</p></div>
      <div class="traffic-card"><div class="traffic-heading"><span class="dot ${ev.liver.color}"></span> Fegato grasso</div><p class="traffic-status">${ev.liver.label}</p><p class="traffic-reason">${esc(ev.liver.reason)}</p></div>`;
  }
  renderSmartCoachPanels(p, ev, portion);

  const rows = [["Energia kcal", ev.kcal, "kcal"], ["Grassi g", ev.fat, "g"], ["di cui grassi saturi g", ev.sat, "g"], ["Carboidrati g", ev.carbs, "g"], ["di cui zuccheri g", ev.sugars, "g"], ["Fibre g", ev.fiber, "g"], ["Proteine g", ev.protein, "g"], ["Sale g", ev.salt, "g"]];
  if ($("metrics")) {
    const perPortionHtml = rows.map(([l, v, u]) => `<div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px solid rgba(0,0,0,0.06)"><span>${esc(l)}</span><b>${fmt(per(v, portion), u)}</b></div>`).join("");
    const per100Html = rows.map(([l, v, u]) => `<div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px solid rgba(0,0,0,0.06)"><span>${esc(l)}</span><b>${fmt(v, u)}</b></div>`).join("");
    $("metrics").innerHTML = `
      <div class="metric" style="text-align:left"><small><b>Per porzione (${portion} g/ml)</b></small><div style="margin-top:6px;font-size:0.86rem">${perPortionHtml}</div></div>
      <div class="metric" style="text-align:left"><small><b>Per 100 g / 100 ml</b></small><div style="margin-top:6px;font-size:0.86rem">${per100Html}</div></div>`;
  }

  if ($("additivesBox")) {
    const ingRaw = `${p?.ingredients_text_it || ""} ${p?.ingredients_text || ""} ${p?.ingredients_text_de || ""}`.trim();
    const addList = Array.isArray(ev.additives) ? ev.additives : [];
    if (addList.length) {
      $("additivesBox").innerHTML = addList.map(a => {
        const color = a.risk === "none" ? "green" : a.risk === "limited" ? "orange" : "red";
        return `<div class="additive-row"><span><b>${esc(a.code)}</b> · ${esc(a.name)}</span><span class="badge ${color}">${esc(a.label)}</span></div>`;
      }).join("");
    } else {
      $("additivesBox").innerHTML = ingRaw
        ? `<p class="muted" style="margin:0">Nessun additivo rilevato nell'elenco ingredienti.</p>`
        : `<p class="muted" style="margin:0"><b>ingr. n.d. (da verificare in etichetta)</b>: incolla o scrivi gli ingredienti qui sotto e premi "Aggiorna additivi da ingredienti".</p>`;
    }
  }

  if ($("scaleDetail")) $("scaleDetail").classList.add("hidden");
  if ($("factorList")) {
    $("factorList").innerHTML = ev.factors.map((f, idx) => `<button type="button" class="item-btn" data-fidx="${idx}"><span><b>${f.positive ? "Favorevole" : "Da valutare"}:</b> ${esc(f.name)}</span><span><b>${esc(f.valueText)}</b> ▸</span></button>`).join("");
    $("factorList").querySelectorAll(".item-btn").forEach(btn => {
      btn.onclick = () => {
        const f = ev.factors[Number(btn.dataset.fidx)];
        const box = $("scaleDetail");
        if (!box) return;
        box.classList.remove("hidden");
        box.innerHTML = `<b>${esc(f.name)}: ${esc(f.valueText)} (porzione ${portion} g/ml)</b><div class="scale-bar"><div class="scale-pin" style="left:${f.pct}%"></div></div><div class="scale-labels"><span>${esc(f.minLabel)}</span><span>${esc(f.midLabel)}</span><span>${esc(f.maxLabel)}</span></div><p class="hint" style="margin:8px 0 0">${esc(f.note)}</p>`;
      };
    });
  }
  if ($("diabetes")) $("diabetes").innerHTML = `<p><b>Carboidrati porzione:</b> ${fmt(ev.pCarbs)} (di cui zuccheri ${fmt(ev.pSugars)}, fibre ${fmt(ev.pFiber)}, proteine ${fmt(ev.pProtein)}).</p>`;
  if ($("liver")) $("liver").innerHTML = `<p><b>Grassi porzione:</b> ${fmt(ev.pFat)} (di cui grassi saturi ${fmt(ev.pSat)}). Punteggio di merito: <b>${ev.rankPoints}/100</b> (${esc(ev.meritSummary)}).</p>`;
  const missing = [ev.kcal, ev.fat, ev.sat, ev.carbs, ev.sugars, ev.fiber, ev.protein, ev.salt].filter(x => x === null).length;
  if ($("warning")) { $("warning").classList.toggle("hidden", missing < 2 || ev.simpleFood); $("warning").textContent = "Valori nutrizionali parziali o assenti: verifica l'etichetta fisica e completa i campi se necessario."; }
  if ($("ingredients")) $("ingredients").value = p.ingredients_text_it || p.ingredients_text || "";
  if ($("result")) { $("result").classList.remove("hidden"); syncFreshQuickBoxVisibility(); $("result").scrollIntoView({ behavior: "smooth", block: "start" }); }

  // Riquadro acqua, minerali, vitamine e antiossidanti (solo informativo)
  try {
    const host = $("additivesBox") || $("scaleDetail") || $("result") || document.querySelector("#viewScan .card:last-child");
    if (host) {
      let wrap = document.getElementById("microHost");
      if (!wrap) {
        wrap = document.createElement("div");
        wrap.id = "microHost";
        host.insertAdjacentElement("afterend", wrap);
      }
      wrap.innerHTML = renderMicronutrientsSection(p);
      const tBtn = document.getElementById("toggleMicroEditBtn");
      const ed = document.getElementById("microEditor");
      if (tBtn && ed) {
        tBtn.onclick = () => {
          const isHidden = ed.style.display === "none";
          ed.style.display = isHidden ? "grid" : "none";
          ed.classList.toggle("hidden", !isHidden);
        };
      }
      const sBtn = document.getElementById("saveMicroBtn");
      if (sBtn) {
        sBtn.onclick = () => {
          const custom = {
            water: (document.getElementById("microWater")?.value || "").trim(),
            minerals: (document.getElementById("microMinerals")?.value || "").trim(),
            vitamins: (document.getElementById("microVitamins")?.value || "").trim(),
            antioxidants: (document.getElementById("microAntiox")?.value || "").trim()
          };
          p._customMicronutrients = custom;
          if (currentProduct) currentProduct._customMicronutrients = custom;
          const entryId = currentEntryId || makeEntryId(p.code, $("storeInput")?.value.trim() || "");
          const arch = getArchive();
          const idx = arch.findIndex(x => String(x.id) === String(entryId));
          if (idx !== -1) {
            arch[idx].customMicronutrients = custom;
            arch[idx].raw = { ...(arch[idx].raw || {}), _customMicronutrients: custom };
            localStorage.setItem(STORAGE_KEY, JSON.stringify(arch));
          }
          renderProduct(p);
        };
      }
    }
  } catch (e) {
    console.warn("microHost render error:", e);
  }
}

function saveCurrentToArchive(silent = false) {
  if (!currentProduct) return;
  const newTitle = $("edTitle") ? $("edTitle").value.trim() : "";
  const newBrand = $("edBrand") ? $("edBrand").value.trim() : undefined;
  sanitizeManualOverrides(currentProduct, newTitle, newBrand);
  if ($("ingredients")) {
    const ingVal = $("ingredients").value.trim();
    currentProduct.ingredients_text_it = ingVal;
    currentProduct.ingredients_text = ingVal;
    currentProduct._origIngredientsText = ingVal;
  }
  const parseOpt = id => {
    const el = $(id);
    if (!el) return undefined;
    const raw = el.value;
    if (raw === undefined || String(raw).trim() === "") return null;
    const num = Number(String(raw).replace(",", "."));
    return Number.isFinite(num) ? num : null;
  };
  const edKcal = parseOpt("edKcal");
  if (edKcal !== undefined) {
    currentProduct._manualEdited = true;
    currentProduct.nutriments = {
      "energy-kcal_100g": edKcal,
      fat_100g: parseOpt("edFat") ?? null,
      "saturated-fat_100g": parseOpt("edSat") ?? null,
      carbohydrates_100g: parseOpt("edCarbs") ?? null,
      sugars_100g: parseOpt("edSugars") ?? null,
      fiber_100g: parseOpt("edFiber") ?? null,
      proteins_100g: parseOpt("edProtein") ?? null,
      salt_100g: parseOpt("edSalt") ?? null,
      alcohol_100g: parseOpt("edAlcohol") ?? null
    };
  }
  const portion = Math.max(1, Math.min(2000, Number($("portion")?.value) || 100));
  const packWeight = parseFloat($("packWeight")?.value) || null;
  const price = parseFloat($("priceInput")?.value) || null;
  const store = $("storeInput")?.value.trim() || "";
  try { if (store) localStorage.setItem(LAST_STORE_KEY, store); } catch (e) {}
  const entryId = makeEntryId(currentProduct.code, store);
  currentEntryId = entryId;
  const ev = evaluateProduct(currentProduct, portion);
  const genre = resolveGenre(currentProduct);
  const archive = getArchive().filter(x => String(x.id) !== String(entryId));
  const hasCustomDataUrl = Boolean(!currentProduct._photoRemoved && currentProduct._customImg && String(currentProduct._customImg).startsWith("data:image/"));
  if (hasCustomDataUrl) {
    idbPutPhoto(entryId, currentProduct._customImg);
  }
  const fallbackUrl = currentProduct._photoRemoved ? "" : (currentProduct.image_front_url || currentProduct.image_url || "");
  const cleanRaw = { ...currentProduct };
  delete cleanRaw._customImg;
  archive.unshift({
    id: entryId, code: currentProduct.code,
    name: currentProduct.product_name_it || currentProduct.product_name || "Prodotto",
    brand: currentProduct.brands || "", genre,
    img: fallbackUrl,
    customImg: null,
    hasIdbPhoto: hasCustomDataUrl || Boolean(!currentProduct._photoRemoved && photoCache.has(String(entryId))),
    photoRemoved: Boolean(currentProduct._photoRemoved),
    portion, packWeight, price, store,
    _manualEdited: Boolean(currentProduct._manualEdited),
    rankColor: ev.rankColor, rankText: ev.rankText, rankPoints: ev.rankPoints,
    additives: ev.additives,
    customNutriments: buildCustomNutrientsSnapshot(currentProduct),
    raw: cleanRaw
  });
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(archive)); } catch (e) { alert("Salvataggio non riuscito: esporta un backup e libera spazio."); return; }
  manualSaveFeedback = store ? `Salvato in archivio per ${store}!` : "Salvato in archivio!";
  renderProduct(currentProduct);
  if (!silent) alert(store ? `Prodotto salvato in archivio per ${store}!` : "Prodotto salvato in archivio!");
}

function deleteArchiveItemsByIds(idsToDelete) {
  const idSet = new Set(Array.from(idsToDelete).map(String));
  if (!idSet.size) return;
  const nextArchive = getArchive().filter(x => !idSet.has(String(x.id)));
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(nextArchive)); } catch (e) { alert("Eliminazione non riuscita."); return; }
  idSet.forEach(id => selectedIds.delete(id));
  if (selectedIds.size < 2) $("compareBox")?.classList.add("hidden");
  renderArchive();
}

function updateCompareButtons() {
  const count = selectedIds.size;
  if ($("compareBtn")) { $("compareBtn").disabled = count < 2; $("compareBtn").textContent = `Confronta selezionati (${count})`; }
  if ($("deleteSelectedBtn")) { $("deleteSelectedBtn").classList.toggle("hidden", count === 0); $("deleteSelectedBtn").textContent = `Elimina selezionati (${count})`; }
  if ($("resetCompareBtn")) $("resetCompareBtn").classList.toggle("hidden", count === 0);
}

function updateStoreFilterDropdown(list) {
  const select = $("storeFilter");
  if (!select) return;
  const prev = select.value;
  const stores = [...new Set(list.map(x => String(x.store || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "it"));
  select.innerHTML = `<option value="">Tutti i supermercati</option>` + stores.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join("");
  if (stores.includes(prev)) select.value = prev;
}

function renderArchive() {
  const rawList = getArchive();
  updateStoreFilterDropdown(rawList);
  initFreshQuickAdd();
  const box = $("archiveList");
  if (!box) return;
  updateCompareButtons();

  const q = ($("archiveSearch")?.value || "").trim().toLowerCase();
  const storeFilter = $("storeFilter")?.value || "";
  const filteredRaw = rawList.filter(item => {
    const hay = `${item.name || ""} ${item.brand || ""} ${item.code || ""} ${item.store || ""}`.toLowerCase();
    return (!q || hay.includes(q)) && (!storeFilter || String(item.store || "").trim() === storeFilter);
  });

  if (!filteredRaw.length) {
    box.innerHTML = rawList.length
      ? `<p class="muted">Nessun prodotto corrisponde ai filtri.</p>`
      : `<p class="muted">Nessun prodotto salvato. Scansiona un codice e premi "Salva in Archivio".</p>`;
    return;
  }

  const enriched = filteredRaw.map(item => {
    const prod = hydrateProductState(item.raw, item, item.code);
    const ev = evaluateProduct(prod, item.portion || 100);
    const isFresh = Boolean(item._freshReference || prod?._freshReference || String(item.code || prod?.code || "").startsWith("FRESH_")); const cand = { ...prod, genre: isFresh ? (item.genre || prod?.genre || "Frutta e Verdura") : "", _freshReference: isFresh, code: item.code || prod?.code || "", product_name_it: item.name || prod.product_name_it || "", product_name: item.name || prod.product_name || "", brands: item.brand || prod.brands || "" };
    const computed = resolveGenre(cand); const genre = computed === "Altro" && item.genre ? item.genre : computed;
    const subRank = typeOrder(item.name, genre).rank;
    const displayImg = getEffectiveProductImage(prod, item.id) || (item.photoRemoved ? "" : (item.img || ""));
    return { item, prod, ev, genre, subRank, displayImg };
  });

  if (archiveSortMode === "merit") {
    enriched.sort((a, b) => b.ev.rankPoints - a.ev.rankPoints);
  } else {
    enriched.sort((a, b) => {
      const idxA = SECTION_ORDER.indexOf(a.genre), idxB = SECTION_ORDER.indexOf(b.genre);
      const posA = idxA === -1 ? SECTION_ORDER.length : idxA;
      const posB = idxB === -1 ? SECTION_ORDER.length : idxB;
      if (posA !== posB) return posA - posB;
      if (a.subRank !== b.subRank) return a.subRank - b.subRank;
      return b.ev.rankPoints - a.ev.rankPoints;
    });
  }

  const renderRow = ({ item, prod, ev, genre, displayImg }) => {
    const checked = selectedIds.has(String(item.id)) ? "checked" : "";
    const packLabel = item.packWeight ? ` · conf. ${item.packWeight} g/ml` : "";
    const unitPriceTxt = (item.price && item.packWeight) ? ` · <b style="color:#0f5132">${fmtEuro((item.price / item.packWeight) * 1000)}/kg-l</b>` : "";
    const priceInfo = item.price ? ` · <b>${fmtEuro(item.price)}</b>${packLabel}${unitPriceTxt}${priceAge(item)}` : packLabel;
    const storeInfo = item.store ? ` · <b>${esc(item.store)}</b>` : "";
    return `
      <div class="archive-item">
        <input type="checkbox" class="cmp-check" data-id="${esc(item.id)}" ${checked} aria-label="Seleziona prodotto">
        ${displayImg ? `<img src="${esc(displayImg)}" class="prod-thumb" alt="">` : `<div class="prod-thumb"></div>`}
        <div class="archive-body" data-id="${esc(item.id)}">
          <b>${esc(item.name || "Prodotto")}</b>
          <div class="muted">${esc(item.brand || "")} · ${esc(genre)}${storeInfo} · porz. ${item.portion || 100} g/ml${priceInfo}</div>
          <div class="muted" style="margin-top:3px;font-size:0.83rem">Carbo ${fmt(ev.pCarbs)} · Zuccheri ${fmt(ev.pSugars)} · Fibre ${fmt(ev.pFiber)} · Saturi ${fmt(ev.pSat)}</div>
          <div class="muted" style="margin-top:2px;font-size:0.83rem"><b>Additivi:</b> ${formatAdditivesInline(prod, ev, true)}</div>
          <span class="badge ${ev.rankColor}" style="margin-top:5px"><span class="dot ${ev.rankColor}"></span> ${esc(ev.rankText)}</span>
        </div>
        <button type="button" class="secondary del-single-btn" data-id="${esc(item.id)}" style="padding:5px 8px;font-size:0.8rem;flex-shrink:0">Elimina</button>
      </div>`;
  };

  if (archiveSortMode === "genre") {
    const groups = new Map();
    for (const entry of enriched) {
      const gKey = SECTION_ORDER.includes(entry.genre) ? entry.genre : "Altro";
      if (!groups.has(gKey)) groups.set(gKey, []);
      groups.get(gKey).push(entry);
    }
    const orderedKeys = [
      ...SECTION_ORDER.filter(k => groups.has(k)),
      ...Array.from(groups.keys()).filter(k => !SECTION_ORDER.includes(k))
    ];
    const navHtml = `<div class="section-jump-bar" style="display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px">${
      orderedKeys.map((gName, i) => {
        const cnt = (groups.get(gName) || []).length;
        return `<button type="button" class="secondary sec-jump-btn" data-sec-idx="${i}" style="padding:4px 9px;font-size:0.78rem">${esc(gName)} (${cnt})</button>`;
      }).join("")
    }</div>`;
    box.innerHTML = navHtml + orderedKeys.map((gName, i) => {
      const entries = groups.get(gName) || [];
      return `<div id="archiveSec_${i}" style="margin-bottom:16px;scroll-margin-top:12px"><h4 style="margin:0 0 6px">${esc(gName)} (${entries.length})</h4>${entries.map((e, n) => typeHead(gName, entries.map(x => x.item.name), n) + renderRow(e)).join("")}</div>`;
    }).join("");
    box.querySelectorAll(".sec-jump-btn").forEach(btn => {
      btn.onclick = () => {
        const target = document.getElementById(`archiveSec_${btn.dataset.secIdx}`);
        if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      };
    });
  } else {
    box.innerHTML = enriched.map(renderRow).join("");
  }
  if ($("archiveMsg")) {
    const modeLabel = archiveSortMode === "merit" ? "punteggio decrescente" : "ordine merceologico";
    $("archiveMsg").textContent = `Visualizzati ${enriched.length} prodotti · Ordinamento: ${modeLabel}.`;
  }

  box.querySelectorAll(".cmp-check").forEach(cb => {
    cb.onchange = () => {
      if (cb.checked) selectedIds.add(String(cb.dataset.id));
      else selectedIds.delete(String(cb.dataset.id));
      updateCompareButtons();
    };
  });
  box.querySelectorAll(".del-single-btn").forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      if (confirm("Vuoi eliminare questo prodotto dall'archivio?")) deleteArchiveItemsByIds([btn.dataset.id]);
    };
  });
  const openEntryById = idStr => {
    const list = getArchive();
    let found = list.find(x => String(x.id) === String(idStr));
    if (!found) {
      found = list.find(x => String(x.code || "") === String(idStr));
    }
    if (found) openSavedArchiveEntry(found);
  };
  box.querySelectorAll(".archive-body").forEach(el => {
    el.style.touchAction = "manipulation";
    el.addEventListener("click", ev => {
      ev.preventDefault();
      ev.stopPropagation();
      openEntryById(el.dataset.id);
    });
  });
}

function buildComparisonVerdict(rankedItems) {
  const top = rankedItems[0];
  const runnerUp = rankedItems[1];
if (runnerUp.ev.rankColor === "grey") return `<div class="verdict-box">Dati insufficienti per scegliere: completa le schede grigie.</div>`;
  const highRiskTop = (top.ev.additives || []).filter(a => a.risk === "high").length;
  const highRiskRun = (runnerUp.ev.additives || []).filter(a => a.risk === "high").length;

  const qScore = (ev) => {
    const colors = [ev.diabetes?.color, ev.liver?.color];
    let s = 0;
    for (const c of colors) {
      if (c === "green") s += 2;
      else if (c === "orange") s += 1;
      else if (c === "red") s -= 2;
    }
    return s;
  };

  const topQ = qScore(top.ev);
  const runQ = qScore(runnerUp.ev);
  const topHasNd = top.additivesSummary.includes("n.d.");
  const runHasNd = runnerUp.additivesSummary.includes("n.d.");
  const scoreDiff = top.ev.rankPoints - runnerUp.ev.rankPoints;

  const tieAtTop = rankedItems.filter(
    x => Math.abs(x.ev.rankPoints - top.ev.rankPoints) <= 2 && qScore(x.ev) === topQ
  );
  if (tieAtTop.length > 1) {
    const withPrice = tieAtTop.filter(x => x.validPrice !== null);
    if (withPrice.length > 0) {
      withPrice.sort((a, b) => (a.pricePerKg ?? a.validPrice) - (b.pricePerKg ?? b.validPrice));
      const cheapest = withPrice[0];
      const cheapestLabel = cheapest.pricePerKg
        ? `${fmtEuro(cheapest.pricePerKg)}/kg-l (${fmtEuro(cheapest.validPrice)})`
        : fmtEuro(cheapest.validPrice);
      return `<div class="verdict-box">
        <div><b>Sostanziale parità metabolica (${tieAtTop.map(x => `${x.ev.rankPoints}/100`).join(" vs ")}):</b> stessi semafori (${esc(top.ev.diabetes?.color)}/${esc(top.ev.liver?.color)}) e scarto &le; 2 punti; a parità di profilo prevale <b>${esc(cheapest.item.name)}</b> per prezzo (${cheapestLabel}).</div>
      </div>`;
    }
  }

  const reasons = [];
  if (topQ > runQ) {
    reasons.push(`semafori più favorevoli su entrambi i distretti (${esc(top.ev.diabetes?.color)}/${esc(top.ev.liver?.color)} vs ${esc(runnerUp.ev.diabetes?.color)}/${esc(runnerUp.ev.liver?.color)})`);
  } else if (topQ === runQ && scoreDiff > 0) {
    reasons.push(`punteggio merito superiore (+${scoreDiff} pt)`);
  }

  if (!topHasNd && runHasNd) {
    reasons.push(`ingredienti verificati in scheda (l\x27altro ha etichetta n.d.)`);
  }

  if (top.ev.pSugars !== null && runnerUp.ev.pSugars !== null) {
    const diffSug = top.ev.pSugars - runnerUp.ev.pSugars;
    if (diffSug <= -0.2) {
      reasons.push(`meno zuccheri (${fmt(top.ev.pSugars)} vs ${fmt(runnerUp.ev.pSugars)})`);
    } else if (diffSug >= 0.2) {
      reasons.push(`scarto zuccheri trascurabile (+${diffSug.toLocaleString("it-IT", { maximumFractionDigits: 1 })} g: ${fmt(top.ev.pSugars)} vs ${fmt(runnerUp.ev.pSugars)})`);
    }
  }
  if (top.ev.pSat !== null && runnerUp.ev.pSat !== null && top.ev.pSat - runnerUp.ev.pSat <= -0.2) {
    reasons.push(`meno grassi saturi (${fmt(top.ev.pSat)} vs ${fmt(runnerUp.ev.pSat)})`);
  }
  if (top.ev.pFiber !== null && runnerUp.ev.pFiber !== null && top.ev.pFiber - runnerUp.ev.pFiber >= 0.3) {
    reasons.push(`più fibre (${fmt(top.ev.pFiber)} vs ${fmt(runnerUp.ev.pFiber)})`);
  }
  if (highRiskTop < highRiskRun) {
    reasons.push(`meno additivi ad alto rischio`);
  }

  let caveat = "";
  if (top.ev.pSugars !== null && runnerUp.ev.pSugars !== null && top.ev.pSugars - runnerUp.ev.pSugars >= 0.2) {
    caveat = ` Nota: ${esc(runnerUp.item.name)} ha ${fmt(runnerUp.ev.pSugars)} g di zuccheri contro ${fmt(top.ev.pSugars)} g, ma resta dietro per i semafori/verificabilità.`;
  }

  const body = reasons.length ? reasons.join("; ") : "profilo complessivo più equilibrato sui parametri metabolici";
  return `<div class="verdict-box">
    <div><b>Più adatto per diabete tipo 2 e fegato grasso:</b> <b>${esc(top.item.name)}</b> (${top.ev.rankPoints}/100), davanti a <b>${esc(runnerUp.item.name)}</b> (${runnerUp.ev.rankPoints}/100).</div>
    <div class="muted" style="margin-top:4px"><b>Motivazione:</b> ${body}.${caveat}</div>
  </div>`;
}

function per100(item, key) {
const v = hydrateProductState(item.raw, item, item.code).nutriments?.[key];
return v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? "non indicato" : `${Number(v).toLocaleString("it-IT", { maximumFractionDigits: 2 })} g`;
}
function renderComparison() {
  const items = getArchive()
    .filter(x => selectedIds.has(String(x.id)))
    .map(item => {
      const prod = hydrateProductState(item.raw, item, item.code);
      const ev = evaluateProduct(prod, item.portion || 100);
      const validPrice = (typeof item.price === "number" && item.price > 0) ? item.price : (parseFloat(item.price) > 0 ? parseFloat(item.price) : null);
      const pricePerKg = (validPrice && item.packWeight) ? (validPrice / item.packWeight) * 1000 : null;
      return { item, ev, validPrice, pricePerKg, additivesSummary: formatAdditivesInline(prod, ev, false) };
    });
items.splice(0, items.length, ...sortByChoice(items));
  if (items.length < 2) return;
  const box = $("compareBox");
  if (!box) return;
  box.classList.remove("hidden");

  const minUnitPriceByScore = {};
  items.forEach(({ ev, validPrice, pricePerKg }) => {
    const unitVal = pricePerKg ?? validPrice;
    if (unitVal !== null && (minUnitPriceByScore[ev.rankPoints] === undefined || unitVal < minUnitPriceByScore[ev.rankPoints])) {
      minUnitPriceByScore[ev.rankPoints] = unitVal;
    }
  });

  box.innerHTML = `
    <h3 style="margin-top:0">Confronto diretto (${items.length} prodotti)</h3>
    ${buildComparisonVerdict(items)}
    <div class="compare-wrap">
      <table class="compare-table">
        <thead><tr><th>Parametro</th>${items.map(({ item }, idx) => `<th><span style="display:inline-block;padding:1px 6px;border-radius:999px;background:#0f5132;color:#fff;font-size:0.75rem;margin-bottom:3px">${idx + 1}°</span><br>${esc(item.name)}<br><small class="muted">${esc(item.brand)}${item.store ? ` · ${esc(item.store)}` : ""}</small></th>`).join("")}</tr></thead>
        <tbody>
          <tr><td><b>Punteggio merito</b></td>${items.map(({ ev }) => `<td><span class="badge ${ev.rankColor}">${ev.rankPoints}/100</span></td>`).join("")}</tr>
          <tr><td><b>Diabete / Fegato</b></td>${items.map(({ ev }) => `<td><span class="dot ${ev.diabetes.color}"></span> ${({green:"verde",orange:"giallo",red:"rosso",grey:"mancano dati"})[ev.diabetes.color]} · <span class="dot ${ev.liver.color}"></span> ${({green:"verde",orange:"giallo",red:"rosso",grey:"mancano dati"})[ev.liver.color]}</td>`).join("")}</tr>
          <tr><td><b>Prezzo (kg/l)</b></td>${items.map(({ item, ev, validPrice, pricePerKg }) => {
            if (validPrice === null) return `<td>—</td>`;
            const unitVal = pricePerKg ?? validPrice;
            const isBest = minUnitPriceByScore[ev.rankPoints] === unitVal;
            const packTxt = item.packWeight ? ` · conf. ${item.packWeight} g/ml` : "";
            return `<td${isBest ? ` style="background:#ecfdf5;font-weight:600"` : ""}>${pricePerKg ? `<b>${fmtEuro(pricePerKg)}/kg-l</b><br><small class="muted">${fmtEuro(validPrice)}${packTxt}</small>` : `<b>${fmtEuro(validPrice)}</b><small class="muted">${packTxt}</small>`}</td>`;
          }).join("")}</tr>
          <tr><td><b>Carboidrati / 100 g</b></td>${items.map(({ item }) => `<td>${per100(item, "carbohydrates_100g")}</td>`).join("")}</tr>
          <tr><td><b>Zuccheri / 100 g</b></td>${items.map(({ item }) => `<td>${per100(item, "sugars_100g")}</td>`).join("")}</tr>
          <tr><td><b>Fibre / 100 g</b></td>${items.map(({ item }) => `<td>${per100(item, "fiber_100g")}</td>`).join("")}</tr>
          <tr><td><b>Proteine / 100 g</b></td>${items.map(({ item }) => `<td>${per100(item, "proteins_100g")}</td>`).join("")}</tr>
          <tr><td><b>Saturi / 100 g</b></td>${items.map(({ item }) => `<td>${per100(item, "saturated-fat_100g")}</td>`).join("")}</tr>
          <tr><td><b>Sale / 100 g</b></td>${items.map(({ item }) => `<td>${per100(item, "salt_100g")}</td>`).join("")}</tr>
          <tr><td><b>Additivi</b></td>${items.map(({ additivesSummary }) => `<td>${additivesSummary}</td>`).join("")}</tr>
        </tbody>
      </table>
    </div>`;
}

function unitPriceOf(price, weight) {
const p = parseFloat(price), w = parseFloat(weight);
return p > 0 && w > 0 ? (p / w) * 1000 : null;
}
function sortByChoice(list) {
const order = { green: 0, orange: 1, red: 2, grey: 3 };
const rest = [...list].sort((a, b) => order[a.ev.rankColor] - order[b.ev.rankColor] || b.ev.rankPoints - a.ev.rankPoints);
const out = [];
while (rest.length) {
const top = rest[0];
const tie = rest.filter(x => x.ev.rankColor === top.ev.rankColor && x.ev.rankPoints === top.ev.rankPoints);
rest.splice(0, tie.length);
tie.sort((a, b) => (unitPriceOf(a.item.price, a.item.packWeight) ?? Infinity) - (unitPriceOf(b.item.price, b.item.packWeight) ?? Infinity));
out.push(...tie);
}
return out;
}
function renderRanking() {
  const all = getArchive().map(item => {
    const prod = hydrateProductState(item.raw, item, item.code);
    return { item, ev: evaluateProduct(prod, item.portion || 100), displayImg: getEffectiveProductImage(prod, item.id) || (item.photoRemoved ? "" : (item.img || "")) };
  });
const genreOf = x => x.item.genre || "Altro";
const list = [...new Set(all.map(genreOf))].sort().flatMap(g => {
const inGenre = all.filter(x => genreOf(x) === g);
return [...new Set(inGenre.map(x => typeOrder(x.item.name, g).rank))].sort((a, b) => a - b).flatMap(r => sortByChoice(inGenre.filter(x => typeOrder(x.item.name, g).rank === r)));
});
  const box = $("rankList");
  if (!box) return;
  if (!list.length) { box.innerHTML = `<p class="muted">Salva almeno un prodotto in Archivio per vedere la classifica.</p>`; return; }
  box.innerHTML = list.map(({ item, ev, displayImg }, idx) => {
const genre = item.genre || "Altro";
const first = idx === 0 || (list[idx - 1].item.genre || "Altro") !== genre;
const pos = list.slice(0, idx + 1).filter(x => (x.item.genre || "Altro") === genre && typeOrder(x.item.name, genre).rank === typeOrder(item.name, genre).rank).length;
const names = list.filter(x => (x.item.genre || "Altro") === genre).map(x => x.item.name);
const unit = unitPriceOf(item.price, item.packWeight);
return `${first ? `<h3>${esc(genre)}</h3>` : ""}${typeHead(genre, names, list.slice(0, idx).filter(x => (x.item.genre || "Altro") === genre).length)}
    <div class="archive-item">
      <b style="font-size:1.1rem;width:28px">#${pos}</b>
      ${displayImg ? `<img src="${esc(displayImg)}" class="prod-thumb" alt="">` : `<div class="prod-thumb"></div>`}
      <div class="archive-body" data-id="${esc(item.id)}">
        <b>${esc(item.name)}</b>
        <div class="muted">${esc(item.brand)}${item.store ? ` · ${esc(item.store)}` : ""}${item.price ? ` · ${fmtEuro(item.price)}` : ""}${unit ? ` · ${fmtEuro(unit)}/kg-l` : ""}${priceAge(item)}</div>
        <span class="badge ${ev.rankColor}" style="margin-top:4px"><span class="dot ${ev.rankColor}"></span> ${esc(ev.rankText)}</span>
      </div>
    </div>`;
}).join("");
  box.querySelectorAll(".archive-body").forEach(el => {
    el.onclick = () => {
      const found = getArchive().find(x => String(x.id) === String(el.dataset.id));
      if (found) openSavedArchiveEntry(found);
    };
  });
}

async function loadAlternatives() {
  const box = $("altList");
  if (!box) return;
  if (!currentProduct) {
    box.innerHTML = `<p class="muted">Scansiona o apri prima un prodotto dall'Archivio per vedere le alternative migliori.</p>`;
    return;
  }
  const portion = Math.max(1, Math.min(2000, Number($("portion")?.value) || 100));
  const curEv = evaluateProduct(currentProduct, portion);
  const genre = resolveGenre(currentProduct);
  const subtype = resolveSubtype(currentProduct);
  const code = String(currentProduct?.code || "").trim();

  const betterInArchive = getArchive()
    .filter(item => String(item.code || "").trim() !== code)
    .map(item => {
      const prod = hydrateProductState(item.raw, item, item.code);
      const candObj = { ...prod, genre: item.genre || prod.genre || "", product_name_it: item.name || prod.product_name_it || "", product_name: item.name || prod.product_name || "", brands: item.brand || prod.brands || "" };
      const ev = evaluateProduct(prod, item.portion || 100);
      return { item, ev, itemGenre: resolveGenre(candObj), itemSubtype: resolveSubtype(candObj), prod };
    })
    .filter(c => areProductsComparable(currentProduct, genre, subtype, c.prod, c.itemGenre, c.itemSubtype) && c.ev.rankPoints > curEv.rankPoints)
    .sort((a, b) => b.ev.rankPoints - a.ev.rankPoints);

  const catKey = typeof detectProductCategoryKey === "function" ? detectProductCategoryKey(currentProduct) : "general";
  const curatedAlts = (typeof ITALIAN_SUPERMARKET_ALTERNATIVES !== "undefined"
    ? (ITALIAN_SUPERMARKET_ALTERNATIVES[catKey] || ITALIAN_SUPERMARKET_ALTERNATIVES.general || [])
    : []);

  let html = `<div class="muted" style="margin-bottom:8px">Prodotto attuale: <b>${esc(currentProduct.product_name_it || currentProduct.product_name || "Prodotto")}</b> (${curEv.rankPoints}/100 · ${esc(genre)})</div>`;

  if (betterInArchive.length > 0) {
    html += `<h4 style="margin:8px 0 6px">Migliori già salvati in Archivio (${betterInArchive.length})</h4>`;
    html += betterInArchive.map(c => {
      const storeTxt = c.item.store ? ` · <b>${esc(c.item.store)}</b>` : "";
      const priceTxt = c.item.price ? ` · ${fmtEuro(Number(c.item.price))}` : "";
      return `<div class="archive-item" style="cursor:pointer" data-open-id="${esc(c.item.id)}">
        <div style="flex:1">
          <b>${esc(c.item.name || "Prodotto")}</b>
          <div class="muted">${esc(c.item.brand || "")}${storeTxt}${priceTxt} · Zuccheri ${fmt(c.ev.pSugars)} · Fibre ${fmt(c.ev.pFiber)}</div>
          <span class="badge ${c.ev.rankColor}" style="margin-top:4px"><span class="dot ${c.ev.rankColor}"></span> ${esc(c.ev.rankText)}</span>
        </div>
      </div>`;
    }).join("");
  } else {
    html += `<p class="muted">Nessun prodotto in Archivio con punteggio superiore a <b>${curEv.rankPoints}/100</b> per questo confronto.</p>`;
  }

  if (curatedAlts.length > 0) {
    html += `<h4 style="margin:12px 0 6px">Opzioni consigliate nella categoria (${esc(genre)})</h4>`;
    html += curatedAlts.map((alt, idx) => `<div class="archive-item" style="flex-direction:column;align-items:flex-start"><b>${idx + 1}. ${esc(alt.name)}</b><div class="muted">${esc(alt.benefit)}</div></div>`).join("");
  }

  box.innerHTML = html;
  box.querySelectorAll("[data-open-id]").forEach(el => {
    el.onclick = () => {
      const target = getArchive().find(x => String(x.id) === String(el.dataset.openId));
      if (target) openSavedArchiveEntry(target);
    };
  });
}

function exportArchiveJson() {
  try {
    const items = getArchive();
    const data = { app: "Spesa Consapevole", formatVersion: 1, exportedAt: new Date().toISOString(), products: items };
    const jsonStr = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonStr], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "spesa-consapevole-backup.json";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try {
        a.remove();
        URL.revokeObjectURL(url);
      } catch (e) {}
    }, 15000);
    if ($("archiveMsg")) {
      $("archiveMsg").textContent = `Backup JSON esportato (${items.length} prodotti, ${Math.max(1, Math.round(blob.size / 1024))} KB).`;
    }
  } catch (e) {
    if ($("archiveMsg")) $("archiveMsg").textContent = "Errore durante l'esportazione JSON.";
  }
}

async function importArchiveJson(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const incoming = Array.isArray(data.products) ? data.products : (Array.isArray(data) ? data : null);
    if (!incoming) throw new Error("File JSON non valido.");
    if (!confirm(`Importare ${incoming.length} prodotti? I prodotti già presenti con altro codice o negozio non verranno cancellati.`)) return;
    const current = getArchive();
    const map = new Map(current.map(x => [String(x.id), x]));
    for (const item of normalizeArchiveItems(incoming)) {
      map.set(String(item.id), item);
    }
    const importedList = Array.from(map.values());
    for (const item of importedList) {
      const inlineImg = (typeof item.customImg === "string" && item.customImg.startsWith("data:image/"))
        ? item.customImg
        : ((typeof item.img === "string" && item.img.startsWith("data:image/")) ? item.img : "");
      if (inlineImg) {
        await idbPutPhoto(item.id, inlineImg);
        item.customImg = null;
        item.hasIdbPhoto = true;
        if (typeof item.img === "string" && item.img.startsWith("data:image/")) item.img = "";
        if (item.raw && typeof item.raw._customImg === "string") delete item.raw._customImg;
      }
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(importedList));
    if ($("archiveMsg")) $("archiveMsg").textContent = `Importazione completata (${incoming.length} elementi letti).`;
    renderArchive();
  } catch (e) {
    if ($("archiveMsg")) $("archiveMsg").textContent = e.message || "Errore durante l'importazione JSON.";
  } finally {
    if ($("importJsonFile")) $("importJsonFile").value = "";
  }
}

async function startScan(silent = false) {
  if (isStartingScan) return;
  isStartingScan = true;
  const msg = $("scanMsg"), video = $("camera");
  try {
    if (!navigator.mediaDevices?.getUserMedia) { if (msg) msg.textContent = "Fotocamera non disponibile: digita il codice qui sotto."; return; }
    if (!("BarcodeDetector" in window)) { if (msg) msg.textContent = "Scansione automatica non supportata: digita il codice qui sotto."; return; }
    stopScan();
    const desiredFormats = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "itf"];
    try {
      const supported = (typeof BarcodeDetector.getSupportedFormats === "function")
        ? await BarcodeDetector.getSupportedFormats()
        : desiredFormats;
      const useFormats = desiredFormats.filter(f => supported.includes(f));
      detector = new BarcodeDetector({ formats: useFormats.length ? useFormats : ["ean_13", "ean_8", "upc_a", "upc_e"] });
    } catch (_) {
      detector = new BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e"] });
    }
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
        focusMode: { ideal: "continuous" }
      },
      audio: false
    });
    if (!video) return;
    video.srcObject = stream;
    await video.play();
    if ($("start")) $("start").disabled = true;
    if ($("stop")) $("stop").disabled = false;
    if (msg) msg.textContent = "Inquadra il codice a barre nel riquadro.";
    timer = setInterval(async () => {
      if (!video || video.readyState < 2 || !detector) return;
      try {
        const found = await detector.detect(video);
        if (found && found.length) {
          const code = found[0].rawValue;
          if ($("barcode")) $("barcode").value = code;
          stopScan();
          findProduct(code);
        }
      } catch (e) {}
    }, 350);
  } catch (e) {
    if (msg) msg.textContent = silent ? "Tocca 'Avvia fotocamera' per inquadrare oppure digita il codice." : "Permesso fotocamera negato. Inserisci il codice manualmente.";
    stopScan();
  } finally {
    isStartingScan = false;
  }
}

function stopScan() {
  if (timer) { clearInterval(timer); timer = null; }
  if (stream) { try { stream.getTracks().forEach(t => t.stop()); } catch (e) {} stream = null; }
  if ($("camera")) { try { $("camera").srcObject = null; } catch (e) {} }
  if ($("start")) $("start").disabled = false;
  if ($("stop")) $("stop").disabled = true;
}

bindTabs();
if ($("start")) $("start").onclick = () => startScan(false);
if ($("stop")) $("stop").onclick = stopScan;
if ($("search")) $("search").onclick = () => findProduct($("barcode")?.value.trim() || "");
if ($("barcode")) $("barcode").addEventListener("keydown", e => { if (e.key === "Enter") findProduct($("barcode").value.trim()); });
if ($("portion")) $("portion").addEventListener("input", () => { if (currentProduct) renderProduct(currentProduct); });
if ($("packWeight")) $("packWeight").addEventListener("input", () => { updateUnitPriceNote(); if (currentProduct) renderSameCodeArchiveBanner(currentProduct); });
if ($("priceInput")) $("priceInput").addEventListener("input", () => { updateUnitPriceNote(); if (currentProduct) renderSameCodeArchiveBanner(currentProduct); });
if ($("storeInput")) $("storeInput").addEventListener("input", () => {
  const s = $("storeInput").value.trim();
  if (s) { try { localStorage.setItem(LAST_STORE_KEY, s); } catch (e) {} }
  if (currentProduct) {
    renderSameCodeArchiveBanner(currentProduct);
    renderBetterInArchiveBanner(currentProduct, evaluateProduct(currentProduct, Math.max(1, Number($("portion")?.value) || 100)));
  }
});
if ($("saveProduct")) $("saveProduct").onclick = () => saveCurrentToArchive(false);
if ($("applyIngredientsBtn")) $("applyIngredientsBtn").onclick = () => {
  if (!currentProduct) return;
  const ingVal = $("ingredients")?.value.trim() || "";
  currentProduct.ingredients_text_it = ingVal;
  currentProduct.ingredients_text = ingVal;
  currentProduct._origIngredientsText = ingVal;
  currentProduct._manualEdited = true;
  manualSaveFeedback = "Ingredienti e additivi aggiornati!";
  saveCurrentToArchive(true);
};
if ($("goAlt")) $("goAlt").onclick = () => switchTab("tabAlt");
if ($("clearArchive")) $("clearArchive").onclick = () => {
  if (confirm("Vuoi cancellare tutti i prodotti salvati nell'archivio?")) {
    try { localStorage.removeItem(STORAGE_KEY); LEGACY_STORAGE_KEYS.forEach(k => localStorage.removeItem(k)); } catch (e) {}
    selectedIds.clear();
    renderArchive();
  }
};
if ($("archiveSearch")) $("archiveSearch").addEventListener("input", renderArchive);
if ($("storeFilter")) $("storeFilter").addEventListener("change", renderArchive);
if ($("archiveSortSelect")) {
  $("archiveSortSelect").value = archiveSortMode;
  $("archiveSortSelect").addEventListener("change", e => {
    archiveSortMode = e.target.value === "merit" ? "merit" : "genre";
    renderArchive();
  });
}
if ($("compareBtn")) $("compareBtn").onclick = renderComparison;
if ($("deleteSelectedBtn")) $("deleteSelectedBtn").onclick = () => {
  if (selectedIds.size && confirm(`Eliminare ${selectedIds.size} prodotti selezionati?`)) deleteArchiveItemsByIds(selectedIds);
};
if ($("resetCompareBtn")) $("resetCompareBtn").onclick = () => { selectedIds.clear(); $("compareBox")?.classList.add("hidden"); renderArchive(); };
if ($("exportJsonBtn")) $("exportJsonBtn").onclick = exportArchiveJson;
if ($("importJsonFile")) $("importJsonFile").onchange = e => importArchiveJson(e.target.files?.[0]);

window.addEventListener("load", () => {
  bindTabs();
  try {
    const savedStore = localStorage.getItem(LAST_STORE_KEY) || "";
    if (savedStore && $("storeInput") && !$("storeInput").value) $("storeInput").value = savedStore;
  } catch (e) {}
  try { migrateArchiveIfNeeded(); } catch (e) {}
  idbLoadAllPhotos().then(() => migrateBase64PhotosToIDB()).then(() => {
    if ($("viewArchive") && !$("viewArchive").classList.contains("hidden")) renderArchive();
    if ($("viewRank") && !$("viewRank").classList.contains("hidden")) renderRanking();
    if (currentProduct) renderProduct(currentProduct);
  }).catch(() => {});
  syncFreshQuickBoxVisibility();
  startScan(true).catch(() => {});
});


function setArchive(list) {
  try {
    const arr = Array.isArray(list) ? list : [];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(arr));
    return arr;
  } catch (e) {
    return [];
  }
}

function initFreshQuickAdd() {
  const input = $("freshFoodInput");
  const datalist = $("freshFoodList");
  const wInput = $("freshWeightInput");
  const pInput = $("freshPriceInput");
  const sInput = $("freshStoreInput");
  const btn = $("freshAddBtn");
  const hint = $("freshPreviewHint");

  if (!input || !datalist || !btn || typeof getAllFreshCatalog !== "function") return;
  if (input.dataset.bound === "1") return;
  input.dataset.bound = "1";

  const pool = getAllFreshCatalog();
  datalist.innerHTML = pool.map(
    item => `<option value="${esc(item.name)}">${esc(String(item.genre || "").split(",")[0])}</option>`
  ).join("");

  if (sInput && !sInput.value) {
    const lastStore = $("storeInput")?.value?.trim() || localStorage.getItem(LAST_STORE_KEY) || "";
    if (lastStore) sInput.value = lastStore;
  }

  const resolveFreshEntry = (rawText) => {
    const name = String(rawText || "").trim();
    if (!name) return null;
    const found = lookupFreshFood(name);
    if (found) return found;
    // Fallback for free-text fresh product not in catalog
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "fresco";
    const guessGenre = typeof detectProductGenre === "function"
      ? detectProductGenre({ product_name: name, product_name_it: name })
      : "Frutta e Verdura";
    return {
      id: `custom_${slug}`,
      name,
      aliases: [name.toLowerCase()],
      genre: (guessGenre && guessGenre !== "Altro") ? guessGenre : "Frutta e Verdura",
      kcal: 0, carbs: 0, sugars: 0, fiber: 0, fat: 0, sat: 0, protein: 0, salt: 0,
      defaultWeight: 200,
      _isCustomFreeText: true
    };
  };

  const updatePreview = () => {
    const raw = input.value.trim();
    if (!raw) {
      if (wInput) wInput.placeholder = "Peso (g)";
      if (hint) hint.textContent = "Scegli un prodotto dalla tendina oppure digita un nome libero.";
      return;
    }
    const found = lookupFreshFood(raw);
    if (found) {
      const w = parseFloat(wInput?.value) > 0 ? parseFloat(wInput.value) : (found.defaultWeight || 100);
      if (wInput && !wInput.value) wInput.placeholder = `Peso (${found.defaultWeight || 100} g)`;
      const factor = w / 100;
      if (hint) {
        hint.textContent = `Rif. 100 g: ${found.kcal} kcal · Carb ${found.carbs} g · Zucch ${found.sugars} g · Fibre ${found.fiber} g · Sat ${found.sat} g | Stima ${w} g: ${(found.kcal * factor).toFixed(0)} kcal, ${(found.carbs * factor).toFixed(1)} g carb.`;
      }
    } else {
      if (hint) {
        hint.textContent = `Prodotto non in elenco: verrà aggiunto come "${raw}" in Frutta e Verdura (puoi compilare o aggiornare i valori dalla scheda).`;
      }
    }
  };

  input.addEventListener("input", updatePreview);
  input.addEventListener("change", updatePreview);
  wInput?.addEventListener("input", updatePreview);

  btn.addEventListener("click", () => {
    const rawName = input.value.trim();
    if (!rawName) {
      if (hint) hint.textContent = "Scegli un prodotto dalla tendina oppure scrivi il nome prima di aggiungere.";
      input.focus();
      return;
    }
    const entry = resolveFreshEntry(rawName);
    if (!entry) return;
    const w = parseFloat(wInput?.value) > 0 ? parseFloat(wInput.value) : (entry.defaultWeight || 100);
    const pr = parseFloat(pInput?.value) > 0 ? parseFloat(pInput.value) : null;
    const store = (sInput?.value?.trim() || $("storeInput")?.value?.trim() || "");
    if (store) {
      try { localStorage.setItem(LAST_STORE_KEY, store); } catch (e) {}
      if ($("storeInput") && !$("storeInput").value.trim()) $("storeInput").value = store;
    }

    const payload = buildFreshProductPayload(entry, w, pr, store);
    if (entry._isCustomFreeText) {
      payload.raw.product_name_it = `${entry.name} (fresco)`;
      payload.raw.ingredients_text_it = `${entry.name} fresco (valori da verificare/inserire in scheda)`;
    }
    const prod = hydrateProductState(payload.raw, payload, payload.code);
    const ev = evaluateProduct(prod, 100);
    payload.rankColor = ev.rankColor;
    payload.rankText = ev.rankText;
    payload.rankPoints = ev.rankPoints;
    payload.additives = ev.additives || [];

    const list = getArchive();
    list.unshift(payload);
    setArchive(list);

    // Reset product, weight and price; keep store intact
    input.value = "";
    if (wInput) wInput.value = "";
    if (pInput) pInput.value = "";
    const msg = $("archiveMsg") || $("scanMsg");
    if (msg) {
      msg.textContent = store
        ? `Aggiunto ${entry.name} (${w} g) per ${store} in ${entry.genre}.`
        : `Aggiunto ${entry.name} (${w} g) in ${entry.genre}.`;
    }
    if (hint) {
      hint.textContent = store
        ? `Salvato ${entry.name} (${w} g) · ${store}.`
        : `Salvato ${entry.name} (${w} g).`;
    }
    renderArchive();
  });

  updatePreview();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initFreshQuickAdd);
} else {
  initFreshQuickAdd();
}

/* Risposta veloce: le schede già scaricate restano sul telefono per 30 giorni */
async function offFetch(url, fresh) {
const key = "off_" + url.split("/product/")[1].split(".json")[0];
try {
const c = JSON.parse(localStorage.getItem(key));
if (!fresh && c && Date.now() - c.t < 2592e6) return { ok: true, status: 200, json: async () => c.data };
} catch (e) {}
const ctl = new AbortController();
const timer = setTimeout(() => ctl.abort(), 7000);
try {
const r = await fetch(url, { signal: ctl.signal });
if (!r.ok) return r;
const data = await r.json();
if (data.status === 1) { try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), data })); } catch (e) {} }
return { ok: true, status: 200, json: async () => data };
} finally { clearTimeout(timer); }
}
/* Reparto scelto a mano, ricordato per codice */
const GENRE_KEY = "spesa_nuova_genre_v1";
function genreMap() { try { return JSON.parse(localStorage.getItem(GENRE_KEY)) || {}; } catch (e) { return {}; } }
const autoGenre = resolveGenre;
resolveGenre = p => genreMap()[p?.code] || autoGenre(p);
/* Consiglio in evidenza */
const baseRenderProduct = renderProduct;
renderProduct = function (p) {
baseRenderProduct(p);
const portion = Number($("portion")?.value) || 100;
const ev = evaluateProduct(p, portion);
const title = { green: "✅ Sì, buona scelta", orange: "⚠️ Ogni tanto, con misura", red: "⛔ Meglio di no", grey: "❓ Non posso dirlo" }[ev.rankColor];
const why = ev.rankColor === "grey"
? "Mancano dati: copia dall’etichetta carboidrati, zuccheri e grassi saturi."
: `Diabete: ${esc(ev.diabetes.reason)}<br>Fegato: ${esc(ev.liver.reason)}`;
const alt = document.querySelector("#betterInArchiveBanner .alt-archive-link")?.closest("li")?.textContent;
const box = $("verdictMain");
if (box) box.innerHTML = `<div class="verdict ${ev.rankColor}"><strong>${title}</strong>${why}<div class="hint">Gli avvisi su diabete e fegato si riferiscono a ${portion} g/ml.</div>${alt ? `<p><b>Dal tuo archivio:</b> ${esc(alt)}</p>` : ""}</div>`;
const sel = $("genreSelect");
if (!sel) return;
sel.innerHTML = SECTION_ORDER.map(g => `<option>${esc(g)}</option>`).join("");
sel.value = resolveGenre(p);
sel.onchange = () => {
const map = genreMap();
map[p.code] = sel.value;
try {
localStorage.setItem(GENRE_KEY, JSON.stringify(map));
setArchive(getArchive().map(x => x.code === p.code ? { ...x, genre: sel.value } : x));
} catch (e) { alert("Reparto non salvato."); }
renderProduct(p);
};
};

/* Ricette per una persona, con i prodotti verdi già in archivio */
const RECIPE_WORDS = ["yogurt greco", "avena", "uov[ao]", "pomodorini", "segale", "cous cous", "ceci", "pollo", "rucola", "avocado", "broccoli", "merluzzo", "tofu", "ricotta", "zucchine", "tahina", "passata", "mozzarella", "cavolfiore", "funghi", "lamponi", "mel[ae]", "noc[ei]", "nocciole", "mandorle", "finocchi", "spinaci", "melanzane", "peperoni", "lattuga", "zucca"];
function archiveMatches(recipe, greens) {
const found = [];
for (const w of RECIPE_WORDS) {
const re = new RegExp("\\b" + w + "\\b", "i");
if (!re.test(recipe.ingredients)) continue;
const hit = greens.find(x => re.test(x.item.name || ""));
if (hit && !found.includes(hit)) found.push(hit);
}
return found;
}
renderRecipes = function () {
ensureExtraTabsAndViews();
const listEl = $("recipesList");
if (!listEl) return;
document.querySelectorAll(".recipe-meal-filter").forEach(b => b.classList.toggle("active", b.dataset.rmeal === recipeMealFilter));
const greens = sortByChoice(getArchive().map(item => ({ item, ev: evaluateProduct(hydrateProductState(item.raw, item, item.code), item.portion || 100) }))).filter(x => x.ev.rankColor === "green");
let search = $("pantrySearch");
if (!search) {
search = document.createElement("input");
search.id = "pantrySearch";
search.type = "search";
search.placeholder = "Cosa hai in casa? (es. uova, zucchine)";
search.style.margin = "10px 0";
search.oninput = () => renderRecipes();
listEl.before(search);
}
const terms = search.value.toLowerCase().split(/[,\s]+/).filter(t => t.length > 2).map(t => t.replace(/[aeio]$/, ""));
const hits = r => terms.filter(t => (r.title + " " + r.ingredients).toLowerCase().split(/[^a-zàèéìòù]+/).some(w => w.startsWith(t))).length;
const chosen = METABOLIC_RECIPES.filter(r => terms.length ? hits(r) > 0 : r.meal === recipeMealFilter);
listEl.innerHTML = (chosen.length ? "" : `<p class="muted">Nessuna ricetta con questi ingredienti.</p>`) + chosen
.map(r => ({ r, mine: archiveMatches(r, greens) }))
.sort((a, b) => hits(b.r) - hits(a.r) || b.mine.length - a.mine.length || a.r.minutes - b.r.minutes)
.map(({ r, mine }) => {
const ingredients = r.ingredients.replace(/\.$/, "").split(/,\s*(?![^()]*\))/).map(i => `<li>${esc(i)}${/\d/.test(i) ? "" : " (q.b.)"}</li>`).join("");
const steps = r.steps.split(/(?<=\.)\s+/).map(t => `<li>${esc(t)}</li>`).join("");
const own = mine.map(({ item }) => esc(item.name) + (item.store ? ` (${esc(item.store)})` : "")).join(", ");
return `<div class="traffic-card" style="margin-bottom:12px">
<div class="traffic-heading">${esc(r.title)}</div>
<span class="badge green">1 persona · ${r.minutes} min</span>
<h3>Ingredienti</h3><ul>${ingredients}</ul>
<h3>Preparazione</h3><ol>${steps}</ol>
${own ? `<p><b>Hai in archivio:</b> ${own}</p>` : ""}
<div class="muted">${esc(r.metabolicNote)}</div>
</div>`;
}).join("");
};

METABOLIC_RECIPES.push(...[{"id": "x0", "meal": "colazione", "title": "Ricotta, pera e noci", "minutes": 5, "ingredients": "100 g ricotta magra, 1 pera piccola (120 g), 2 noci (10 g), cannella.", "steps": "Taglia la pera. Uniscila alla ricotta con le noci spezzate.", "metabolicNote": ""}, {"id": "x1", "meal": "colazione", "title": "Pane di segale con uovo sodo", "minutes": 10, "ingredients": "2 fette di pane di segale (50 g), 1 uovo, 80 g pomodorini, 1 cucchiaino olio EVO (5 g).", "steps": "Rassoda l'uovo per 9 minuti. Affettalo sul pane con i pomodorini e l'olio.", "metabolicNote": ""}, {"id": "x2", "meal": "colazione", "title": "Kefir con avena e mirtilli", "minutes": 3, "ingredients": "150 ml kefir bianco, 30 g fiocchi d'avena, 60 g mirtilli.", "steps": "Versa il kefir in una ciotola. Aggiungi avena e mirtilli.", "metabolicNote": ""}, {"id": "x3", "meal": "pranzo", "title": "Pasta integrale tonno e pomodorini", "minutes": 18, "ingredients": "60 g pasta integrale, 80 g tonno al naturale sgocciolato, 120 g pomodorini, 1 cucchiaio olio EVO (10 g), basilico.", "steps": "Cuoci la pasta al dente. Salta i pomodorini nell'olio. Unisci tonno, pasta e basilico.", "metabolicNote": ""}, {"id": "x4", "meal": "pranzo", "title": "Zuppa di lenticchie e carote", "minutes": 20, "ingredients": "150 g lenticchie cotte, 80 g carote, 50 g sedano, 100 g passata di pomodoro, 1 cucchiaio olio EVO (10 g).", "steps": "Trita carote e sedano. Cuocili 5 minuti nell'olio. Aggiungi passata, lenticchie e poca acqua per 10 minuti.", "metabolicNote": ""}, {"id": "x5", "meal": "pranzo", "title": "Riso venere, gamberi e zucchine", "minutes": 20, "ingredients": "50 g riso venere precotto, 120 g gamberi, 150 g zucchine, 1 cucchiaio olio EVO (10 g), limone.", "steps": "Cuoci il riso. Salta zucchine e gamberi nell'olio. Unisci e aggiungi il limone.", "metabolicNote": ""}, {"id": "x6", "meal": "cena", "title": "Frittata di zucchine", "minutes": 15, "ingredients": "2 uova, 200 g zucchine, 1 cucchiaino olio EVO (5 g), menta.", "steps": "Cuoci le zucchine a rondelle nell'olio. Versa le uova sbattute. Cuoci su entrambi i lati.", "metabolicNote": ""}, {"id": "x7", "meal": "cena", "title": "Sgombro, finocchi e arancia", "minutes": 10, "ingredients": "100 g sgombro al naturale, 200 g finocchi, 80 g arancia, 1 cucchiaio olio EVO (10 g).", "steps": "Affetta finocchi e arancia. Aggiungi lo sgombro e condisci.", "metabolicNote": ""}, {"id": "x8", "meal": "cena", "title": "Salmone al forno con broccoli", "minutes": 20, "ingredients": "120 g filetto di salmone, 200 g broccoli, limone, pepe.", "steps": "Metti tutto in teglia. Cuoci a 200 gradi per 15 minuti.", "metabolicNote": ""}, {"id": "x9", "meal": "torte_salate", "title": "Muffin salati uova e spinaci", "minutes": 25, "ingredients": "2 uova, 100 g spinaci, 40 g ricotta magra, noce moscata.", "steps": "Strizza gli spinaci cotti. Mescola tutto. Cuoci negli stampini a 180 gradi per 18 minuti.", "metabolicNote": ""}, {"id": "x10", "meal": "torte_salate", "title": "Tortino di broccoli e ceci", "minutes": 30, "ingredients": "150 g broccoli lessati, 60 g ceci cotti, 1 uovo, 1 cucchiaino olio EVO (5 g).", "steps": "Schiaccia broccoli e ceci. Aggiungi l'uovo. Inforna a 190 gradi per 20 minuti.", "metabolicNote": ""}, {"id": "x11", "meal": "torte_salate", "title": "Frittata al forno con funghi e porri", "minutes": 30, "ingredients": "2 uova, 100 g funghi, 80 g porri, 1 cucchiaino olio EVO (5 g).", "steps": "Stufa porri e funghi nell'olio. Unisci le uova. Inforna a 180 gradi per 15 minuti.", "metabolicNote": ""}, {"id": "x12", "meal": "hummus", "title": "Hummus di lenticchie e curcuma", "minutes": 8, "ingredients": "110 g lenticchie cotte, 10 g tahina, limone, curcuma, 150 g carote.", "steps": "Frulla lenticchie, tahina, limone e curcuma. Servi con le carote a bastoncini.", "metabolicNote": ""}, {"id": "x13", "meal": "hummus", "title": "Hummus di cannellini e rosmarino", "minutes": 8, "ingredients": "110 g fagioli cannellini cotti, 1 cucchiaino olio EVO (5 g), limone, rosmarino, 150 g finocchi.", "steps": "Frulla i fagioli con olio, limone e rosmarino. Servi con i finocchi.", "metabolicNote": ""}, {"id": "x14", "meal": "hummus", "title": "Hummus di piselli e menta", "minutes": 10, "ingredients": "110 g piselli cotti, 8 g tahina, menta, limone, 150 g sedano.", "steps": "Frulla piselli, tahina, menta e limone. Servi con il sedano.", "metabolicNote": ""}, {"id": "x15", "meal": "insalata_pollo", "title": "Pollo, mela e sedano", "minutes": 12, "ingredients": "110 g petto di pollo cotto, 80 g mela, 80 g sedano, 40 g yogurt greco bianco.", "steps": "Taglia tutto a cubetti. Condisci con lo yogurt.", "metabolicNote": ""}, {"id": "x16", "meal": "insalata_pollo", "title": "Pollo e fagiolini", "minutes": 15, "ingredients": "110 g petto di pollo cotto, 180 g fagiolini, 1 cucchiaio olio EVO (10 g), limone.", "steps": "Lessa i fagiolini. Unisci il pollo a strisce e condisci.", "metabolicNote": ""}, {"id": "x17", "meal": "pizza", "title": "Piadina integrale al pomodoro e rucola", "minutes": 8, "ingredients": "1 piadina integrale piccola (60 g), 60 g passata di pomodoro, 50 g mozzarella light, rucola.", "steps": "Spalma la passata e aggiungi la mozzarella. Scalda in padella coperta. Completa con la rucola.", "metabolicNote": ""}, {"id": "x18", "meal": "pizza", "title": "Pizzette di melanzane", "minutes": 20, "ingredients": "200 g melanzane, 60 g passata di pomodoro, 50 g mozzarella light, origano.", "steps": "Griglia le fette di melanzana. Aggiungi passata e mozzarella. Inforna 8 minuti a 200 gradi.", "metabolicNote": ""}, {"id": "x19", "meal": "cous_cous_verdure", "title": "Cous cous con pomodori e cetrioli", "minutes": 10, "ingredients": "45 g cous cous integrale, 120 g pomodorini, 100 g cetrioli, 1 cucchiaio olio EVO (10 g), menta.", "steps": "Gonfia il cous cous con acqua calda. Aggiungi le verdure e l'olio.", "metabolicNote": ""}, {"id": "x20", "meal": "cous_cous_verdure", "title": "Cous cous con zucca e ceci", "minutes": 20, "ingredients": "40 g cous cous integrale, 150 g zucca, 60 g ceci cotti, 1 cucchiaio olio EVO (10 g), rosmarino.", "steps": "Cuoci la zucca a cubetti. Prepara il cous cous. Unisci con ceci e olio.", "metabolicNote": ""}, {"id": "x21", "meal": "straccetti_pollo", "title": "Straccetti con peperoni", "minutes": 18, "ingredients": "130 g straccetti di pollo, 180 g peperoni, 1 cucchiaio olio EVO (10 g), origano.", "steps": "Cuoci i peperoni nell'olio. Aggiungi il pollo e cuocilo bene.", "metabolicNote": ""}, {"id": "x22", "meal": "straccetti_pollo", "title": "Straccetti con pomodorini e olive", "minutes": 15, "ingredients": "130 g straccetti di pollo, 150 g pomodorini, 4 olive taggiasche, 1 cucchiaino olio EVO (5 g).", "steps": "Rosola il pollo. Aggiungi pomodorini e olive. Cuoci 8 minuti.", "metabolicNote": ""}, {"id": "x23", "meal": "dolci", "title": "Fragole con ricotta e cacao", "minutes": 5, "ingredients": "100 g fragole, 80 g ricotta magra, 1 cucchiaino cacao amaro.", "steps": "Mescola ricotta e cacao. Servi con le fragole.", "metabolicNote": ""}, {"id": "x24", "meal": "dolci", "title": "Pera cotta con yogurt", "minutes": 15, "ingredients": "1 pera piccola (120 g), 80 g yogurt greco bianco, cannella.", "steps": "Cuoci la pera a spicchi con poca acqua. Servi con yogurt e cannella.", "metabolicNote": ""}]);

/* Quantità dei piatti principali orientate allo schema */
(function () {
const MAIN = ["pranzo", "cena", "insalata_pollo", "straccetti_pollo"];
METABOLIC_RECIPES.filter(r => MAIN.includes(r.meal)).forEach(r => {
const pasta = r.meal === "pranzo" ? 80 : 40;
r.ingredients = r.ingredients
.replace(/\d+ g (?=(pasta|riso|orzo|farro))/gi, pasta + " g ")
.replace(/\d+ g (?=(di )?(petto di pollo|straccetti di pollo))/gi, "120 g ")
.replace(/\d+ g (?=(di )?(filetto di merluzzo|merluzzo|gamberi))/gi, "200 g ")
.replace(/1 (cucchiaino|cucchiaio) olio EVO \(\d+ g\)/gi, "2 cucchiaini olio EVO (10 g)");
});
})();

/* Dispensa: singoli ingredienti delle ricette */
(function () {
const KEY = "spesa_nuova_pantry_v2";
/* "Nome:espressione"; senza espressione vale il nome */
const GROUPS = {
"Dispensa": "Pasta|pasta(?! sfoglia)|Riso|Cous cous|Fiocchi o farina d’avena:avena|Pane di segale o integrale:\\bpane\\b|Farina di ceci:farina di ceci|Ceci|Lenticchie|Cannellini|Piselli|Tonno|Sgombro|Passata di pomodoro:passata|Olive|Olio extravergine:\\bolio|Cacao amaro:cacao|Tahina|Noci:\\bnoc[ei]\\b|Mandorle|Nocciole",
"Frigorifero": "Latte:\\blatte\\b|Yogurt:yogurt|Kefir|Bevanda vegetale|Ricotta|Mozzarella:mozzarella|fiordilatte|Uova:\\buov[ao]|albume|Tofu|Impasto, base o piadina integrale:impasto|base integrale|piadina|Pasta sfoglia o brisée:sfoglia|brisée",
"Carne e pesce": "Pollo:pollo|Merluzzo|Salmone|Gamberi:gamber|Sarde:\\bsard[ae]\\b|Alici:\\balic[ie]\\b|Nasello|Orata|Branzino",
"Frutta e verdura": "Pomodorini:pomodor[io]|Zucchine:zucchin|Carote:carot|Sedano|Finocchi:finocch|Broccoli|Spinaci|Rucola|Lattuga|Peperoni|Melanzane|Cavolfiore|Zucca:\\bzucca\\b|Funghi|Porri:\\bporr[io]\\b|Fagiolini|Cetrioli|Avocado|Verdure miste:misto verdure|Mele:\\bmel[ae]\\b|Pere:\\bper[ae]\\b|Fragole:fragol|Mirtilli|Lamponi|Arance:aranci"
};
const ITEMS = [];
Object.entries(GROUPS).forEach(([group, text]) => {
text.split("|").forEach(part => {
const i = part.indexOf(":");
const name = i < 0 ? part : part.slice(0, i);
/* un pezzo che inizia in minuscolo è un sinonimo della voce precedente */
if (i < 0 && /^[a-z(\\]/.test(part)) { ITEMS[ITEMS.length - 1].src += "|" + part; return; }
ITEMS.push({ group, name, src: i < 0 ? part : part.slice(i + 1) });
});
});
ITEMS.forEach(x => { x.re = new RegExp(x.src, "i"); });
const owned = () => { try { return new Set(JSON.parse(localStorage.getItem(KEY)) || []); } catch (e) { return new Set(); } };
const parts = r => r.ingredients.replace(/\.$/, "").split(/,\s*(?![^()]*\))|\s+e\s+/);
const needed = r => ITEMS.filter(x => parts(r).some(p => x.re.test(p) && !(x.name === "Ceci" && /farina di ceci/i.test(p)) && !(x.name === "Zucca" && /semi di zucca/i.test(p))));
renderPantry = function () {
ensureExtraTabsAndViews();
const list = $("pantryList");
if (!list) return;
document.querySelectorAll(".pantry-filter").forEach(b => { b.style.display = "none"; });
const have = owned();
if ($("pantrySummary")) $("pantrySummary").textContent = "Spunta quello che hai in casa: in Ricette vedrai per primi i piatti che puoi preparare.";
list.innerHTML = Object.keys(GROUPS).map(g => `<h3>${g}</h3>` + ITEMS.filter(x => x.group === g).map(x => `<label style="display:flex;gap:12px;padding:9px 0;border-bottom:1px solid #ddd"><input type="checkbox" value="${esc(x.name)}"${have.has(x.name) ? " checked" : ""} style="width:22px;height:22px;flex:none">${esc(x.name)}</label>`).join("")).join("");
list.onchange = e => {
const now = owned();
if (e.target.checked) now.add(e.target.value); else now.delete(e.target.value);
try { localStorage.setItem(KEY, JSON.stringify([...now])); } catch (err) { alert("Salvataggio non riuscito."); }
};
};
const before = renderRecipes;
renderRecipes = function () {
before();
const list = $("recipesList");
const have = owned();
if (!list || !have.size) return;
[...list.querySelectorAll(".traffic-card")].map(card => {
const r = METABOLIC_RECIPES.find(x => x.title === card.querySelector(".traffic-heading").textContent);
const missing = r ? needed(r).filter(x => !have.has(x.name)) : [];
const line = document.createElement("p");
line.innerHTML = missing.length ? `Ti manca: <b>${esc(missing.map(x => x.name).join(", "))}</b>` : "<b>✓ Puoi prepararla</b>";
card.querySelector(".badge").after(line);
return { card, n: missing.length };
}).sort((a, b) => a.n - b.n).forEach(x => list.appendChild(x.card));
};
window.pantryCheck = () => METABOLIC_RECIPES.flatMap(r => parts(r).filter(p => !ITEMS.some(x => x.re.test(p))));
})();

METABOLIC_RECIPES.push(...[{"id": "y0", "meal": "colazione", "title": "Latte e pane integrale tostato", "minutes": 5, "ingredients": "150 g latte parzialmente scremato, 60 g pane integrale.", "steps": "Scalda il latte. Tosta il pane e servilo a fianco.", "portion": "1 persona", "metabolicNote": ""}, {"id": "y1", "meal": "cena", "title": "Sarde al forno con pomodorini", "minutes": 25, "ingredients": "200 g sarde pulite, 150 g pomodorini, 50 g pane, 2 cucchiaini olio EVO (10 g), prezzemolo.", "steps": "Disponi sarde e pomodorini in teglia con prezzemolo. Cuoci a 190 gradi per 15 minuti, finché il pesce è cotto al centro. Aggiungi l’olio e servi con il pane.", "portion": "1 persona", "metabolicNote": ""}, {"id": "y2", "meal": "cena", "title": "Alici in padella con finocchi", "minutes": 20, "ingredients": "200 g alici pulite, 200 g finocchi, 50 g pane, 2 cucchiaini olio EVO (10 g), limone.", "steps": "Stufa i finocchi a fette con poca acqua. Aggiungi le alici e cuoci coperto finché sono cotte al centro. Condisci con olio e limone e servi con il pane.", "portion": "1 persona", "metabolicNote": ""}, {"id": "y3", "meal": "cena", "title": "Orata al forno con zucchine", "minutes": 30, "ingredients": "200 g filetto di orata, 200 g zucchine, 50 g pane, 2 cucchiaini olio EVO (10 g), rosmarino.", "steps": "Metti zucchine a rondelle e orata in teglia. Cuoci a 190 gradi per 20 minuti, finché il pesce è cotto. Aggiungi l’olio e servi con il pane.", "portion": "1 persona", "metabolicNote": ""}]);

/* Reparti: prima conta il nome del prodotto; la scelta fatta a mano vince sempre */
(function () {
const CONS = "Conserve e Piatti pronti", FISH = "Pesce e prodotti ittici", SEAS = "Condimenti, Oli e Spezie";
function byName(name) {
const n = String(name || "").toLowerCase().trim();
if (/^(pane\b|pan bauletto)/.test(n)) return "Pasta, pane e derivati";
if (/cous ?cous/.test(n)) return "Pasta, pane e derivati";
if (/^(gran )?(mix (di )?)?semi\b/.test(n)) return "Frutta secca";
if (/^fave\b/.test(n)) return "Legumi";
if (/^(panettone|pandoro)|fiocchi (di |d.)?avena|m(ue|ü)sli|corn ?flakes/.test(n)) return "Dolci, Snack e Colazione";
if (/\blatte (di |d.)?(avena|soia|mandorla|riso|cocco)|avena.*bevanda|bevanda (di |a |alla |all.)?(avena|soia|mandorla|riso)/.test(n)) return "Alternative vegetali";
if (/cr[eê]pes/.test(n)) return CONS;
if (/^(olio|aceto|sale|senape|maionese)\b/.test(n)) return SEAS;
if (/^(pasta|spaghett|penne|fusilli)/.test(n)) return "Pasta, pane e derivati";
if (/\b(passata|pelati|sugo|pesto|concentrato)\b|\bpolpa (finissima|fine|di pomodor|pronta)/.test(n)) return CONS;
if (/\b(sardin[ae]|sarde|tonno|sgombr[oi]|alici|acciugh[ae]|salmone|merluzzo|nasello|orata|branzino|gamber[oi]|vongole|cozze|seppie|polpo|calamari)\b/.test(n)) return FISH;
if (/^(pane\b|focaccia\b|crackers\b|grissini\b|taralli\b|schiacciat)/.test(n)) return "Pasta, pane e derivati";
if (/\bpizza/.test(n)) return "";
if (/\b(cipollin[ae]|cetriolin[oi]|sottacet|agrodolce|giardiniera|carciof(i|ini) .*(tagliat|spicchi|olio|grigliat)|carciof(i|ini) (tagliat|grigliat)|olive)|\bin aceto\b|sott['’ ]?olio/.test(n)) return CONS;
return "";
}
const fix = item => {
const manual = genreMap()[item.code];
if (manual) return manual;
const named = byName(item.name);
if (named) return named;
const fresh = item._freshReference || String(item.code || "").startsWith("FRESH_");
let g = item.genre;
if (!fresh) { try { const a = autoGenre(hydrateProductState(item.raw, item, item.code)); if (a && a !== "Altro") g = a; } catch (e) {} }
return SECTION_ORDER.includes(g) ? g : /verdur|frutta/i.test(g || "") ? "Frutta e Verdura" : "Altro";
};
const base = resolveGenre;
resolveGenre = p => genreMap()[p?.code] || byName(p?.product_name_it || p?.product_name) || base(p);
try {
const old = getArchive();
if (!localStorage.getItem("spesa_nuova_reparti_v3") && old.length) {
localStorage.setItem("spesa_nuova_archive_prima_dei_reparti", JSON.stringify(old));
setArchive(old.map(x => ({ ...x, genre: fix(x) })));
localStorage.setItem("spesa_nuova_reparti_v3", "1");
}
} catch (e) { console.warn(e); }
window.repartoDaNome = byName;
})();

/* Alternative: solo prodotti dello stesso tipo (pasta con pasta, yogurt con yogurt) */
const TYPES = [
["pangrattato", /pan ?grattat|pane grattugiato/], ["fette biscottate", /fette biscottate/], ["cracker e grissini", /crackers?\b|grissini|taralli/],
["gnocchi", /gnocchi/], ["pasta ripiena", /ravioli|tortellini|cappelletti|agnolotti|tortelli/], ["pizza e basi", /\bpizza|piadina/],
["pasta", /\b(pasta|spaghett\w*|penn\w*|fusilli|tubett\w*|ditali\w*|rigatoni|farfalle|linguine|tagliatelle|maccheroni|orecchiette|conchigli\w*|paccheri|caserecce|trofie|bucatini|mezze maniche|sedani|gemelli|lasagne)\b/],
["pane", /\bpane\b|pan bauletto|pancarr|bauletto|\bpan (in cassetta|integrale|di)/],
["yogurt", /yogh?urt|\bskyr\b/], ["kefir", /kefir/], ["bevanda vegetale", /(bevanda|latte) (di |d.)?(avena|soia|mandorla|riso|cocco)|avena.*bevanda/], ["fiocchi di latte", /fiocchi di latte/], ["latte", /\blatte\b(?! di)/],
["mozzarella", /mozzarella|fiordilatte/], ["ricotta", /ricotta/], ["formaggio stagionato", /grana|parmigiano|pecorino/], ["uova", /\buova\b/],
["tonno", /\btonno\b/], ["sardine", /sardin|\bsarde\b/], ["sgombro", /sgombr/], ["salmone", /salmone/],
["pomodoro", /passata|pelati|polpa (finissima|fine|di pomodor|pronta)/], ["olive", /\bolive\b/], ["olio", /^olio\b/],
["ceci", /\bceci\b/], ["lenticchie", /lenticchie/], ["fagioli", /fagioli\b/], ["piselli", /piselli/],
["riso", /\briso\b/], ["cereali in chicco", /cous ?cous|\bfarro\b|\borzo\b/], ["cereali da colazione", /fiocchi|muesli|corn ?flakes/], ["biscotti", /biscotti|frollini/], ["cioccolato", /cioccolat/]
];
function typeOfProduct(p) {
const name = `${p?.product_name_it || ""} ${p?.product_name || ""}`.toLowerCase();
const hit = TYPES.find(([, re]) => re.test(name.trim()));
if (hit) return hit[0];
const cats = (Array.isArray(p?.categories_tags) ? p.categories_tags.join(" ") : "").toLowerCase();
return /\bpastas\b|en:pasta\b/.test(cats) ? "pasta" : /yogurts/.test(cats) ? "yogurt" : "";
}
areProductsComparable = function (a, genreA, subA, b, genreB, subB) {
const ta = typeOfProduct(a), tb = typeOfProduct(b);
if (ta || tb) return ta === tb;
const first = p => String(p?.product_name_it || p?.product_name || "").toLowerCase().trim().split(/\s+/)[0];
return genreA === genreB && first(a).length > 2 && first(a) === first(b);
};
/* Stesso prodotto in un altro formato: copia nome, valori e ingredienti, lascia prezzo, peso e negozio */
const renderBeforeFormat = renderProduct;
renderProduct = function (p) {
renderBeforeFormat(p);
const host = $("verdictMain");
if (!host || !p?.code) return;
const type = typeOfProduct(p);
const others = getArchive().filter(x => x.raw && String(x.code) !== String(p.code) && type && typeOfProduct({ product_name_it: x.name }) === type);
if (!others.length) return;
const sel = document.createElement("select");
sel.id = "sameAs";
sel.style.cssText = "width:100%;margin-bottom:10px";
sel.innerHTML = `<option value="">È lo stesso prodotto di un altro formato? Sceglilo qui</option>` + others.map((x, i) => `<option value="${i}">${esc(x.name)}${x.brand ? " · " + esc(x.brand) : ""}${x.packWeight ? " · " + x.packWeight + " g" : ""}</option>`).join("");
sel.onchange = () => {
const src = others[sel.value];
if (!src || !confirm(`Copio nome, valori e ingredienti da “${src.name}”. Controlla che sulle due etichette siano uguali. Procedo?`)) { sel.value = ""; return; }
const raw = { ...src.raw, code: p.code, product_name_it: src.name, product_name: src.name, brands: src.brand || src.raw.brands || "" };
try {
setArchive(getArchive().map(x => String(x.code) === String(p.code) ? { ...x, name: src.name, brand: src.brand, raw, genre: src.genre, portion: src.portion, rankColor: src.rankColor, rankPoints: src.rankPoints } : x));
localStorage.removeItem("off_" + p.code);
} catch (e) {}
currentProduct = hydrateProductState(raw, null, p.code);
if ($("portion") && src.portion) $("portion").value = src.portion;
renderProduct(currentProduct);
};
host.appendChild(sel);
};

/* Penne Bronzo: nome completo e reparto pasta */
(function () {
const CODE = "8017596131263", NAME = "Penne rigate integrali trafilate al bronzo 100% italiano", GENRE = "Pasta, pane e derivati";
const fixRaw = raw => raw ? { ...raw, product_name_it: NAME, product_name: NAME } : raw;
try {
const list = getArchive();
if (!localStorage.getItem("spesa_nuova_penne_v1") && list.some(x => String(x.code) === CODE)) {
setArchive(list.map(x => String(x.code) === CODE ? { ...x, name: NAME, genre: GENRE, raw: fixRaw(x.raw) } : x));
localStorage.setItem("spesa_nuova_penne_v1", "1");
}
} catch (e) { console.warn(e); }
})();

/* Data dei prezzi: avviso dopo 14 giorni, aggiornamento con un tocco */
function priceAge(item) {
if (!item || !item.price) return "";
const warn = t => ` · <span style="color:#a15c00;font-weight:bold">⚠️ ${t}</span>`;
if (!item.priceDate) return warn("prezzo senza data");
const days = Math.floor((Date.now() - new Date(item.priceDate).getTime()) / 864e5);
return days > 14 ? warn(`prezzo di ${days} giorni fa`) : ` · rilevato il ${new Date(item.priceDate).toLocaleDateString("it-IT")}`;
}
(function () {
const now = () => new Date().toISOString();
const baseSave = saveCurrentToArchive;
saveCurrentToArchive = function (silent) {
const before = new Map(getArchive().map(x => [String(x.id), x]));
currentEntryId = currentEntryId || null;
baseSave(silent);
const id = String(currentEntryId);
setArchive(getArchive().map(x => {
if (String(x.id) !== id) return x;
const old = before.get(id);
const priceDate = !x.price ? null : (!old || Number(old.price) !== Number(x.price)) ? now() : old.priceDate || null;
return { ...x, priceDate };
}));
if (currentProduct) renderProduct(currentProduct);
};
const baseRender = renderProduct;
renderProduct = function (p) {
baseRender(p);
const host = $("verdictMain");
if (!host || !p?.code) return;
getArchive().filter(x => String(x.code) === String(p.code) && x.price).forEach(entry => {
const box = document.createElement("div");
box.className = "price-check";
box.style.cssText = "background:#fff;border:1px solid #ccd;border-radius:10px;padding:10px;margin-bottom:8px";
box.innerHTML = `<div><b>${esc(entry.store || "Negozio non indicato")}: ${fmtEuro(Number(entry.price))}</b>${priceAge(entry)}</div>
<button type="button" data-same style="width:100%;padding:10px;margin:6px 0">Il prezzo è ancora questo</button>
<div style="display:flex;gap:6px"><input type="number" step="0.01" min="0" inputmode="decimal" placeholder="Nuovo prezzo" style="flex:1"><button type="button" data-new>Aggiorna</button></div>`;
const update = price => {
setArchive(getArchive().map(x => String(x.id) === String(entry.id) ? { ...x, price, priceDate: now() } : x));
if ($("priceInput") && ($("storeInput")?.value.trim() || "") === (entry.store || "")) $("priceInput").value = price;
renderProduct(p);
};
box.querySelector("[data-same]").onclick = () => update(entry.price);
box.querySelector("[data-new]").onclick = () => {
const v = Number(String(box.querySelector("input").value).replace(",", "."));
if (v > 0) update(v); else alert("Scrivi il nuovo prezzo.");
};
host.appendChild(box);
});
};
})();

/* Voto per categoria, sempre sui 100 g */
(function () {
const CEREALI = ["pasta", "riso", "cereali in chicco", "pane", "cracker e grissini", "cereali da colazione", "pangrattato", "fette biscottate"];
const LEGUMI = ["ceci", "lenticchie", "fagioli", "piselli"];
const baseEvaluate = evaluateProduct;
function category(p, name) {
const t = typeOfProduct(p), g = coarseGenre(resolveGenre(p));
if (/gallette|solubile|farina|dolcificante|stevia|spezie|origano/.test(name)) return "";
if (CEREALI.includes(t)) return t === "pasta" || t === "riso" || t === "cereali in chicco" ? "pasta" : "pane";
if (LEGUMI.includes(t) || /^fave\b/.test(name)) return "legumi";
if (["yogurt", "kefir", "latte"].includes(t)) return "latte";
if (t === "bevanda vegetale" || g === "Alternative vegetali") return "vegetale";
if (t === "olio" || /^olio\b/.test(name)) return "olio";
if (["tonno", "sardine", "sgombro", "salmone", "uova"].includes(t) || g === "Pesce e prodotti ittici" || /Carne|Salumi/i.test(g)) return "proteine";
if (g === "Latticini, Formaggi e uova") return "formaggi";
if (g === "Frutta secca") return "secca";
if (g === "Dolci, Snack e Colazione") return "dolci";
if (g === "Bevande") return "bevande";
if (g === "Conserve e Piatti pronti" || g === "Frutta e Verdura") return "verdure";
if (g === "Condimenti, Oli e Spezie") return "condimenti";
return "";
}
evaluateProduct = function (p, portion) {
const ev = baseEvaluate(p, portion);
if (!p || p._freshReference || String(p.code || "").startsWith("FRESH_")) return ev;
const name = `${p.product_name_it || ""} ${p.product_name || ""}`.toLowerCase().trim();
const cat = category(p, name);
if (!cat) return ev;
const n = p.nutriments || {};
const num = k => n[k] === null || n[k] === undefined || n[k] === "" || !Number.isFinite(Number(n[k])) ? null : Number(n[k]);
let fiber = num("fiber_100g"), carbs = num("carbohydrates_100g"), sugars = num("sugars_100g"), sat = num("saturated-fat_100g"), protein = num("proteins_100g"), salt = num("salt_100g");
const alcohol = num("alcohol_100g") || 0;
const need = { pasta: [fiber, carbs], pane: [fiber, carbs], legumi: [fiber, carbs], olio: [sat] }[cat] || [sugars, sat];
if (!alcohol && need.includes(null)) return { ...ev, rankColor: "grey", rankPoints: 0, rankText: "Dati insufficienti", meritReasons: ["Mancano valori: copiali dall’etichetta."] };
const note = [];
if (salt === null && cat !== "olio") note.push("sale non indicato, non valutato");
const dry = cat === "legumi" && carbs > 30;
if (dry) { fiber /= 3; carbs /= 3; protein = (protein || 0) / 3; sugars = (sugars || 0) / 3; sat = (sat || 0) / 3; salt = (salt || 0) / 3; note.push("legumi secchi, stimati da cotti"); }
const f = fiber || 0, c = carbs || 0, s = sugars || 0, a = sat || 0, pr = protein || 0, sl = salt || 0;
let score = {
pasta: () => 40 + 3 * Math.min(f, 15) + 0.6 * (75 - c) + 0.3 * pr - 0.5 * s,
pane: () => 40 + 3 * Math.min(f, 15) + 0.6 * (75 - c) + 0.3 * pr - 0.5 * s - 4 * sl - a,
legumi: () => 62 + 3 * Math.min(f, 10) + pr - 0.3 * c - s - 8 * sl,
latte: () => 70 + 1.5 * Math.min(pr, 12) - 3 * Math.max(0, s - 4) - 6 * a - 4 * sl,
vegetale: () => 70 + 3 * Math.min(pr, 6) - 6 * s - 4 * a - 4 * sl,
olio: () => /extra ?vergine/.test(name) ? 85 : /oliva/.test(name) ? 70 : Math.min(62, 100 - 3 * a),
proteine: () => 75 + 0.6 * pr - 4 * a - 8 * sl - s,
formaggi: () => 80 + 0.5 * pr - 3 * a - 8 * sl - 2 * s,
secca: () => 60 + 2.5 * Math.min(f, 10) + 0.5 * pr - 1.5 * a - 10 * sl - 2 * s,
dolci: () => Math.min(s > 10 ? 64 : 100, 65 + 2 * Math.min(f, 10) - 1.5 * s - 1.5 * a - 3 * sl),
bevande: () => 90 - 8 * s,
verdure: () => 75 + 3 * Math.min(f, 6) - 2.5 * s - 3 * a - 10 * sl - 0.2 * c,
condimenti: () => 70 - 3 * a - 6 * sl - 2 * s
}[cat]();
if (alcohol > 0.5) score = 10;
score = Math.max(1, Math.min(100, Math.round(score)));
const color = score >= 65 ? "green" : score >= 45 ? "orange" : "red";
const label = { green: "Verde · Favorevole", orange: "Giallo · Attenzione", red: "Rosso · Da limitare" }[color];
const values = [["fibre", fiber], ["carboidrati", carbs], ["zuccheri", sugars], ["saturi", sat], ["proteine", protein], ["sale", salt]].filter(x => x[1] !== null && x[1] !== undefined).map(x => `${x[0]} ${Math.round(x[1] * 10) / 10} g`).join(", ");
return { ...ev, rankColor: color, rankPoints: score, rankText: `${label} (${score}/100)`, meritReasons: ["Voto basato sui valori per 100 g", ...note] };
};
/* secchi con secchi, cotti con cotti */
const baseComparable = areProductsComparable;
areProductsComparable = function (a, ga, sa, b, gb, sb) {
if (!baseComparable(a, ga, sa, b, gb, sb)) return false;
const dry = p => LEGUMI.includes(typeOfProduct(p)) && Number(p.nutriments?.carbohydrates_100g) > 30;
return dry(a) === dry(b);
};
try {
setArchive(getArchive().map(x => {
if (!x.raw) return x;
const ev = evaluateProduct(hydrateProductState(x.raw, x, x.code), x.portion || 100);
return { ...x, rankColor: ev.rankColor, rankPoints: ev.rankPoints, rankText: ev.rankText };
}));
} catch (e) { console.warn(e); }
})();


/* Semafori coerenti con il voto: un prodotto rosso non può avere semafori verdi */
(function () {
const baseEvaluate = evaluateProduct;
evaluateProduct = function (p, portion) {
const ev = baseEvaluate(p, portion);
if (ev.rankColor !== "red") return ev;
const soften = light => light?.color === "green"
? { color: "orange", label: "Giallo · solo in piccola quantità", reason: `Il verde dipendeva dalla porzione di ${portion || 100} g: nel complesso è un prodotto da limitare.` }
: light;
return { ...ev, diabetes: soften(ev.diabetes), liver: soften(ev.liver) };
};
})();

/* Dolcificanti in compresse o gocce: si usano in dosi minime, i valori per 100 g non servono a sceglierli */
(function () {
const baseEvaluate = evaluateProduct;
evaluateProduct = function (p, portion) {
const ev = baseEvaluate(p, portion);
const name = `${p?.product_name_it || ""} ${p?.product_name || ""}`.toLowerCase();
if (!/(dolcific|stevia|sucralosio|gocce zero)/.test(name) || !/(compresse|gocce|liquid)/.test(name)) return ev;
const light = { color: "orange", label: "Dose minima", reason: "In compresse o gocce l’apporto per dose è trascurabile: usane poco." };
return { ...ev, rankColor: "orange", rankPoints: 60, rankText: "Equivalenti · usare poco (60/100)", diabetes: light, liver: light,
meritReasons: ["Dolcificante: il voto non distingue per valori su 100 g. Scegli per gusto, ingredienti e prezzo."] };
};
try {
setArchive(getArchive().map(x => {
if (!x.raw || !/(dolcific|gocce zero|stevia)/i.test(x.name)) return x;
const ev = evaluateProduct(hydrateProductState(x.raw, x, x.code), x.portion || 100);
return { ...x, rankColor: ev.rankColor, rankPoints: ev.rankPoints, rankText: ev.rankText };
}));
} catch (e) { console.warn(e); }
})();

/* Peperoncino in vasetto: è un condimento, si usa a cucchiaini */
(function () {
const baseEvaluate = evaluateProduct;
evaluateProduct = function (p, portion) {
const ev = baseEvaluate(p, portion);
const name = `${p?.product_name_it || ""} ${p?.product_name || ""}`.toLowerCase().trim();
if (!/^peperoncino/.test(name)) return ev;
const salt = Number(p.nutriments?.salt_100g);
const light = { color: "orange", label: "Condimento · un cucchiaino", reason: Number.isFinite(salt) ? `In un cucchiaino (5 g) circa ${(salt / 20).toLocaleString("it-IT", { maximumFractionDigits: 2 })} g di sale.` : "Usane poco: sale non indicato." };
return { ...ev, rankColor: "orange", rankPoints: 55, rankText: "Condimento · usare poco (55/100)", diabetes: light, liver: light,
meritReasons: ["Si usa a piccole dosi: i valori per 100 g non descrivono quello che mangi."] };
};
try {
setArchive(getArchive().map(x => {
if (!x.raw || !/^peperoncino/i.test(x.name)) return x;
const ev = evaluateProduct(hydrateProductState(x.raw, x, x.code), 5);
return { ...x, portion: 5, rankColor: ev.rankColor, rankPoints: ev.rankPoints, rankText: ev.rankText };
}));
} catch (e) { console.warn(e); }
})();

/* La pasta ha un reparto tutto suo */
(function () {
const OLD = "Pasta, pane e derivati", PASTA = "Pasta", BREAD = "Pane, cereali e derivati";
const split = (p, g) => g !== OLD ? g : ["pasta", "pasta ripiena", "gnocchi"].includes(typeOfProduct(p)) ? PASTA : BREAD;
const i = SECTION_ORDER.indexOf(OLD);
if (i >= 0) SECTION_ORDER.splice(i, 1, PASTA, BREAD);
const baseResolve = resolveGenre;
resolveGenre = p => split(p, baseResolve(p));
try {
setArchive(getArchive().map(x => x.genre === OLD ? { ...x, genre: split({ ...(x.raw || {}), product_name_it: x.name }, OLD) } : x));
const map = genreMap();
Object.keys(map).forEach(code => {
if (map[code] !== OLD) return;
const item = getArchive().find(x => String(x.code) === code);
map[code] = split({ product_name_it: item?.name || "" }, OLD);
});
localStorage.setItem(GENRE_KEY, JSON.stringify(map));
} catch (e) { console.warn(e); }
})();

/* Caffè, orzo e preparati solubili: sono bevande, contano zuccheri e grassi nella porzione */
(function () {
const RE = /^(caff[eè](?![a-z])|orzo\s*(e|&|\+)\s*caff|orzo (solubile|tostato)|cicoria solubile|preparato solubile)/i;
const nameOf = p => String(p?.product_name_it || p?.product_name || "").trim();
const baseType = typeOfProduct;
typeOfProduct = p => RE.test(nameOf(p)) ? "caffè e orzo" : baseType(p);
const baseEvaluate = evaluateProduct;
evaluateProduct = function (p, portion) {
const ev = baseEvaluate(p, portion);
if (!RE.test(nameOf(p))) return ev;
const q = Number(portion) || 5;
const n = p.nutriments || {};
const has = v => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
if (!has(n.sugars_100g)) return { ...ev, rankColor: "grey", rankPoints: 0, rankText: "Dati insufficienti", meritReasons: ["Mancano gli zuccheri: copiali dall’etichetta."] };
const sugar = Number(n.sugars_100g) * q / 100;
const sat = has(n["saturated-fat_100g"]) ? Number(n["saturated-fat_100g"]) * q / 100 : 0;
const score = Math.max(1, Math.min(100, Math.round(85 - 8 * sugar - 8 * sat)));
const color = score >= 65 ? "green" : score >= 45 ? "orange" : "red";
const label = { green: "Verde · Favorevole", orange: "Giallo · Attenzione", red: "Rosso · Da limitare" }[color];
const text = `Nella porzione di ${q} g: zuccheri ${Math.round(sugar * 10) / 10} g`;
const light = { color, label, reason: text + "." };
return { ...ev, rankColor: color, rankPoints: score, rankText: `${label} (${score}/100)`, diabetes: light, liver: light, meritReasons: [text] };
};
try {
setArchive(getArchive().map(x => {
if (!x.raw || !RE.test(x.name || "")) return x;
const ev = evaluateProduct(hydrateProductState(x.raw, x, x.code), x.portion || 5);
return { ...x, genre: "Bevande", rankColor: ev.rankColor, rankPoints: ev.rankPoints, rankText: ev.rankText };
}));
} catch (e) { console.warn(e); }
})();

/* Reparti lunghi divisi in parti più piccole */
const SUB_GENRES = {
"Pane, cereali e derivati": ["Pane e sostituti", "Riso, cereali e farine"],
"Latticini, Formaggi e uova": ["Latte e kefir", "Formaggi", "Uova", "Yogurt e skyr"],
"Dolci, Snack e Colazione": ["Cereali da colazione", "Marmellate, miele e dolcificanti", "Dolci, snack e cacao"]
};
/* il voto continua a ragionare sui reparti di partenza */
function coarseGenre(g) { return Object.keys(SUB_GENRES).find(k => SUB_GENRES[k].includes(g)) || g; }
(function () {
const subGenre = (p, g) => {
if (!SUB_GENRES[g]) return g;
const n = `${p?.product_name_it || p?.product_name || ""}`.toLowerCase();
const [a, b, c, d] = SUB_GENRES[g];
if (g.startsWith("Pane")) return /farina di|^farina|semola|cous ?cous|\briso\b|farro|\borzo\b|polenta/.test(n) && !/^(pan|pane|fette|crackers|grissini)\b/.test(n) ? b : a;
if (g.startsWith("Latticini")) return /\buova\b/.test(n) ? c : /yogh?urt|\bskyr\b|kefir|\byomo\b|m[uü]ller|\blatte\b(?! di)/.test(n) && !/mozzarella|formagg/.test(n) ? (/yogh?urt|\bskyr\b|\byomo\b|m[uü]ller/.test(n) ? d : a) : b;
if (/fiocchi|muesli|m[üu]sli|corn ?flakes|cereali/.test(n)) return a;
return /marmellat|confettur|\bmiele\b|dolcific|gocce zero|stevia/.test(n) ? b : c;
};
const byName = name => {
const n = String(name || "").toLowerCase();
if (/^bevanda.*vegetale.*(avena|soia|mandorla|riso)/.test(n)) return "Alternative vegetali";
if (/^ditaloni|cap+elletti|ravioli|tortell/.test(n)) return "Pasta";
if (/^farina|^semola/.test(n)) return "Riso, cereali e farine";
if (/provolone/.test(n)) return "Formaggi";
if (/cotechino/.test(n)) return "Carne e Salumi";
if (/^(orzo\s*(e|&|\+)\s*caff|orzo solubile|caff[eè](?![a-z]))/.test(n)) return "Bevande";
return "";
};
Object.entries(SUB_GENRES).forEach(([old, parts]) => {
const i = SECTION_ORDER.indexOf(old);
if (i >= 0) SECTION_ORDER.splice(i, 1, ...parts);
});
const splitOld = (p, g) => subGenre(p, g === "Latte, yogurt e kefir" ? "Latticini, Formaggi e uova" : g);
const baseResolve = resolveGenre;
resolveGenre = p => {
const manual = genreMap()[p?.code];
if (manual) return splitOld(p, manual);
return byName(p?.product_name_it || p?.product_name) || subGenre(p, baseResolve(p));
};
try {
const map = genreMap();
const list = getArchive();
Object.keys(map).forEach(code => {
const item = list.find(x => String(x.code) === code);
map[code] = splitOld({ product_name_it: item?.name }, map[code]);
});
localStorage.setItem(GENRE_KEY, JSON.stringify(map));
setArchive(list.map(x => ({ ...x, genre: map[x.code] || byName(x.name) || splitOld({ product_name_it: x.name }, x.genre) })));
} catch (e) { console.warn(e); }
})();

/* Ordine dei tipi dentro ogni reparto: [posizione, etichetta, come riconoscerlo]; conta la prima corrispondenza */
function typeOrder(name, genre) {
/* solo i reparti indicati vengono suddivisi */
const RANGE = { "Pane e sostituti": [1, 4], "Riso, cereali e farine": [6, 9], "Legumi": [10, 16], "Pesce e prodotti ittici": [20, 27], "Latte e kefir": [30, 31], "Formaggi": [40, 45], "Cereali da colazione": [50, 52], "Bevande": [60, 66], "Conserve e Piatti pronti": [70, 78] }[genre];
const T = typeOrder.list || (typeOrder.list = [
[9, "Farina e semola", /^farina|semola/], [3, "Pangrattato", /pan ?grattat|pane grattugiato/], [2, "Fette biscottate", /fette biscottate/], [4, "Cracker e grissini", /cracker|grissini|taralli/], [1, "Pane", /^pane?\b|bauletto/],
[7, "Cous cous", /cous ?cous/], [65, "Orzo e caffè", /orzo.*caff/], [64, "Orzo solubile", /orzo solubile/], [66, "Ginseng e caffè", /ginseng|^caff[eè]/], [6, "Riso", /\briso\b/], [8, "Orzo e farro", /\borzo\b|\bfarro\b/],
[20, "Tonno", /\btonno\b/], [21, "Sgombro", /sgombr/], [22, "Sardine", /sardin|\bsarde\b/], [23, "Salmone", /salmone/], [24, "Seppioline", /sepp/], [25, "Vongole", /vongol/], [26, "Cozze", /cozz/], [27, "Branzino", /branzino/],
[10, "Fagioli borlotti", /borlott|bortolott/], [11, "Fagioli cannellini", /cannellin/], [12, "Fagioli", /fagiol/], [13, "Lenticchie", /lenticch/], [14, "Ceci", /\bceci\b/], [15, "Fave", /\bfave\b/], [16, "Piselli", /pisell/],
[30, "Latte", /\blatte\b(?! di)/], [31, "Kefir", /kefir/],
[40, "Provolone", /provolone/], [41, "Mozzarella", /mozzarella/], [42, "Stracchino", /stracchino/], [43, "Certosa", /certosa/], [44, "Crescenza", /crescenza/], [45, "Formaggio grattugiato", /grattugiat|grana|parmigiano/],
[50, "Fiocchi di avena", /fiocchi/], [51, "Muesli", /muesli|m[uü]sli/], [52, "Corn flakes", /corn ?flakes/],
[61, "Prosecco", /prosecco/], [62, "Birra", /birra/], [60, "Vino", /\bvino\b(?!.*aceto)(?<!aceto di vino)/],
[70, "Passata", /passata/], [71, "Polpa", /polpa/], [74, "Cetrioli", /cetriol/], [75, "Cipolline", /cipollin/], [76, "Melanzane con peperoni", /melanzan.*peperon|peperon.*melanzan/], [77, "Melanzane", /melanzan/], [78, "Peperoncino", /peperoncino/], [73, "Carciofi", /carciof/], [72, "Olive", /\bolive\b/]
]);
const hit = RANGE && T.find(x => x[0] >= RANGE[0] && x[0] <= RANGE[1] && x[2].test(String(name || "").toLowerCase().trim()));
return hit ? { rank: hit[0], label: hit[1] } : { rank: 999, label: "Altri" };
}
/* sottotitolo quando, nel reparto, inizia un nuovo tipo */
function typeHead(genre, names, n) {
const t = typeOrder(names[n], genre);
if (new Set(names.map(x => typeOrder(x, genre).rank)).size < 2 || (n > 0 && typeOrder(names[n - 1], genre).rank === t.rank)) return "";
return `<div style="margin:10px 0 4px;font-weight:bold;color:#176b55">${esc(t.label)}</div>`;
}
