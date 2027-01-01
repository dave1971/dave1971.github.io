// =====================================================================================================
// LA SPIRALE — la vista in prima persona (fasi 0-2, vedi STRATEGIA-PRIMA-PERSONA.md)
//
// Solo grafica: la pianta, la posizione, le creature e gli oggetti arrivano dal C# (GooseGame.Core/Crawler),
// che decide tutto. Qui si costruisce la scena (muri, leve, nicchie, porte, grate, piastre, scale come cubi
// della griglia), si disegna con WebGL alla luce di una torcia e si animano passi, rotazioni e i cambi di
// livello (dissolvenza). Nessuna libreria esterna.
//
// Pianta (DungeonLevel.Rows): # muro  . pavimento  D/d porta  G/g grata  L porta a chiave  > < scale
//   P/p piastra alzata/premuta  K/k leva giu'/su  N nicchia  h muro incrinato  T teletrasporto
//   arredi: B botti  C casse  I colonna  R macerie  A tavolo (solidi, in 3D)  b ossa  e pietrisco  u pozzanghera  f paglia (a terra)
//
// Mondo: la casella (x, y) occupa [x, x+1] in X e [y, y+1] in Z; muri alti 1, occhi a 0.5.
// Nord = -Z (yaw 0), Est = +X (yaw 90 gradi).
// =====================================================================================================
// (1.113.1) le immagini con la versione del gioco nell'indirizzo (la stessa ?v= con cui si carica questo modulo):
// cambiando un'immagine senza cambiarle nome, il browser non tiene quella vecchia.
const ASSET_V = new URL(import.meta.url).searchParams.get('v') || '';
function assetUrl(u) { if (u.startsWith('data:')) return u; const x = new URL(u, document.baseURI); if (ASSET_V) x.searchParams.set('v', ASSET_V); return x.href; }


let gl = null, canvas = null, dotnet = null, prog = null, raf = 0;
let meshes = [];            // { tex, buf, count, cut, glow }
let textures = {};
let propSprites = [];       // (1.111.13) arredi disegnati come immagine rivolta verso chi guarda (il sarcofago)
let sprites = [];           // { id, x, y, tex, w, h, lift, dx, dz, from, t0, flash } creature (si muovono)
let spriteTex = {};         // texture delle creature per url
let items = [];             // gli oggetti (billboard piccoli), ricostruiti a ogni cambio
let glyphTex = {};          // texture delle emoji degli oggetti
let rowsNow = [];
let fadeT0 = -1;            // dissolvenza dopo un teletrasporto o un cambio di livello
let spriteBuf = null;
let cam = { x: 0, z: 0, yaw: 0 };
let anim = null;            // { from, to, t0, dur, bump }
let animTimer = 0;          // chiude l'animazione anche se la pagina non ridisegna (scheda in secondo piano)
let haltUntil = 0;          // (1.102.14) trappola vista: fino a quando i passi sono fermi
const STEPS = new Set(['forward', 'back', 'left', 'right']);
let queue = [], busy = false;           // comandi in attesa che finisca l'animazione (max 3)
let onKey = null, onClick = null;
const STEP_MS = 190, TURN_MS = 170, BUMP_MS = 180;
const BAR_TOP = 0.86;                                                  // (1.115.34) le barre dei PV non salgono oltre: quella del drago grande restava fuori schermo
const TALL_BAR = 0.925;                                                // (1.137.0) i mostri alti fino al soffitto: la barra sopra i capelli, non sulla faccia
const BIG_W = 1.2;                                                     // (1.115.34) da questa larghezza un mostro e' 'grosso' e nei gruppi va in seconda fila

// ----------------------------------------------------------------------------------------- API (Blazor)

// (1.114.0) decor: per la proprieta' dell'eroe, una riga per riga della pianta ('0' + 1 all'aperto, + 2 il baule del cuore);
// furniture: il campionario dei mobili [{ m: segno, e: emoji, img, w, flat, glow, tint, o: all'aperto }]
export function init(canvasEl, dotnetRef, rows, x, y, facing, creatures, itemList, theme, decor, furniture, city) {
    dispose();
    canvas = canvasEl; dotnet = dotnetRef;
    gl = canvas.getContext('webgl2', { antialias: true }) || canvas.getContext('webgl', { antialias: true });
    if (!gl) return false;
    prog = buildProgram();
    // il tema (1.86.0): pareti, pavimento e soffitto della proprieta' di un eroe; senza tema, il dungeon di sempre
    // "torre:1" = il tema e lo stato della casa (1.87.0: 0 malandata = sporco e ragnatele, 2 bella = pulita e calda)
    // (1.115.26) "torre:2:crypt:cellar": con la casa bella i rivestimenti del piano (le immagini dell'utente: pareti, pavimento e soffitto)
    const [thName, thCond, finWall, finFloor] = String(theme || '').split(':');
    const th = finWall ? { ...(THEMES[thName] || {}), wallImg: `assets/CrawlerImages/wall_${finWall}.webp`,
                           floorImg: `assets/CrawlerImages/floor_${finFloor}.webp`,
                           ceilImg: FINISH_CEIL[finFloor] || `assets/CrawlerImages/floor_${finFloor}.webp`,
                           nicheImg: `assets/CrawlerImages/wall_${finWall}_niche.webp` }      // (1.128.0) il tratto di muro con la nicchia, dello stesso rivestimento
                       : THEMES[thName] || {};
    const cond = thCond === undefined ? 1 : Number(thCond);
    const dress = p => (thName && THEMES[thName] ? dressed(p, cond) : p);
    textures = {
        wall: makeTexture(dress(th.wall || paintWall)), door: makeTexture(paintDoor), floor: makeTexture(dress(th.floor || paintFloor)),
        ceil: makeTexture(dress(th.ceil || paintCeiling)), stairs: makeTexture(paintStairs), stairsUp: makeTexture(paintStairsUp),
        stairsDownWall: makeTexture(dress(th.wall || paintWall)), stairsUpWall: makeTexture(dress(th.wall || paintWall)),
        locked: makeTexture(paintLocked), gate: makeTexture(paintGate), lever0: makeTexture(paintLeverDown),
        lever1: makeTexture(paintLeverUp), niche: makeTexture(paintNiche), cracked: makeTexture(paintCracked),
        plate0: makeTexture(paintPlateUp), plate1: makeTexture(paintPlateDown), tele: makeTexture(paintTeleporter),
        trap: makeTexture(paintTrap), trapDarts: makeTexture(paintTrap), trapDartsSpent: makeTexture(paintTrapSprung), trapGas: makeTexture(paintTrap), trapGasSpent: makeTexture(paintTrapSprung), trapSpikes: makeTexture(paintTrap), trapSpikesSpent: makeTexture(paintTrapSprung), trapHalf: makeTexture(paintTrapHalf), pit: makeTexture(paintPit),
        sprung: makeTexture(paintTrapSprung), pitOpen: makeTexture(paintPitOpen), trapLine: makeTexture(paintTrapLine),
        wallTrap: makeTexture(paintWallTrap), wallDarts: makeTexture(paintWallTrap), wallDartsSpent: makeTexture(paintWallTrap), wallBlades: makeTexture(paintWallTrap), wallBladesSpent: makeTexture(paintWallTrap), wallGas: makeTexture(paintWallTrap), wallGasSpent: makeTexture(paintWallTrap), wallTrapSpent: makeTexture(paintWallTrap),
        trapFire: makeTexture(paintTrap), trapFireSpent: makeTexture(paintTrapSprung),
        // gli arredi (1.78.0)
        barrel: makeTexture(paintBarrel), barrelTop: makeTexture(paintBarrelTop), crate: makeTexture(paintCrate),
        pillar: makeTexture(paintPillar), rubble: makeTexture(paintRubble), wood: makeTexture(paintWood),
        bones: makeTexture(paintBones), remains: makeTexture(paintBones), debris: makeTexture(paintDebris), puddle: makeTexture(paintPuddle), straw: makeTexture(paintStraw),
        coffin: makeTexture(paintCoffin), embers: makeTexture(paintEmbers)
    };
    themeGlow = th.glow || 0;
    // (1.114.0) all'aperto: l'erba (o il selciato), il cielo e gli alberi (o la siepe, il muro del cimitero) al posto dei muri;
    // la facciata della casa vista da fuori usa la stessa texture dei muri di dentro
    textures.ground = makeTexture(th.ground || paintGrass); textures.sky = makeTexture(paintSky);
    textures.outWall = makeTexture(th.outWall || paintTreeLine); textures.wallOut = textures.wall;
    textures.heartChest = chestTexture();
    // (1.124.0) la citta' degli eroi: le case dei lotti, la fontana, le porte (city = HeroCityWalk dal Core)
    cityNow = th.city ? (city || {}) : null;
    if (th.groundImg) loadWallImage(th.groundImg, null, 'ground');
    FURN = {};
    for (const f of furniture || []) {
        FURN[f.m] = f;
        if (f.flat) { textures['furn:' + f.m] = f.m === 'u' ? makeTexture(paintPuddle) : flatTexture(f); if (f.img) loadWallImage(f.img, null, 'furn:' + f.m); }
    }
    if (th.wallImg) loadWallImage(th.wallImg, thName && thCond !== undefined ? cond : null);
    if (th.dartsImg) loadWallImage(th.dartsImg, thName && thCond !== undefined ? cond : null, 'wallDarts', true);   // armata: con l'alone rosso
    if (th.dartsSpentImg) loadWallImage(th.dartsSpentImg, thName && thCond !== undefined ? cond : null, 'wallDartsSpent');   // (1.111.10) le bocche vuote
    if (th.dartPlateSpentImg) loadWallImage(th.dartPlateSpentImg, null, 'trapDartsSpent');
    if (th.bladesImg) { loadWallImage(th.bladesImg, null, 'wallBlades', true); loadWallImage(th.bladesImg, null, 'wallBladesSpent'); }   // (1.112.1) le lame dal muro
    if (th.gasImg) { loadWallImage(th.gasImg, null, 'trapGas', true); loadWallImage(th.gasImg, null, 'trapGasSpent'); }   // (1.111.14) il gas: armata con l'alone
    // (1.112.4) le lance dal pavimento: armata con l'alone; (1.124.1) la piastra con i buchi vuoti, le punte sono in 3D (addSpikeTips)
    if (th.spikesImg) loadWallImage(th.spikesSpentImg || th.spikesImg, null, 'trapSpikes', true);
    if (th.spikesSpentImg) loadWallImage(th.spikesSpentImg, null, 'trapSpikesSpent');
    if (th.floorImg) loadWallImage(th.floorImg, thName && thCond !== undefined ? cond : null, 'floor');
    if (th.dartPlateImg) loadWallImage(th.dartPlateImg, null, 'trapDarts', true);     // (1.111.9) armata: alone rosso
    if (th.ceilImg) loadWallImage(th.ceilImg, thName && thCond !== undefined ? cond : null, 'ceil');
    if (th.nicheImg) loadWallImage(th.nicheImg, thName && thCond !== undefined ? cond : null, 'niche');
    else overlayOnWall(th, dress, 'niche', NICHE_OVR, false);      // (1.128.0) senza un'immagine sua: la cornice trasparente sopra la parete del tema
    if (th.crackedImg) loadWallImage(th.crackedImg, thName && thCond !== undefined ? cond : null, 'cracked');   // (1.115.9) il muro incrinato da sfondare
    if (th.trapImg) loadWallImage(th.trapImg, null, 'trap', true);          // (1.114.3) le altre trappole a pavimento (fuoco, allarme...): armata con l'alone
    if (th.trapSpentImg) loadWallImage(th.trapSpentImg, null, 'sprung');     // scattate o disinnescate
    loadWallImage('assets/CrawlerImages/bones.webp', null, 'bones');        // (1.111.11) le ossa a terra: l'immagine dell'utente; (1.115.12) ora solo decorazione sparsa
    loadWallImage('assets/CrawlerImages/remains.webp', null, 'remains');    // (1.115.12) i resti dei mostri sconfitti (HRMonsterDefeated2)
    buildLevers(th, dress, thName && thCond !== undefined ? cond : null);   // (1.114.13) la leva trasparente sopra la parete del tema
    // (1.115.1) le bocche dei dardi in trasparenza sopra la parete (HR_Trap_Wall_Dart, vista frontale): armata con l'alone
    // (1.115.6) solo la vista frontale (la prospettiva la fa il motore), le bocche piu' piccole: dardi, non lance
    if (th.dartsOvr) overlayOnWall(th, dress, 'wallDarts', th.dartsOvr, true, th.dartsOvrScale);
    // (1.115.7) le punte dei dardi in 3D, che escono dalle bocche quando la trappola e' armata e scoperta
    dartTips = !!th.dartTips; dartTipScale = th.dartsOvrScale || 1;
    textures.dartMetal = canvasTexture(32, 32, g => {
        const gr = g.createLinearGradient(0, 0, 32, 32);
        gr.addColorStop(0, '#d9dde2'); gr.addColorStop(0.45, '#8d939b'); gr.addColorStop(0.55, '#b9bec5'); gr.addColorStop(1, '#4a4f56');
        g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
    });
    if (th.dartsSpentOvr) overlayOnWall(th, dress, 'wallDartsSpent', th.dartsSpentOvr, false, th.dartsOvrScale);
    // (1.115.14) le bocchette del gas (HR_Trap_Gas_Both) in trasparenza, uguali armate e scattate (armata: l'alone), in ogni tema:
    // sulla parete sempre, sul pavimento dove il tema non ha un'immagine sua del gas (le fogne)
    // (1.115.16) la piastra a pressione (HRPiastraPressione, raddrizzata dall'alto) sul pavimento del tema: alzata e premuta
    const plateOvr = th.plateOvr === undefined ? PLATE_OVR : th.plateOvr;
    if (plateOvr) {
        overlayOnWall(th, dress, 'plate0', plateOvr.up, false, PLATE_OVR_SCALE, true);
        overlayOnWall(th, dress, 'plate1', plateOvr.down, false, PLATE_OVR_SCALE, true);
    }
    // (1.115.18) la botola (HR_Trap_Floor): coperta di rami quando e' scoperta (con l'alone), aperta quando e' scattata
    overlayOnWall(th, dress, 'pit', PIT_OVR.armed, true, PIT_OVR_SCALE, true);
    overlayOnWall(th, dress, 'pitOpen', PIT_OVR.open, false, PIT_OVR_SCALE, true);
    // (1.115.18) le scale: ci si entra camminando e si cambia livello
    // (1.123.3) le immagini dell'utente (HRScalaDown, HRScalaUp) coprono tutto il blocco di parete, in ogni tema
    loadWallImage(STAIRS_IMG.down, null, 'stairsDownWall');
    // (1.124.7) la porta di legno (HRDoor) e la grata a cancello (HRGrataCancello) dell'utente; la porta chiusa a chiave e' la stessa
    // porta con un lucchetto dorato sopra la serratura
    loadWallImage(DOOR_IMG, null, 'door');
    trapLineOverFloor(th, dress);          // (1.124.9) la casella fra le bocche di una trappola a parete: il pavimento del livello + le righe rosse
    // (1.124.8) il leggio della biblioteca (HRBibliotecaLeggio): una nicchia segnata come leggio nel livello (decor +32)
    textures.lectern = makeTexture(paintNiche); loadWallImage(LECTERN_IMG, null, 'lectern');
    loadWallImage(GATE_IMG, null, 'gate');
    lockedDoorTexture();
    loadWallImage(STAIRS_IMG.up, null, 'stairsUpWall');
    // (1.115.19) le lame dal muro (HR_Trap_WallBlades_Both) in trasparenza sulla parete del tema, uguali armate e scattate
    // (armata e scoperta: l'alone); un tema puo' ancora avere un'immagine sua intera (bladesImg)
    if (!th.bladesImg) {
        overlayOnWall(th, dress, 'wallBlades', BLADES_OVR, true, BLADES_OVR_SCALE);
        overlayOnWall(th, dress, 'wallBladesSpent', BLADES_OVR, false, BLADES_OVR_SCALE);
    }
    // (1.115.27) i getti di fuoco (HR_Trap_Lava_Floor_Both): una sola immagine per pavimento e parete, armati e scattati
    overlayOnWall(th, dress, 'trapFire', FIRE_OVR, true, 1, true);
    overlayOnWall(th, dress, 'trapFireSpent', FIRE_OVR, false, 1, true);
    overlayOnWall(th, dress, 'wallTrap', FIRE_OVR, true, FIRE_OVR_WALL);
    overlayOnWall(th, dress, 'wallTrapSpent', FIRE_OVR, false, FIRE_OVR_WALL);
    // (1.115.27) la piastra dei dardi a pavimento (HR_Trap_Dart_Floor): armata con le punte, scattata senza; dove il tema non ha la sua
    if (!th.dartPlateImg) overlayOnWall(th, dress, 'trapDarts', DARTFLOOR_OVR.armed, true, 1, true);
    if (!th.spikesImg) {          // (1.124.1) le lance dal pavimento: le grate sul pavimento del tema, le punte in 3D
        overlayOnWall(th, dress, 'trapSpikes', DARTFLOOR_OVR.spent, true, 1, true);
        overlayOnWall(th, dress, 'trapSpikesSpent', DARTFLOOR_OVR.spent, false, 1, true);
    }
    if (!th.dartPlateSpentImg) overlayOnWall(th, dress, 'trapDartsSpent', DARTFLOOR_OVR.spent, false, 1, true);
    const gasOvr = th.gasOvr === undefined ? GAS_OVR : th.gasOvr;
    if (gasOvr) {
        overlayOnWall(th, dress, 'wallGas', gasOvr, true, GAS_OVR_WALL);
        overlayOnWall(th, dress, 'wallGasSpent', gasOvr, false, GAS_OVR_WALL);
        if (!th.gasImg) {
            overlayOnWall(th, dress, 'trapGas', gasOvr, true, 1, true);
            overlayOnWall(th, dress, 'trapGasSpent', gasOvr, false, 1, true);
        }
    }
    glyphTex = {};
    spriteBuf = gl.createBuffer();
    loadLevel(rows, creatures, itemList, decor);
    cam = { x: x + 0.5, z: y + 0.5, yaw: facing * Math.PI / 2 };
    onKey = e => {
        const t = e.target && e.target.tagName;
        if (t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA' || e.ctrlKey || e.altKey || e.metaKey) return;
        const cmd = KEYS[e.code];
        if (!cmd) return;
        e.preventDefault();
        if (e.repeat && queue.length) return;      // tasto tenuto premuto: non accumula passi
        command(cmd);
    };
    // (1.102.13) un clic su un mostro lo propone come bersaglio (la pagina decide: se non e' in un gruppo davanti e' il solito "usa")
    onClick = e => {
        const hit = pick(e);
        command(hit != null ? 'focus:' + hit : 'use');
    };
    window.addEventListener('keydown', onKey);
    canvas.addEventListener('click', onClick);
    raf = requestAnimationFrame(frame);
    return true;
}

// Un comando (dalla tastiera, dal clic sulla vista o dai pulsanti della pagina). Durante un'animazione va
// in coda (fino a 3: i tocchi rapidi contano tutti, ma non si accumula una lunga camminata).
export function command(cmd) {
    if (!dotnet) return;
    if (STEPS.has(cmd) && performance.now() < haltUntil) return;      // la corsa e' ferma: il passo si butta (non va in coda)
    if (busy || anim) { if (queue.length < 3) queue.push(cmd); return; }
    busy = true;
    dotnet.invokeMethodAsync('Command', cmd).then(apply).catch(e => console.error('La Spirale:', e)).finally(() => { busy = false; if (!anim) next(); });
}

// Insieme (fase 5): l'esito di una mossa arrivata dal server (anche di un altro giocatore). Se la vista sta
// animando, aspetta la fine dell'animazione.
let remoteQ = [];
export function remote(r) {
    if (!dotnet) return;
    if (anim) { if (remoteQ.length < 8) remoteQ.push(r); return; }
    apply(r);
}

export function dispose() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0; clearTimeout(animTimer);
    if (onKey) window.removeEventListener('keydown', onKey);
    if (canvas && onClick) canvas.removeEventListener('click', onClick);
    onKey = onClick = null; dotnet = null; anim = null; queue = []; busy = false; remoteQ = []; haltUntil = 0;
    cityNow = null; dying = []; crumbleIds = new Set();
    dragonQ = []; if (fx2d) { fx2d.el.style.display = 'none'; fx2d = null; }
    gl = null; canvas = null; meshes = []; sprites = []; propSprites = []; items = []; glyphTex = {}; spriteTex = {}; solidCache = {}; picks = [];
}

function loadLevel(rows, creatures, itemList, decor) {
    decorNow = decor || null;
    setLevel(rows);
    sprites = [];
    setCreatures(creatures || [], false);
    setItems(itemList || []);
}

// Le creature vive, per id: quelle che si sono spostate scivolano verso la nuova casella, le nuove
// compaiono, quelle che mancano (uccise) spariscono.
function setCreatures(list, animate) {
    const now = performance.now(), old = new Map(sprites.map(s => [s.id, s]));
    const alive = new Set(list.map(c => c.id));
    for (const s of sprites) if (!alive.has(s.id) && crumbleIds.has(s.id) && s.tex) {
        crumbleIds.delete(s.id);
        const dust = Array.from({ length: 46 }, () => ({ b: Math.random(), u: Math.random() - 0.5, vx: (Math.random() - 0.5) * 0.25, sz: 0.012 + Math.random() * 0.02 }));
        dying.push({ ...s, t0: now, dust, from: null });
    }
    sprites = list.map(c => {
        const s = old.get(c.id) || { id: c.id, x: c.x, y: c.y, tex: null, w: 1.0, h: 0.7, lift: 0.02, dx: 0, dz: 0, flash: 0 };
        if (animate && (s.x !== c.x || s.y !== c.y)) { s.from = { x: s.x, y: s.y }; s.t0 = now; }
        s.x = c.x; s.y = c.y; s.gi = c.gi || 0; s.gn = c.gn || 1;
        s.tall = !!c.tall;                                                 // (1.137.0) alto fino al soffitto, anche in gruppo
        s.tint = c.tint || 0;                                              // figure ferite: arrossate
        s.hp = typeof c.hp === 'number' ? c.hp : -1;                       // (1.102.9) la barra dei PV (-1 = nessuna)
        s.focus = !!c.focus; s.monster = c.id < 1000;                      // (1.102.13) il bersaglio scelto; solo i mostri si cliccano
        if (typeof c.lift === 'number') s.lift = c.lift;                   // ...e piu' in basso (a terra)
        if (typeof c.w === 'number' && c.w > 0 && s.w !== c.w) { s.w = c.w; if (s.tex && spriteTex[c.url]) s.h = s.w * spriteTex[c.url].ratio; }   // immagini frontali: larghezza propria
        if (!s.tex) loadSprite(s, c.url);
        return s;
    });
}

// ------------------------------------------------------------------------------------------ risposta C#

// r = { x, y, facing, mode: 'step'|'turn'|'bump'|'none', bumpDir, rows (se la pianta e' cambiata),
//       items (se gli oggetti sono cambiati), creatures (se si sono mossi o sono morti), newLevel,
//       fade (teletrasporto o scale), hurt (il party e' stato colpito), hits (id dei mostri colpiti),
//       fxDelay (ms: un colpo magico e' in volo) e spellHits (i mostri che colpisce) }
// Con un colpo magico i mostri restano dove sono finche' la sfera non arriva: poi lampeggiano e chi e' morto sparisce.
// (1.115.17) La sequenza: incantesimo lanciato, impatto (il lampo), poi il mostro morto sparisce e INSIEME compaiono i
// suoi tesori e i resti (items e pianta aspettano con i mostri). Se arriva un'altra mossa prima, l'attesa si chiude subito.
let pendingCreatures = null, pendingFlush = null;
// (1.124.1) i non morti distrutti dallo Scaccia: invece di sparire si sbriciolano (dall'alto in basso, con la polvere)
let dying = [], crumbleIds = new Set();
const CRUMBLE_MS = 1300;
function flushPending() {
    if (!pendingFlush) return;
    clearTimeout(pendingCreatures); pendingCreatures = null;
    const f = pendingFlush; pendingFlush = null; f();
}
function apply(r) {
    if (!r || !gl) return;
    flushPending();
    for (const id of r.crumble || []) crumbleIds.add(id);
    if (r.newLevel && cityNow) return;            // (1.124.0) fra piazza e quartiere la vista riparte (StartView) con le case nuove
    if (r.newLevel) loadLevel(r.rows, r.creatures, r.items, r.decor);
    else {
        const delayed = r.creatures && r.fxDelay > 0;
        if (r.rows && !delayed) { animateLevers(rowsNow, r.rows); setLevel(r.rows); }
        if (r.items && !delayed) setItems(r.items);
        if (delayed) {
            const list = r.creatures, ids = r.spellHits || [], rows = r.rows, its = r.items;
            const land = () => {
                if (!gl) return;                                             // nel frattempo la vista e' stata chiusa
                if (rows) { animateLevers(rowsNow, rows); setLevel(rows); }
                if (its) setItems(its);
                setCreatures(list, true);
            };
            pendingFlush = land;
            pendingCreatures = setTimeout(() => {
                const t = performance.now();
                for (const id of ids) { const s = sprites.find(s => s.id === id); if (s) s.flash = t; }
                pendingCreatures = setTimeout(() => { pendingCreatures = null; const f = pendingFlush; pendingFlush = null; if (f) f(); }, 220);   // il lampo si vede, poi chi e' morto sparisce e cadono i tesori
            }, r.fxDelay);
        }
        else if (r.creatures) setCreatures(r.creatures, true);
        else if (r.fxDelay > 0) {
            const ids = r.spellHits || [];
            setTimeout(() => { const t = performance.now(); for (const id of ids) { const s = sprites.find(s => s.id === id); if (s) s.flash = t; } }, r.fxDelay);
        }
    }
    const now = performance.now();
    for (const id of r.hits || []) { const s = sprites.find(s => s.id === id); if (s) s.flash = now; }
    const pushAt = r.dragon && r.dragon.length ? startDragon(r.dragon) : 0;   // (1.137.0) quando le ali spingono indietro il party
    if (r.hurt && !(r.dragon && r.dragon.length)) flashHurt();
    if (r.fade) fadeT0 = performance.now();
    if (r.halt > 0) {                                                  // il Ladro ha visto una trappola: stop
        queue = queue.filter(c => !STEPS.has(c));
        haltUntil = performance.now() + r.halt;
        if (canvas && canvas.parentElement) {
            const v = canvas.parentElement;
            v.classList.remove('gg-halt'); void v.offsetWidth; v.classList.add('gg-halt');
            setTimeout(() => v.classList.remove('gg-halt'), r.halt);
        }
    }
    if (typeof r.x !== 'number') return;           // comando ignorato (una finestra aperta, l'automatico fermato): la vista resta dov'e'
    const from = { ...cam };
    const to = { x: r.x + 0.5, z: r.y + 0.5, yaw: nearestYaw(cam.yaw, r.facing * Math.PI / 2) };
    if (r.mode === 'step') anim = { from, to, t0: performance.now(), dur: STEP_MS };
    else if (r.mode === 'turn') anim = { from, to, t0: performance.now(), dur: TURN_MS };
    else if (r.mode === 'push') anim = { from, to, t0: pushAt, dur: PUSH_MS, push: true };
    else if (r.mode === 'bump') {
        const a = (r.facing + r.bumpDir) * Math.PI / 2;
        anim = { from, to, t0: performance.now(), dur: BUMP_MS, bump: { dx: Math.sin(a) * 0.12, dz: -Math.cos(a) * 0.12 } };
    }
    else cam = to;
    clearTimeout(animTimer);
    if (anim) { const a = anim; animTimer = setTimeout(() => { if (anim === a) finish(); }, Math.max(0, a.t0 - performance.now()) + a.dur + 60); }
}

function finish() {
    cam = anim.to; anim = null;
    while (remoteQ.length && !anim) apply(remoteQ.shift());
    if (!anim && !busy) next();
}

function next() {
    if (queue.length) command(queue.shift());
}

function nearestYaw(cur, target) {
    while (target - cur > Math.PI) target -= 2 * Math.PI;
    while (cur - target > Math.PI) target += 2 * Math.PI;
    return target;
}

const KEYS = {
    KeyW: 'forward', ArrowUp: 'forward', KeyS: 'back', ArrowDown: 'back',
    KeyA: 'left', KeyD: 'right', KeyQ: 'turnLeft', ArrowLeft: 'turnLeft', KeyE: 'turnRight', ArrowRight: 'turnRight',
    Space: 'use', Enter: 'use', KeyZ: 'wait', KeyX: 'rest', KeyG: 'pickup', KeyF: 'attack', KeyR: 'round'
};

// ---------------------------------------------------------------------------------------------- scena

// (1.114.0) la proprieta' dell'eroe: le caselle all'aperto e il baule del cuore (decor), i mobili (FURN)
let decorNow = null;
// (1.115.13) una nicchia col lato scritto nel livello (decor +4, lato in +8: 0 N, 1 E, 2 S, 3 W) si vede solo da quel lato
const FACE_D = [[0, -1], [1, 0], [0, 1], [-1, 0]];
function nicheSide(x, y, dx, dy) {
    const v = decorNow && decorNow[y] ? decorNow[y].charCodeAt(x) - 48 : 0;
    if (!(v & 4)) return true;
    const [fx, fy] = FACE_D[(v >> 3) & 3];
    return fx === dx && fy === dy;
}
let FURN = {};
const OUT_H = 2;            // all'aperto gli alberi e la facciata della casa sono alti il doppio, il cielo sta lassu'

function setLevel(rows) {
    rowsNow = rows;
    propSprites = [];
    const H = rows.length, W = rows[0].length;
    const at = (x, y) => (y < 0 || y >= H || x < 0 || x >= W) ? '#' : rows[y][x];
    const solid = cityNow ? (c => '#KkNhwWvVsSqX'.includes(c))      // (1.124.0) in citta' le porte (< >) sono passaggi
                          : (c => '#KkNhwWvVsSqX<>'.includes(c));   // (1.115.18) le scale sono un vano nel muro
    const covered = cityCovered();
    const deco = (x, y) => decorNow && y >= 0 && y < decorNow.length && x >= 0 && x < decorNow[y].length ? decorNow[y].charCodeAt(x) - 48 : 0;
    const out = (x, y) => (deco(x, y) & 1) === 1;
    const inside = (x, y) => !solid(at(x, y)) && !out(x, y);
    const nearInside = (x, y) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (inside(x + dx, y + dy)) return true; return false; };
    const MOUTHS = 'wWvVsSqX';
    // la faccia (dx,dy) della bocca in (x,y) guarda il passaggio della trappola se, andando in quella direzione, si arriva
    // all'altra bocca prima di un muro
    const mouthFaces = (x, y, dx, dy) => {
        for (let k = 1; k < 64; k++) {
            const c2 = at(x + dx * k, y + dy * k);
            if (MOUTHS.includes(c2)) return true;
            if (solid(c2)) return false;
        }
        return false;
    };
    const wallTex = { '#': 'wall', K: 'lever0', k: 'lever1', N: 'niche', h: 'cracked', w: 'wallTrap', v: 'wallDarts', V: 'wallDartsSpent', s: 'wallBlades', S: 'wallBladesSpent', q: 'wallGas', X: 'wallGasSpent', W: 'wallTrapSpent', '>': 'stairsDownWall', '<': 'stairsUpWall' };
    const floorTex = { '>': 'stairs', '<': 'stairsUp', P: 'plate0', p: 'plate1', T: 'tele', '^': 'trap', j: 'trapDarts', ',': 'trapHalf', _: 'pit', x: 'sprung', J: 'trapDartsSpent', m: 'trapGas', M: 'trapGasSpent', z: 'trapSpikes', Z: 'trapSpikesSpent', O: 'pitOpen', ';': 'trapLine', F: 'trapFire', E: 'trapFireSpent' };
    const groups = {};
    const g = k => groups[k] || (groups[k] = []);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const c = at(x, y);
        if (solid(c)) {
            if (covered.has(x + ',' + y)) continue;                  // (1.124.0) un lotto o la fontana: li disegna buildCity
            // una faccia per ogni lato che da' su una casella aperta (le leve da ogni lato aperto; (1.115.13) le nicchie col lato scritto nel livello solo da quello)
            // (1.114.0) verso una casella all'aperto: alta il doppio, alberi (o siepe...) oppure la facciata della casa
            // (1.115.8) le bocche di una trappola a parete solo sul lato che da' sul passaggio della trappola (fra le due bocche):
            // sugli altri lati del blocco (un corridoio parallelo...) e' un muro qualunque
            const face = (nx, ny) => g(out(nx, ny) && c === '#' ? (nearInside(x, y) ? 'wallOut' : 'outWall')
                                       : MOUTHS.includes(c) && !mouthFaces(x, y, nx - x, ny - y) ? 'wall'
                                       : c === 'N' && !nicheSide(x, y, nx - x, ny - y) ? 'wall' : c === 'N' && (deco(x, y) & 32) ? 'lectern' : wallTex[c]);   // (1.115.13); (1.124.8) il leggio
            const hh = (nx, ny) => out(nx, ny) ? OUT_H : 1;
            let h;
            if (!solid(at(x, y - 1))) { h = hh(x, y - 1); quad(face(x, y - 1), [x + 1, 0, y], [x, 0, y], [x, h, y], [x + 1, h, y], NO_NORMAL, 1, h); }
            if (!solid(at(x, y + 1))) { h = hh(x, y + 1); quad(face(x, y + 1), [x, 0, y + 1], [x + 1, 0, y + 1], [x + 1, h, y + 1], [x, h, y + 1], NO_NORMAL, 1, h); }
            if (!solid(at(x - 1, y))) { h = hh(x - 1, y); quad(face(x - 1, y), [x, 0, y], [x, 0, y + 1], [x, h, y + 1], [x, h, y], NO_NORMAL, 1, h); }
            if (!solid(at(x + 1, y))) { h = hh(x + 1, y); quad(face(x + 1, y), [x + 1, 0, y + 1], [x + 1, 0, y], [x + 1, h, y], [x + 1, h, y + 1], NO_NORMAL, 1, h); }
            if (c === 'v' && dartTips)                                   // (1.115.7) le punte 3D dalle bocche, su ogni lato aperto
                for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) if (!solid(at(x + dx, y + dy)) && mouthFaces(x, y, dx, dy)) addDartTips(g('dartMetal'), x, y, dx, dy);
            continue;
        }
        const o = out(x, y);
        quad(g(cityNow && (c === '<' || c === '>') ? 'ground' : floorTex[c] || (o ? 'ground' : 'floor')), [x, 0, y + 1], [x + 1, 0, y + 1], [x + 1, 0, y], [x, 0, y]);
        if (o && cityNow) { /* in citta' il cielo e' lo sfondo */ }
        else if (o) quad(g('sky'), [x, OUT_H, y], [x + 1, OUT_H, y], [x + 1, OUT_H, y + 1], [x, OUT_H, y + 1]);
        else {
            quad(g('ceil'), [x, 1, y], [x + 1, 1, y], [x + 1, 1, y + 1], [x, 1, y + 1]);
            // (1.114.0) sopra la porta di casa, vista da fuori: la facciata fra l'architrave e il cielo
            if (out(x, y - 1)) quad(g('wallOut'), [x + 1, 1, y], [x, 1, y], [x, OUT_H, y], [x + 1, OUT_H, y]);
            if (out(x, y + 1)) quad(g('wallOut'), [x, 1, y + 1], [x + 1, 1, y + 1], [x + 1, OUT_H, y + 1], [x, OUT_H, y + 1]);
            if (out(x - 1, y)) quad(g('wallOut'), [x, 1, y], [x, 1, y + 1], [x, OUT_H, y + 1], [x, OUT_H, y]);
            if (out(x + 1, y)) quad(g('wallOut'), [x + 1, 1, y + 1], [x + 1, 1, y], [x + 1, OUT_H, y], [x + 1, OUT_H, y + 1]);
        }
        if (c === 'z') addSpikeTips(g('dartMetal'), x, y);       // (1.124.1) le punte delle lance che spuntano dai buchi
        if (deco(x, y) & 2) propSprites.push({ x, y, tex: textures.heartChest, w: 0.62, h: 0.44, lift: 0, dx: 0, dz: 0, flash: 0, glow: o ? 0.42 : 0.12 });   // il baule del cuore
        if ('DdLGg'.includes(c)) {
            // il battente sta a meta' casella, di traverso al passaggio; aperta = sollevata quasi tutta nel soffitto
            const lift = c === 'd' || c === 'g' ? 0.88 : 0;
            const t = g(c === 'L' ? 'locked' : (c === 'G' || c === 'g') ? 'gate' : 'door');
            const nsPassage = solid(at(x - 1, y)) && solid(at(x + 1, y));
            const m = 0.06;     // un filo di margine dagli stipiti
            if (nsPassage) quad(t, [x + m, lift, y + 0.5], [x + 1 - m, lift, y + 0.5], [x + 1 - m, 1 + lift, y + 0.5], [x + m, 1 + lift, y + 0.5]);
            else quad(t, [x + 0.5, lift, y + 1 - m], [x + 0.5, lift, y + m], [x + 0.5, 1 + lift, y + m], [x + 0.5, 1 + lift, y + 1 - m]);
        }
        if (c === 'Q') {                                // (1.111.13) il sarcofago: l'immagine dell'utente, in piedi al centro della casella
            const s = { x, y, tex: null, w: 0.92, h: 0.48, lift: 0, dx: 0, dz: 0, flash: 0 };
            loadSprite(s, 'assets/CrawlerImages/coffin.webp');
            propSprites.push(s);
        }
        else if (FURN[c]) placeFurniture(FURN[c], x, y, g, o);      // (1.138.0) prima i mobili: pozzanghera, macerie e braci hanno l'immagine
        else if ('BCIRAbeufyc'.includes(c)) buildProp(c, x, y, g);
    }
    buildCity(g, (x, y) => solid(at(x, y)));
    for (const m of meshes) gl.deleteBuffer(m.buf);
    meshes = Object.entries(groups).map(([k, v]) => {
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
        const open = k.endsWith('|o'), tk = open ? k.slice(0, -2) : k;                            // (1.138.0) un arredo steso all'aperto: luce del giorno
        const furn = tk.startsWith('furn:') ? FURN[tk.slice(5)] : null;
        const daylight = (cityNow ? { ground: 0.74, outWall: 0.55 } : { sky: 0.85, ground: 0.42, outWall: 0.36, wallOut: 0.36 })[k]     // (1.114.0) all'aperto: luce del giorno, senza tremolio; (1.124.0) in citta' piena luce
            || (k.startsWith('city') ? CITY_GLOW[k.slice(0, 5)] || 0.5 : 0);                    // (1.124.0) le case della citta'
        return { tex: tk, buf, count: v.length / 8, cut: k === 'gate' || DECALS.includes(k) || furn || k.startsWith('cityF:') || k.startsWith('cityG:') ? 0.5 : 0, steady: !!daylight || open || !!(furn && furn.o),
                 glow: daylight || (furn ? (open || furn.o ? 0.55 : furn.glow || 0) : k === 'tele' ? 0.55 : k === 'embers' ? 0.6 : k === 'trapDarts' || k === 'wallDarts' || k === 'trapGas' || k === 'trapSpikes' || k === 'wallBlades' || k === 'wallGas' || k === 'trapFire' || k === 'wallTrap' ? 0.3 : k === 'wall' ? themeGlow : 0) };
    });
}

// Gli oggetti: piccole immagini (la loro emoji) a terra, sparse un poco se sono piu' d'uno; nelle nicchie,
// appoggiati sul ripiano davanti a ogni lato aperto.
function setItems(list) {
    items = [];
    const H = rowsNow.length, W = H ? rowsNow[0].length : 0;
    const open = (x, y) => y >= 0 && y < H && x >= 0 && x < W && !'#KkNhwWvVsSqX<>'.includes(rowsNow[y][x]);
    for (const it of list) {
        const tex = glyph(it.glyph);
        if (it.niche) {
            for (const [dx, dz] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
                if (!open(it.x + dx, it.y + dz) || !nicheSide(it.x, it.y, dx, dz)) continue;   // (1.115.13) solo sul lato giusto
                addItem({ x: it.x, y: it.y, tex, w: 0.26, h: 0.26, lift: 0.31, dx: dx * 0.56, dz: dz * 0.56 }, it.img);
            }
        } else {
            const a = it.i * 2.4, r = it.i ? 0.2 : 0;
            addItem({ x: it.x, y: it.y, tex, w: 0.3, h: 0.3, lift: 0.01, dx: Math.cos(a) * r, dz: Math.sin(a) * r }, it.img);
        }
    }
}

// (1.127.0) con un'icona (img) l'oggetto la mostra appena caricata; fino ad allora (o se manca) resta la sua emoji
function addItem(s, img) {
    items.push(s);
    if (img) loadSprite(s, img);
}

function glyph(ch) {
    if (glyphTex[ch]) return glyphTex[ch];
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '52px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
    g.fillText(ch, 32, 36);
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return glyphTex[ch] = t;
}

// quattro vertici in senso antiorario (basso-sx, basso-dx, alto-dx, alto-sx) -> due triangoli con uv.
// Ogni vertice: posizione, uv e normale (0,0,0 = nessuna: muri e pavimenti hanno la luce piatta di sempre).
// (1.115.7) LE PUNTE DEI DARDI IN RILIEVO: per ognuna delle cinque bocche (al centro della parete, rimpicciolite come il
// ritaglio) un'asta e una piramide di metallo che escono dal muro lungo la normale della faccia, illuminate dalla torcia.
let dartTips = false, dartTipScale = 1;
const DART_MOUTHS = [0.1, 0.3, 0.5, 0.7, 0.9];          // i centri delle bocche nell'immagine frontale (a meta' altezza)
// (1.124.1) Le lance dal pavimento armate e scoperte: da ognuno dei 3x3 buchi della piastra spuntano due punte di metallo
// (un'asta corta e una piramide), come i dardi a parete ma verso l'alto.
function addSpikeTips(out, x, y) {
    const s = 0.012, a = 0.05, hh = 0.026, a2 = 0.14;
    for (const fz of [1 / 6, 0.5, 5 / 6]) for (const fx of [1 / 6, 0.5, 5 / 6]) for (const off of [-0.035, 0.035]) {
        const cx = x + fx + off, cz = y + fz;
        const P = (dx, h, dz) => [cx + dx, h, cz + dz];
        quad(out, P(-s, 0, s), P(s, 0, s), P(s, a, s), P(-s, a, s), [0, 0, 1]);
        quad(out, P(s, 0, -s), P(-s, 0, -s), P(-s, a, -s), P(s, a, -s), [0, 0, -1]);
        quad(out, P(s, 0, s), P(s, 0, -s), P(s, a, -s), P(s, a, s), [1, 0, 0]);
        quad(out, P(-s, 0, -s), P(-s, 0, s), P(-s, a, s), P(-s, a, -s), [-1, 0, 0]);
        const b = [P(-hh, a, hh), P(hh, a, hh), P(hh, a, -hh), P(-hh, a, -hh)], A = P(0, a2, 0);
        const ns = [[0, 0.5, 1], [1, 0.5, 0], [0, 0.5, -1], [-1, 0.5, 0]];
        for (let i = 0; i < 4; i++) { vtx(out, b[i], 0, 0, ns[i]); vtx(out, b[(i + 1) % 4], 1, 0, ns[i]); vtx(out, A, 0.5, 1, ns[i]); }
    }
}

function addDartTips(out, x, y, dx, dy) {
    const n = [dx, 0, dy], L = [-dy, 0, dx], U = [0, 1, 0];
    const cx = x + 0.5 + dx * 0.5, cz = y + 0.5 + dy * 0.5;
    const k = dartTipScale / 0.6;                         // misure pensate per il ritaglio al 60%
    const s = 0.009 * k, a = 0.05 * k, hh = 0.02 * k, a2 = 0.13 * k;
    const norm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
    const neg = v => [-v[0], -v[1], -v[2]];
    for (const m of DART_MOUTHS) {
        const uu = 0.5 + (m - 0.5) * dartTipScale;
        const bx = cx + L[0] * (0.5 - uu), bz = cz + L[2] * (0.5 - uu), by = 0.5;
        const P = (l, up, o) => [bx + L[0] * l + n[0] * o, by + up, bz + L[2] * l + n[2] * o];
        // l'asta: quattro lati
        quad(out, P(s, -s, 0), P(s, -s, a), P(s, s, a), P(s, s, 0), L);
        quad(out, P(-s, s, 0), P(-s, s, a), P(-s, -s, a), P(-s, -s, 0), neg(L));
        quad(out, P(-s, s, 0), P(s, s, 0), P(s, s, a), P(-s, s, a), U);
        quad(out, P(-s, -s, a), P(s, -s, a), P(s, -s, 0), P(-s, -s, 0), neg(U));
        // la punta: una piramide dalla base (a) al vertice (a2)
        const b = [P(-hh, -hh, a), P(hh, -hh, a), P(hh, hh, a), P(-hh, hh, a)], A = P(0, 0, a2), C = P(0, 0, a);
        for (let i = 0; i < 4; i++) {
            const p0 = b[i], p1 = b[(i + 1) % 4];
            const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], e2 = [A[0] - p0[0], A[1] - p0[1], A[2] - p0[2]];
            let nn = norm([e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]);
            const mid = [(p0[0] + p1[0]) / 2 - C[0], (p0[1] + p1[1]) / 2 - C[1], (p0[2] + p1[2]) / 2 - C[2]];
            if (nn[0] * mid[0] + nn[1] * mid[1] + nn[2] * mid[2] < 0) nn = neg(nn);
            vtx(out, p0, 0, 0, nn); vtx(out, p1, 1, 0, nn); vtx(out, A, 0.5, 1, nn);
        }
        // il fondo della punta (si vede guardando dal lato del muro)
        quad(out, b[3], b[2], b[1], b[0], neg(n));
    }
}

function quad(out, a, b, c, d, n = NO_NORMAL, su = 1, sv = 1) {
    const v = [[...a, 0, 0, ...n], [...b, su, 0, ...n], [...c, su, sv, ...n], [...d, 0, sv, ...n]];
    for (const i of [0, 1, 2, 0, 2, 3]) out.push(...v[i]);
}
const NO_NORMAL = [0, 0, 0];
function vtx(out, p, u, v, n) { out.push(p[0], p[1], p[2], u, v, n[0], n[1], n[2]); }

// ------------------------------------------------------------------------------- gli arredi (1.78.0)
// Quelli che ingombrano sono solidi veri (cilindri e scatole) illuminati dalla torcia; gli altri sono
// disegnati sul pavimento. La disposizione cambia un poco da casella a casella, ma e' sempre la stessa.
const DECALS = ['bones', 'debris', 'puddle', 'straw', 'embers', 'remains'];   // (1.115.12) i resti dei mostri
let themeGlow = 0;           // (1.101.0) l'inferno: le crepe di lava nei muri si vedono anche lontano

function buildProp(c, x, y, g) {
    const rnd = rng(x * 7349 + y * 1931 + 17);
    const flip = rnd() < 0.5;
    const X = u => x + (flip ? 1 - u : u), Z = v => y + v;
    switch (c) {
        case 'B': {                                         // tre botti panciute
            for (const [u, v, h] of [[0.3, 0.3, 0.54], [0.7, 0.36, 0.5], [0.44, 0.72, 0.56]]) {
                const hh = h + (rnd() - 0.5) * 0.06;
                cylinder(g('barrel'), X(u), Z(v), [0.15, 0.178, 0.15], [0, hh / 2, hh], 14, 2);
                disc(g('barrelTop'), X(u), Z(v), 0.15, hh, 14);
            }
            break;
        }
        case 'C': {                                         // casse, una sopra l'altra
            const t = g('crate');
            box(t, X(0.33), Z(0.35), 0.25, 0.25, 0, 0.5, (rnd() - 0.5) * 0.2);
            box(t, X(0.76), Z(0.5), 0.16, 0.16, 0, 0.32, (rnd() - 0.5) * 0.5);
            box(t, X(0.36), Z(0.36), 0.16, 0.16, 0.5, 0.82, (rnd() - 0.5) * 0.8);
            box(t, X(0.45), Z(0.8), 0.13, 0.13, 0, 0.26, rnd());
            break;
        }
        case 'I': {                                         // colonna: base, fusto e capitello
            const t = g('pillar');
            box(t, x + 0.5, y + 0.5, 0.34, 0.34, 0, 0.08, 0);
            cylinder(t, x + 0.5, y + 0.5, [0.25, 0.23, 0.25], [0.08, 0.5, 0.92], 16, 3);
            box(t, x + 0.5, y + 0.5, 0.34, 0.34, 0.92, 1, 0);
            break;
        }
        case 'R': {                                         // un cumulo di macerie: blocchi spezzati, piu' alti al centro
            const t = g('rubble');
            for (let i = 0; i < 16; i++) {
                const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * 0.36, s = 0.06 + rnd() * 0.09;
                const top = Math.max(0.05, (0.46 - d) * (0.55 + rnd() * 0.5));
                box(t, x + 0.5 + Math.cos(a) * d, y + 0.5 + Math.sin(a) * d, s, s * (0.6 + rnd() * 0.7), 0, top, rnd() * 3, 3);
            }
            for (let i = 0; i < 5; i++) {                   // qualche pietra caduta sopra, storta
                const a = rnd() * Math.PI * 2, d = rnd() * 0.15, s = 0.05 + rnd() * 0.06, y0 = 0.22 + rnd() * 0.14;
                box(t, x + 0.5 + Math.cos(a) * d, y + 0.5 + Math.sin(a) * d, s, s * 0.8, y0, y0 + s * 1.2, rnd() * 3, 3);
            }
            break;
        }
        case 'A': {                                         // un tavolo
            const t = g('wood'), a = (rnd() - 0.5) * 0.3, ca = Math.cos(a), sa = Math.sin(a);
            box(t, x + 0.5, y + 0.5, 0.38, 0.27, 0.42, 0.48, a);
            for (const [lx, lz] of [[-0.32, -0.21], [0.32, -0.21], [-0.32, 0.21], [0.32, 0.21]])
                box(t, x + 0.5 + lx * ca - lz * sa, y + 0.5 + lx * sa + lz * ca, 0.03, 0.03, 0, 0.42, a);
            box(t, x + 0.5 + 0.1, y + 0.5 + (flip ? 0.38 : -0.38), 0.11, 0.09, 0, 0.26, a);    // uno sgabello
            break;
        }
        case 'Q': {                                         // (1.101.0) un sarcofago di pietra, col coperchio un poco spostato
            const t = g('coffin'), a = (rnd() - 0.5) * 0.25;
            box(t, x + 0.5, y + 0.5, 0.22, 0.4, 0, 0.42, a);
            box(t, x + 0.5 + (rnd() - 0.5) * 0.06, y + 0.5 + (flip ? 0.05 : -0.05), 0.25, 0.43, 0.42, 0.5, a + (rnd() - 0.5) * 0.15);
            break;
        }
        default: {                                          // a terra: ossa, pietrisco, pozzanghera, paglia, braci
            const tex = { b: 'bones', e: 'debris', u: 'puddle', f: 'straw', y: 'embers', c: 'remains' }[c], m = 0.04, h = 0.006;
            const k = [[x + m, y + 1 - m], [x + 1 - m, y + 1 - m], [x + 1 - m, y + m], [x + m, y + m]];
            const r = Math.floor(rnd() * 4), p = i => { const q = k[(i + r) % 4]; return [q[0], h, q[1]]; };
            quad(g(tex), p(0), p(1), p(2), p(3), [0, 1, 0]);
        }
    }
}

// Una scatola centrata in (cx, cz), mezza larghezza hw e mezza profondita' hd, da y0 a y1, ruotata di a.
// tile = la texture si ripete secondo la misura (pietre, macerie) invece di stirarsi su ogni faccia (casse).
function box(out, cx, cz, hw, hd, y0, y1, a, tile = 0) {
    const ca = Math.cos(a), sa = Math.sin(a);
    const P = (u, v, yy) => [cx + u * ca - v * sa, yy, cz + u * sa + v * ca];
    const N = (u, v) => [u * ca - v * sa, 0, u * sa + v * ca];
    const W = tile ? 2 * hw * tile : 1, D = tile ? 2 * hd * tile : 1, H = tile ? (y1 - y0) * tile : 1;
    quad(out, P(-hw, hd, y1), P(hw, hd, y1), P(hw, -hd, y1), P(-hw, -hd, y1), [0, 1, 0], W, D);
    quad(out, P(-hw, hd, y0), P(hw, hd, y0), P(hw, hd, y1), P(-hw, hd, y1), N(0, 1), W, H);
    quad(out, P(hw, -hd, y0), P(-hw, -hd, y0), P(-hw, -hd, y1), P(hw, -hd, y1), N(0, -1), W, H);
    quad(out, P(-hw, -hd, y0), P(-hw, hd, y0), P(-hw, hd, y1), P(-hw, -hd, y1), N(-1, 0), D, H);
    quad(out, P(hw, hd, y0), P(hw, -hd, y0), P(hw, -hd, y1), P(hw, hd, y1), N(1, 0), D, H);
}

// Il fianco di un cilindro ad anelli (raggi rs alle altezze ys): uRep = quante volte gira la texture.
function cylinder(out, cx, cz, rs, ys, n, uRep) {
    const span = ys[ys.length - 1] - ys[0];
    for (let k = 0; k + 1 < ys.length; k++)
        for (let i = 0; i < n; i++) {
            const pts = [[k, i], [k, i + 1], [k + 1, i + 1], [k, i], [k + 1, i + 1], [k + 1, i]];
            for (const [kk, ii] of pts) {
                const a = ii / n * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
                vtx(out, [cx + rs[kk] * ca, ys[kk], cz + rs[kk] * sa], ii / n * uRep, (ys[kk] - ys[0]) / span, [ca, 0, sa]);
            }
        }
}

// (1.114.0) Un mobile del campionario: in piedi, un'immagine rivolta verso chi guarda (l'immagine dell'utente o, finche'
// manca, la sua emoji); i "piatti" (tappeti, aiuole, cerchi magici) stesi sul pavimento.
function placeFurniture(f, x, y, g, outside) {
    const rnd = rng(x * 7349 + y * 1931 + 17);
    if (f.flat) {
        const a = x + 0.5 - f.w / 2, b = x + 0.5 + f.w / 2, c = y + 0.5 - f.w / 2, d = y + 0.5 + f.w / 2;
        const q = [[a, 0.012, d], [b, 0.012, d], [b, 0.012, c], [a, 0.012, c]], r = f.m === 'u' ? Math.floor(rnd() * 4) : 0;   // (1.138.0) le pozzanghere girate ognuna a modo suo
        quad(g('furn:' + f.m + (outside ? '|o' : '')), q[r], q[(r + 1) % 4], q[(r + 2) % 4], q[(r + 3) % 4]);
        return;
    }
    const s = { x, y, tex: null, w: f.w, h: f.w, lift: f.lift || 0, near: f.near || 0, lying: !!f.lying, dx: 0, dz: 0, flash: 0, glow: Math.max(f.glow || 0, outside ? 0.78 : 0) };   // (1.137.0) all'aperto: luce del giorno anche per chi e' lontano
    if (f.img) loadSprite(s, f.alt && rnd() < 0.5 ? f.alt : f.img); else s.tex = glyph(f.e);
    propSprites.push(s);
}

// (1.139.0) Una macchia sfumata stesa sul pavimento sotto un arredo: l'ombra di contatto (macerie) o la luce delle braci.
const PATCHES = { shadow: [0, 0, 0, 0.85, 0.55], emberGlow: [255, 96, 20, 0.50, 0.22] };      // rosso, verde, blu, quanto copre al centro e a mezzo
function floorPatch(kind, cx, cz, rx, rz, fx, fz, a, near, far, glow = 0) {
    const y = 0.010, v = [];
    const P = (u, d) => [cx + rx * u + fx * d, y, cz + rz * u + fz * d];
    quad(v, P(-a, -near), P(a, -near), P(a, far), P(-a, far));
    if (!glyphTex['patch:' + kind]) glyphTex['patch:' + kind] = canvasTexture(128, 128, g => {
        const r = g.createRadialGradient(64, 64, 20, 64, 64, 64), [cr, cg, cb, a0, a1] = PATCHES[kind], rgb = `rgba(${cr},${cg},${cb},`;
        r.addColorStop(0, rgb + a0 + ')'); r.addColorStop(0.6, rgb + a1 + ')'); r.addColorStop(1, rgb + '0)');
        g.fillStyle = r; g.fillRect(0, 0, 128, 128);
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false);
    gl.uniform1f(prog.uSoft, 1); gl.uniform1f(prog.uCut, 0);
    if (glow) gl.uniform1f(prog.uGlow, glow);
    bindTex(glyphTex['patch:' + kind]); draw(spriteBuf, 6);
    if (glow) gl.uniform1f(prog.uGlow, glow * 0.8);                        // le braci stesse brillano e palpitano con la loro luce
    gl.uniform1f(prog.uSoft, 0); gl.uniform1f(prog.uCut, 0.4);
    gl.depthMask(true); gl.disable(gl.BLEND);
}

// Il segnaposto di un mobile "piatto": un rettangolo del suo colore con l'emoji in mezzo.
function flatTexture(f) {
    return canvasTexture(128, 128, g => {
        g.fillStyle = f.tint || '#5a4630';
        roundRect(g, 6, 6, 116, 116, 18); g.fill();
        g.strokeStyle = 'rgba(255,230,180,0.35)'; g.lineWidth = 4; roundRect(g, 14, 14, 100, 100, 12); g.stroke();
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.font = '64px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
        g.fillText(f.e, 64, 70);
    });
}

// Il baule del cuore: legno scuro, bande e serratura d'oro.
function chestTexture() {
    return canvasTexture(128, 92, g => {
        g.fillStyle = '#5b3a1e'; g.fillRect(10, 40, 108, 48);                          // la cassa
        g.fillStyle = '#6e4724'; g.beginPath(); g.moveTo(10, 42); g.quadraticCurveTo(64, 0, 118, 42); g.closePath(); g.fill();   // il coperchio a volta
        g.fillStyle = '#d8a93a';
        for (const bx of [24, 98]) { g.fillRect(bx, 18, 8, 70); }                        // le bande
        g.fillRect(10, 40, 108, 6);
        g.fillStyle = '#f2cf6a'; g.fillRect(56, 46, 16, 18);                              // la serratura
        g.fillStyle = '#3a2410'; g.fillRect(62, 52, 4, 8);
        g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 2; g.strokeRect(10, 40, 108, 48);
    });
}

function canvasTexture(w, h, paint) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    paint(c.getContext('2d'));
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
}

function roundRect(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

function disc(out, cx, cz, r, y, n) {
    for (let i = 0; i < n; i++) {
        const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2;
        vtx(out, [cx, y, cz], 0.5, 0.5, [0, 1, 0]);
        vtx(out, [cx + r * Math.cos(a0), y, cz + r * Math.sin(a0)], 0.5 + 0.5 * Math.cos(a0), 0.5 + 0.5 * Math.sin(a0), [0, 1, 0]);
        vtx(out, [cx + r * Math.cos(a1), y, cz + r * Math.sin(a1)], 0.5 + 0.5 * Math.cos(a1), 0.5 + 0.5 * Math.sin(a1), [0, 1, 0]);
    }
}

function loadSprite(s, url) {
    const cached = spriteTex[url];
    if (cached && cached.tex) { s.tex = cached.tex; s.h = s.w * cached.ratio; return; }
    if (cached) { cached.waiting.push(s); return; }
    const entry = spriteTex[url] = { tex: null, ratio: 0.7, waiting: [s] };
    const img = new Image();
    img.onload = () => {
        if (!gl) return;
        entry.ratio = img.height / img.width;
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        entry.tex = t;
        for (const w of entry.waiting) { w.tex = t; w.h = w.w * entry.ratio; }
        entry.waiting = [];
    };
    img.src = assetUrl(url);
}

// ---------------------------------------------------------------------------------------------- disegno

function frame(now) {
    if (!gl) return;
    raf = requestAnimationFrame(frame);
    resize();
    let eye = cam;
    if (anim) {
        const k = Math.max(0, Math.min(1, (now - anim.t0) / anim.dur));
        const e = anim.push ? 1 - Math.pow(1 - k, 3) : k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;      // ease in-out; la spinta parte di colpo
        if (anim.bump) {
            const b = Math.sin(k * Math.PI);
            eye = { x: anim.to.x + anim.bump.dx * b, z: anim.to.z + anim.bump.dz * b, yaw: anim.to.yaw };
        } else {
            eye = { x: lerp(anim.from.x, anim.to.x, e), z: lerp(anim.from.z, anim.to.z, e), yaw: lerp(anim.from.yaw, anim.to.yaw, e) };
        }
        if (k >= 1) { finish(); eye = cam; }
    }
    // un leggero ondeggiare mentre si cammina
    const bob = anim && !anim.bump && !anim.push && (anim.from.x !== anim.to.x || anim.from.z !== anim.to.z)
        ? Math.sin(Math.min(1, (now - anim.t0) / anim.dur) * Math.PI) * 0.025 : 0;

    gl.viewport(0, 0, canvas.width, canvas.height);
    if (cityNow) gl.clearColor(CITY_SKY[0], CITY_SKY[1], CITY_SKY[2], 1); else gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(prog.p);

    const fx = Math.sin(eye.yaw), fz = -Math.cos(eye.yaw);
    // l'occhio un po' arretrato rispetto al centro della casella: si vedono anche i muri ai lati
    const ex = eye.x - fx * 0.32, ez = eye.z - fz * 0.32, ey = 0.5 + bob;
    const proj = perspective(68 * Math.PI / 180, canvas.width / canvas.height, 0.03, 30);
    const view = lookAt([ex, ey, ez], [ex + fx, ey, ez + fz], [0, 1, 0]);
    const mvp = mul(proj, view);
    gl.uniformMatrix4fv(prog.uMvp, false, mvp);
    gl.uniform3f(prog.uEye, ex, ey, ez);
    const flicker = 0.93 + 0.04 * Math.sin(now / 97) + 0.03 * Math.sin(now / 41 + 1.3);
    gl.uniform1f(prog.uLight, flicker);
    const fk = fadeT0 < 0 ? 1 : Math.min(1, (now - fadeT0) / 450);
    if (fk >= 1) fadeT0 = -1;
    gl.uniform1f(prog.uFade, fk * fk);

    gl.uniform1f(prog.uSprite, 0);
    gl.uniform1f(prog.uFlash, 0);
    for (const m of meshes) {
        gl.uniform1f(prog.uCut, m.cut);
        gl.uniform1f(prog.uGlow, m.glow > 0 ? (m.steady ? m.glow : m.glow * (0.8 + 0.2 * Math.sin(now / 230))) : 0);
        bindTex(textures[m.tex]);
        draw(m.buf, m.count);
    }

    // creature e oggetti: un'immagine sempre rivolta verso chi guarda
    const rx = Math.cos(eye.yaw), rz = Math.sin(eye.yaw);
    gl.uniform1f(prog.uSprite, 1);
    gl.uniform1f(prog.uGlow, 0);
    gl.uniform1f(prog.uCut, 0.4);
    const bars = [];
    picks = [];
    // (1.115.34) nei gruppi misti i mostri grossi (piu' larghi di una casella) stanno in seconda fila, al centro,
    // e i piccoli davanti affiancati tra loro: cosi' un drago non copre la chimera che ha accanto
    const rowOf = new Map(), cells = new Map();
    for (const s of sprites) if (s.gn > 1) { const key = s.x + ',' + s.y; if (!cells.has(key)) cells.set(key, []); cells.get(key).push(s); }
    for (const g of cells.values()) {
        const isBig = s => s.w >= BIG_W || s.tall, big = g.filter(isBig), small = g.filter(s => !isBig(s));
        if (!big.length || !small.length) {
            // (1.141.0) in tre o quattro nella stessa casella: due davanti e gli altri dietro, sfalsati, cosi' si vedono tutti
            if (g.length === 3 || g.length === 4) {
                const at = g.length === 3 ? [[-0.25, -0.14], [0.25, -0.14], [0, 0.26]] : [[-0.34, -0.14], [0.08, -0.14], [-0.14, 0.26], [0.38, 0.26]];
                g.sort((p, q) => p.gi - q.gi).forEach((s, i) => rowOf.set(s, { side: at[i][0], back: at[i][1] }));
            }
            continue;
        }
        for (const [row, list] of [[1, big], [0, small]]) { list.sort((p, q) => p.gi - q.gi); list.forEach((s, i) => rowOf.set(s, { row, gi: i, gn: list.length })); }
    }
    for (const s of sprites.concat(items, propSprites)) {
        if (!s.tex) continue;
        gl.uniform1f(prog.uGlow, s.glow || 0);                             // (1.114.0) i mobili all'aperto e quelli che fanno luce
        let px = s.x, py = s.y;
        if (s.from) {                                                       // una creatura che si sposta
            const k = Math.min(1, (now - s.t0) / STEP_MS);
            px = lerp(s.from.x, s.x, k); py = lerp(s.from.y, s.y, k);
            if (k >= 1) s.from = null;
        }
        gl.uniform1f(prog.uFlash, Math.max(s.flash && now - s.flash < 260 ? 1 - (now - s.flash) / 260 : 0, s.tint || 0));
        // i gruppi stanno affiancati (rispetto a chi guarda) e un po' piu' piccoli
        const r = rowOf.get(s), gi = r ? r.gi : s.gi, gn = r ? r.gn : s.gn;
        const side = r && r.side !== undefined ? r.side : gn > 1 ? (gi - (gn - 1) / 2) * 0.34 : 0, k = s.gn > 1 && !s.tall ? 0.72 : 1;
        let bx = 0, bz = 0;
        if (r) {                                                            // seconda fila: piu' lontano da chi guarda; prima fila: un filo piu' vicino
            const back = r.back !== undefined ? r.back : r.row ? 0.38 : -0.12;   // lungo la direzione dello sguardo
            bx = fx * back; bz = fz * back;
        }
        s.side = side; s.back = bx * fx + bz * fz;                          // per lo sbriciolamento: cade dov'era
        if (s.near) { bx -= fx * s.near; bz -= fz * s.near; }               // (1.139.0) verso chi guarda, con la sua ombra a terra: poggia sul pavimento
        const pose = s.monster ? dragonPose(s.id, now) : null;             // (1.137.0) il drago si sporge, sbatte le ali
        if (pose) { bx -= fx * pose.near; bz -= fz * pose.near; }
        const cx = px + 0.5 + s.dx + rx * side + bx, cz = py + 0.5 + s.dz + rz * side + bz, hw = s.w * k / 2 * (pose ? pose.w : 1), h = s.h * k * (pose ? pose.h : 1), y0 = s.lift;
        if (s.near) floorPatch('shadow', cx, cz, rx, rz, fx, fz, hw * 1.22, 0.20, 0.45);
        if (s.lying) floorPatch('emberGlow', cx, cz, rx, rz, fx, fz, hw * 1.15, hw * 1.05, hw * 1.05, 0.8 + 0.2 * Math.sin(now / 230));
        const v = [];
        if (s.lying) {                                                     // (1.139.0) le braci: stese sul pavimento, il dietro appena sollevato
            const P = (u, d, yy) => [cx + rx * u + fx * d, yy, cz + rz * u + fz * d], dd = hw * 0.92;
            quad(v, P(-hw, -dd, 0.014), P(hw, -dd, 0.014), P(hw, dd, 0.07), P(-hw, dd, 0.07));
        }
        else quad(v, [cx - rx * hw, y0, cz - rz * hw], [cx + rx * hw, y0, cz + rz * hw], [cx + rx * hw, y0 + h, cz + rz * hw], [cx - rx * hw, y0 + h, cz - rz * hw]);
        gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW);
        bindTex(s.tex);
        draw(spriteBuf, 6);
        if (s.monster) picks.push({ id: s.id, rect: screenRect(mvp, [[cx - rx * hw, y0, cz - rz * hw], [cx + rx * hw, y0, cz + rz * hw], [cx + rx * hw, y0 + h, cz + rz * hw], [cx - rx * hw, y0 + h, cz - rz * hw]]), d: Math.hypot(cx - ex, cz - ez) });
        if (s.hp >= 0) bars.push({ cx, cz, y: Math.min(y0 + h + 0.035, s.tall ? TALL_BAR : BAR_TOP), w: Math.min(s.gn > 2 ? 0.19 : s.gn > 1 ? 0.27 : 0.46, Math.max(0.2, s.w * k * 0.8)), hp: s.hp, focus: s.focus });   // affiancati: barre piu' strette (passo 0,34)
    }
    // (1.124.1) lo sbriciolamento: la figura si consuma dall'alto verso il basso e la polvere cade
    if (dying.length) {
        gl.uniform1f(prog.uFlash, 0);
        dying = dying.filter(s => now - s.t0 < CRUMBLE_MS);
        for (const s of dying) {
            const k = Math.min(1, (now - s.t0) / CRUMBLE_MS), f = Math.max(0, 1 - k * 1.15);
            const side = s.side || 0, back = s.back || 0, kk = s.gn > 1 && !s.tall ? 0.72 : 1;
            const cx = s.x + 0.5 + s.dx + rx * side + fx * back, cz = s.y + 0.5 + s.dz + rz * side + fz * back, hw = s.w * kk / 2, h = s.h * kk, y0 = s.lift;
            gl.uniform1f(prog.uGlow, 0.1);
            if (f > 0) {
                const v = [];
                quad(v, [cx - rx * hw, y0, cz - rz * hw], [cx + rx * hw, y0, cz + rz * hw], [cx + rx * hw, y0 + h * f, cz + rz * hw], [cx - rx * hw, y0 + h * f, cz - rz * hw], NO_NORMAL, 1, f);
                gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW);
                bindTex(s.tex); draw(spriteBuf, 6);
            }
            const v2 = [];
            for (const p of s.dust) {
                const born = 1 - p.b;                                   // la polvere nasce dove passa il bordo che si consuma
                if (k * 1.15 < born) continue;
                const age = (k * 1.15 - born) * CRUMBLE_MS / 1000;
                const py = y0 + h * p.b - 1.6 * age * age, px = p.u * 2 * hw + p.vx * age;
                if (py < 0) continue;
                const qx = cx + rx * px, qz = cz + rz * px;
                quad(v2, [qx - rx * p.sz, py, qz - rz * p.sz], [qx + rx * p.sz, py, qz + rz * p.sz], [qx + rx * p.sz, py + p.sz * 2, qz + rz * p.sz], [qx - rx * p.sz, py + p.sz * 2, qz - rz * p.sz]);
            }
            if (v2.length) {
                gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v2), gl.DYNAMIC_DRAW);
                bindTex(solidTex('d')); draw(spriteBuf, v2.length / 8);
            }
        }
    }
    // (1.102.9) le barre dei PV sopra i mostri, senza numeri: fondo scuro e riempimento verde / giallo / rosso,
    // di luce propria (non si scuriscono con la distanza) e rivolte verso chi guarda
    if (bars.length) {
        gl.uniform1f(prog.uFlash, 0);
        gl.uniform1f(prog.uGlow, 1);
        gl.uniform1f(prog.uCut, 0.0);
        const bh = 0.032, tx = ex, tz = ez;
        for (const b of bars) {
            const tox = tx - b.cx, toz = tz - b.cz, tl = Math.hypot(tox, toz) || 1, ox = tox / tl * 0.004, oz = toz / tl * 0.004;
            const hw = b.w / 2, x0 = b.cx - rx * hw, z0 = b.cz - rz * hw;
            const fillW = b.w * b.hp, col = b.hp > 0.5 ? 'g' : b.hp > 0.25 ? 'y' : 'r', pad = 0.007;
            // bordo chiaro, fondo scuro (quanto manca), riempimento (quanto resta): ognuno un filo piu' vicino a chi guarda
            for (const [w, lift, off, depth, t] of [[b.w + 2 * pad, b.focus ? pad * 2 : pad, b.focus ? pad * 2 : pad, 0, b.focus ? 'f' : 'b'], [b.w, 0, 0, 1, 'k'], [fillW, 0, 0, 2, col]]) {   // il riempimento parte da sinistra
                if (w <= 0.001) continue;
                const v = [];
                const ax = x0 - rx * off + ox * depth, az = z0 - rz * off + oz * depth, bx = ax + rx * w, bz = az + rz * w;
                quad(v, [ax, b.y - lift, az], [bx, b.y - lift, bz], [bx, b.y + bh + lift, bz], [ax, b.y + bh + lift, az]);
                gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuf);
                gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW);
                bindTex(solidTex(t));
                draw(spriteBuf, 6);
            }
        }
    }
    drawDragon(now);                                                       // (1.137.0) gli attacchi del drago, sopra a tutto
}

// ---------------------------------------------------------------------------- gli attacchi del drago (1.137.0)
// A tutto schermo, su una tela 2D sopra la vista (.gg-dragon-fx): le fauci che si chiudono sul party, la polvere delle ali
// (con la vista che scivola indietro) e le fiamme che partono dalla bocca del drago e si aprono verso chi guarda.
const PUSH_MS = 620, DRAGON_MS = { bite: 1150, wings: 1600, breath: 1750 }, DRAGON_HIT = { bite: 430, wings: 330, breath: 520 };
let dragonQ = [], fx2d = null;
function flashHurt() {
    if (!canvas || !canvas.parentElement) return;
    const v = canvas.parentElement;
    v.classList.remove('gg-hurt'); void v.offsetWidth; v.classList.add('gg-hurt');
    setTimeout(() => v.classList.remove('gg-hurt'), 380);
}
// Mette in fila gli attacchi; restituisce quando (performance.now) le ali colpiscono.
function startDragon(list) {
    const now = performance.now();
    let at = now, push = now;
    for (const q of dragonQ) at = Math.max(at, q.t0 + DRAGON_MS[q.kind] * 0.75);
    for (const d of list) {
        const q = { kind: d.kind, id: d.id, t0: at, parts: dragonParts(d.kind) };
        dragonQ.push(q);
        if (d.kind === 'wings') push = at + DRAGON_HIT.wings;
        setTimeout(flashHurt, at + DRAGON_HIT[d.kind] - now);
        at += DRAGON_MS[d.kind] * 0.8;
    }
    return push;
}
const rnd = (a, b) => a + Math.random() * (b - a);
function dragonParts(kind) {
    if (kind === 'wings') return Array.from({ length: 120 }, (_, i) => ({ a: rnd(0, Math.PI * 2), born: rnd(60, 620), life: rnd(620, 980), r0: rnd(0.02, 0.10), r1: rnd(0.45, 1.05), s: rnd(0.07, 0.26), o: rnd(0.25, 0.6), streak: i % 4 === 0, spin: rnd(-0.5, 0.5) }));
    if (kind === 'breath') return Array.from({ length: 460 }, (_, i) => ({ a: rnd(0, Math.PI * 2), born: rnd(120, 1000), life: rnd(420, 760), r1: Math.sqrt(Math.random()) * 1.05 + 0.10, s: rnd(0.08, 0.24), o: rnd(0.35, 0.8), len: rnd(1.9, 3.4), smoke: i % 6 === 0, ember: i % 9 === 0, wob: rnd(-0.35, 0.35) }));
    return null;
}
// Come si muove la figura del drago mentre attacca (near = quanto si sporge verso il party, in caselle).
function dragonPose(id, now) {
    for (const q of dragonQ) {
        if (q.id !== id || now < q.t0) continue;
        const t = now - q.t0;
        if (q.kind === 'bite' && t < 620) { const k = Math.sin(Math.PI * Math.min(1, t / 620)); return { near: 0.34 * k, w: 1 + 0.10 * k, h: 1 + 0.05 * k }; }
        if (q.kind === 'wings' && t < 900) { const k = Math.sin(t / 900 * Math.PI * 4) * (1 - t / 900); return { near: 0.05 * Math.abs(k), w: 1 + 0.16 * k, h: 1 - 0.07 * k }; }
        if (q.kind === 'breath' && t < 1200) { const k = Math.sin(Math.PI * t / 1200); return { near: 0.12 * k, w: 1 + 0.03 * k, h: 1 + 0.03 * k }; }
    }
    return null;
}
// Un fiocco sfumato di un colore, disegnato una volta sola.
const puffs = {};
function puff(key, stops) {
    if (puffs[key]) return puffs[key];
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 2, 64, 64, 63);
    for (const [o, col] of stops) gr.addColorStop(o, col);
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    return puffs[key] = c;
}
function drawDragon(now) {
    if (!dragonQ.length && !fx2d) return;
    dragonQ = dragonQ.filter(q => now < q.t0 + DRAGON_MS[q.kind]);
    if (!fx2d) {
        const el = canvas.parentElement && canvas.parentElement.querySelector('.gg-dragon-fx');
        if (!el) { dragonQ = []; return; }
        el.style.display = 'block';
        fx2d = { el, g: el.getContext('2d') };
    }
    const { el, g } = fx2d;
    if (!dragonQ.length) { g.clearRect(0, 0, el.width, el.height); el.style.display = 'none'; fx2d = null; return; }
    const W = Math.round(el.clientWidth * Math.min(1.25, devicePixelRatio || 1)), H = Math.round(el.clientHeight * Math.min(1.25, devicePixelRatio || 1));
    if (el.width !== W || el.height !== H) { el.width = W; el.height = H; }
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, W, H);
    for (const q of dragonQ) {
        const t = now - q.t0;
        if (t < 0) continue;
        g.save();
        if (q.kind === 'bite') drawBite(g, W, H, t); else if (q.kind === 'wings') drawDust(g, W, H, t, q.parts); else drawBreath(g, W, H, t, q);
        g.restore();
    }
}
// Una fila di denti: dir = 1 la mascella di sopra (i denti scendono), -1 quella di sotto.
function drawJaw(g, W, H, edge, dir, n, shift) {
    const gum = x => edge + dir * (-0.11 * H * Math.sin(Math.PI * Math.min(1, Math.max(0, x / W))));     // l'arco della bocca: al centro piu' lontana
    const far = dir > 0 ? -H * 0.9 : H * 1.9, steps = 28;
    const line = () => { for (let i = 0; i <= steps; i++) g.lineTo(W * i / steps, gum(W * i / steps) + Math.sin(i * 2.1) * H * 0.008); };
    // i denti, dietro la gengiva
    for (let i = -1; i <= n; i++) {
        const c = (i + 0.5 + shift) / n, x = W * c, fang = Math.abs(Math.abs(c - 0.5) - 0.24) < 0.5 / n, w = W / n * (fang ? 0.62 : 0.46);
        const len = H * (fang ? 0.36 : 0.20 + 0.05 * Math.sin(i * 1.7)), y = gum(x) - dir * H * 0.03, lean = (0.5 - c) * W * 0.05;
        const gr = g.createLinearGradient(x - w, 0, x + w, 0);
        gr.addColorStop(0, '#8f7a52'); gr.addColorStop(0.35, '#fff6dc'); gr.addColorStop(0.6, '#eadcb2'); gr.addColorStop(1, '#6b5636');
        g.beginPath(); g.moveTo(x - w, y);
        g.quadraticCurveTo(x - w * 0.75, y + dir * len * 0.6, x + lean, y + dir * len);
        g.quadraticCurveTo(x + w * 0.75, y + dir * len * 0.6, x + w, y); g.closePath();
        g.fillStyle = gr; g.shadowColor = 'rgba(0,0,0,.8)'; g.shadowBlur = H * 0.03; g.fill(); g.shadowBlur = 0;
        const root = g.createLinearGradient(0, y, 0, y + dir * len * 0.5);
        root.addColorStop(0, 'rgba(90,20,10,.85)'); root.addColorStop(1, 'rgba(90,20,10,0)');
        g.fillStyle = root; g.fill();
    }
    // la gengiva e il palato
    g.beginPath(); g.moveTo(0, far); g.lineTo(0, gum(0)); line(); g.lineTo(W, far); g.closePath();
    const m = g.createLinearGradient(0, edge - dir * H * 0.55, 0, edge);
    m.addColorStop(0, '#120202'); m.addColorStop(0.55, '#4a0c0a'); m.addColorStop(0.9, '#a02a20'); m.addColorStop(1, '#c9503a');
    g.fillStyle = m; g.fill();
    g.beginPath(); g.moveTo(0, gum(0)); line(); g.strokeStyle = 'rgba(255,190,160,.55)'; g.lineWidth = H * 0.008; g.stroke();
}
function drawBite(g, W, H, t) {
    const close = Math.min(1, Math.max(0, (t - 120) / 310)), c = close * close * close, open = Math.min(1, Math.max(0, (t - 680) / 470));
    const shut = c * (1 - open * open);
    g.globalAlpha = t > 900 ? Math.max(0, 1 - (t - 900) / 250) : 1;
    const v = g.createRadialGradient(W / 2, H / 2, H * 0.1, W / 2, H / 2, W * 0.62);
    v.addColorStop(0, `rgba(40,0,0,${0.35 * shut})`); v.addColorStop(1, `rgba(10,0,0,${0.9 * Math.min(1, t / 200) * (1 - open)})`);
    g.fillStyle = v; g.fillRect(0, 0, W, H);
    if (t > 430 && t < 680) { const k = 1 - (t - 430) / 250; g.translate(rnd(-1, 1) * W * 0.014 * k, rnd(-1, 1) * H * 0.022 * k); }   // lo schianto
    drawJaw(g, W, H, -H * 0.45 + H * 0.96 * shut, 1, 8, 0);
    drawJaw(g, W, H, H * 1.45 - H * 0.96 * shut, -1, 8, 0.5);
    if (t > 410 && t < 620) { g.fillStyle = `rgba(200,20,10,${0.55 * (1 - (t - 410) / 210)})`; g.fillRect(-20, -20, W + 40, H + 40); }
}
function drawDust(g, W, H, t, parts) {
    const cx = W * 0.5, cy = H * 0.52, R = Math.hypot(W, H) * 0.62;
    const veil = t < 330 ? t / 330 : Math.max(0, 1 - (t - 330) / 1150);
    g.fillStyle = `rgba(176,150,112,${0.62 * veil * veil})`; g.fillRect(0, 0, W, H);
    const img = puff('dust', [[0, 'rgba(226,204,166,.95)'], [0.45, 'rgba(190,163,122,.55)'], [1, 'rgba(150,126,92,0)']]);
    for (const p of parts) {
        const k = (t - p.born) / p.life;
        if (k <= 0 || k >= 1) continue;
        const e = 1 - Math.pow(1 - k, 2.2), d = (p.r0 + (p.r1 - p.r0) * e) * R, a = p.a + p.spin * k;
        const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d * 0.8, fade = Math.sin(Math.PI * Math.min(1, k * 1.05));
        if (p.streak) {
            g.globalAlpha = p.o * 0.55 * fade; g.strokeStyle = '#f4e6c8'; g.lineWidth = Math.max(1, W * 0.0022); g.lineCap = 'round';
            g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * R * 0.13, y + Math.sin(a) * R * 0.10); g.stroke();
        }
        const s = p.s * W * (0.35 + 1.1 * e);
        g.globalAlpha = p.o * fade; g.drawImage(img, x - s / 2, y - s / 2, s, s);
    }
}
function drawBreath(g, W, H, t, q) {
    const pk = picks.find(p => p.id === q.id && p.rect), kx = W / canvas.width, ky = H / canvas.height;
    const mx = pk ? (pk.rect.x0 + (pk.rect.x1 - pk.rect.x0) * 0.58) * kx : W * 0.53, my = pk ? (pk.rect.y0 + (pk.rect.y1 - pk.rect.y0) * 0.36) * ky : H * 0.42;   // la bocca, nell'immagine
    const R = Math.hypot(W, H) * 0.72, heat = t < 480 ? t / 480 : Math.max(0, 1 - (t - 900) / 800);
    const glow = g.createRadialGradient(mx, my, 0, mx, my, R);
    glow.addColorStop(0, `rgba(255,214,120,${0.75 * Math.min(1, heat)})`); glow.addColorStop(0.35, `rgba(255,120,30,${0.5 * Math.min(1, heat)})`); glow.addColorStop(1, `rgba(150,20,0,${0.45 * Math.min(1, heat)})`);
    g.fillStyle = glow; g.fillRect(0, 0, W, H);
    const hot = puff('hot', [[0, 'rgba(255,250,214,1)'], [0.3, 'rgba(255,206,92,.85)'], [0.65, 'rgba(255,122,24,.4)'], [1, 'rgba(255,70,0,0)']]);
    const red = puff('red', [[0, 'rgba(255,164,56,.95)'], [0.4, 'rgba(244,84,16,.6)'], [1, 'rgba(140,14,0,0)']]);
    const smoke = puff('smoke', [[0, 'rgba(40,26,22,.8)'], [0.6, 'rgba(34,24,22,.35)'], [1, 'rgba(20,14,12,0)']]);
    for (const pass of [0, 1]) {
        g.globalCompositeOperation = pass ? 'lighter' : 'source-over';
        for (const p of q.parts) {
            if (!!p.smoke === !!pass) continue;                            // prima il fumo, poi le fiamme
            const k = (t - p.born) / p.life;
            if (k <= 0 || k >= 1) continue;
            const e = Math.pow(k, 1.45), d = p.r1 * R * e, a = p.a + p.wob * k;
            const x = mx + Math.cos(a) * d, y = my + Math.sin(a) * d * 0.85 - (p.smoke ? H * 0.08 * k : 0), s = W * (0.045 + p.s * 1.35 * e);   // verso chi guarda: si allarga e cresce
            g.globalAlpha = p.o * (k < 0.15 ? k / 0.15 : 1 - Math.pow((k - 0.15) / 0.85, 2)) * (pass ? 0.8 : 0.6);
            if (p.smoke) g.drawImage(smoke, x - s, y - s, s * 2, s * 2);
            else {                                                         // una lingua di fuoco: allungata nella direzione in cui corre
                const L = s * p.len * (0.7 + 0.5 * e);
                g.save(); g.translate(x, y); g.rotate(Math.atan2(Math.sin(a) * 0.85, Math.cos(a)) + Math.sin(t / 90 + p.a * 9) * 0.10);
                g.drawImage(k < 0.42 ? hot : red, -L * 0.55, -s * 0.36, L, s * 0.72);
                g.restore();
            }
            if (p.ember && pass) { g.fillStyle = '#ffe7a0'; const z = Math.max(1.5, W * 0.004); g.fillRect(x + s * 0.3 * Math.cos(p.a * 7), y + s * 0.3 * Math.sin(p.a * 7), z, z); }
        }
    }
}

// (1.102.13) dove sta ogni mostro sullo schermo (rettangolo in pixel del canvas), per il clic che sceglie il bersaglio
let picks = [];
function screenRect(m, pts) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) {
        const cx = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], cy = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
        const cw = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
        if (cw <= 0.01) return null;                                       // dietro a chi guarda
        const sx = (cx / cw * 0.5 + 0.5) * canvas.width, sy = (1 - (cy / cw * 0.5 + 0.5)) * canvas.height;
        x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
    }
    return { x0, y0, x1, y1 };
}
function pick(e) {
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    const px = (e.clientX - r.left) * canvas.width / r.width, py = (e.clientY - r.top) * canvas.height / r.height;
    let best = null;
    for (const p of picks) {
        if (!p.rect || px < p.rect.x0 || px > p.rect.x1 || py < p.rect.y0 || py > p.rect.y1) continue;
        // prima la casella piu' vicina; nella stessa casella (gruppo affiancato) quello col centro piu' vicino al clic
        const score = Math.round(p.d * 2) * 100000 + Math.abs(px - (p.rect.x0 + p.rect.x1) / 2);
        if (!best || score < best.score) best = { id: p.id, score };
    }
    return best ? best.id : null;
}

// (1.102.9) texture di un colore solo, per le barre dei PV
const SOLID = { d: [168, 158, 140, 255], f: [255, 214, 90, 255], b: [150, 132, 110, 255], k: [40, 26, 22, 255], g: [86, 200, 92, 255], y: [232, 196, 60, 255], r: [214, 58, 44, 255] };
let solidCache = {};
function solidTex(key) {
    if (solidCache[key]) return solidCache[key];
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(SOLID[key]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return solidCache[key] = t;
}

function draw(buf, count) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(prog.aPos);
    gl.vertexAttribPointer(prog.aPos, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(prog.aUv);
    gl.vertexAttribPointer(prog.aUv, 2, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(prog.aNorm);
    gl.vertexAttribPointer(prog.aNorm, 3, gl.FLOAT, false, 32, 20);
    gl.drawArrays(gl.TRIANGLES, 0, count);
}

function bindTex(t) {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(prog.uTex, 0);
}

function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
}

function buildProgram() {
    const vs = `
        attribute vec3 aPos; attribute vec2 aUv; attribute vec3 aNorm;
        uniform mat4 uMvp;
        varying vec2 vUv; varying vec3 vWorld; varying vec3 vNorm;
        void main() { vUv = aUv; vWorld = aPos; vNorm = aNorm; gl_Position = uMvp * vec4(aPos, 1.0); }`;
    // la torcia: luce calda che cala con la distanza, nero in fondo al corridoio
    const fs = `
        precision mediump float;
        uniform sampler2D uTex; uniform vec3 uEye; uniform float uLight; uniform float uCut; uniform float uSoft;
        uniform float uSprite; uniform float uGlow; uniform float uFade; uniform float uFlash;
        varying vec2 vUv; varying vec3 vWorld; varying vec3 vNorm;
        void main() {
            vec4 c = texture2D(uTex, vUv);
            if (c.a < uCut) discard;
            float d = distance(vWorld, uEye);
            float l = pow(clamp(1.0 - d / 6.2, 0.0, 1.0), 1.25) * uLight + 0.035;
            // gli arredi hanno una normale: le facce rivolte alla torcia sono piu' chiare, quelle di sbieco piu' scure
            if (dot(vNorm, vNorm) > 0.25) l *= 0.42 + 0.58 * max(dot(normalize(vNorm), normalize(uEye - vWorld)), 0.0);
            if (uSprite > 0.5) l = min(1.0, l * 1.35 + 0.05);    // creature e oggetti un po' piu' in luce delle pareti
            vec3 col = c.rgb * l * vec3(1.0, 0.86, 0.66);
            col = max(col, c.rgb * uGlow);                         // il teletrasporto brilla di luce sua
            col = mix(col, vec3(1.0, 0.25, 0.12), uFlash * 0.65);    // la creatura appena colpita
            gl_FragColor = vec4(col * uFade, mix(1.0, c.a, uSoft));
        }`;
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    return {
        p, aPos: gl.getAttribLocation(p, 'aPos'), aUv: gl.getAttribLocation(p, 'aUv'), aNorm: gl.getAttribLocation(p, 'aNorm'),
        uMvp: gl.getUniformLocation(p, 'uMvp'), uTex: gl.getUniformLocation(p, 'uTex'), uEye: gl.getUniformLocation(p, 'uEye'),
        uLight: gl.getUniformLocation(p, 'uLight'), uCut: gl.getUniformLocation(p, 'uCut'), uSoft: gl.getUniformLocation(p, 'uSoft'),
        uSprite: gl.getUniformLocation(p, 'uSprite'), uGlow: gl.getUniformLocation(p, 'uGlow'), uFade: gl.getUniformLocation(p, 'uFade'), uFlash: gl.getUniformLocation(p, 'uFlash')
    };
}

// ------------------------------------------------------------------------------------- matrici (colonne)

function perspective(fov, aspect, near, far) {
    const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}

function lookAt(e, c, up) {
    let z = norm([e[0] - c[0], e[1] - c[1], e[2] - c[2]]);
    let x = norm(cross(up, z)), y = cross(z, x);
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1];
}

function mul(a, b) {
    const o = new Array(16).fill(0);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
        for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return o;
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const lerp = (a, b, t) => a + (b - a) * t;

// ------------------------------------------------------------------------- texture disegnate al volo
// Generate con un seme fisso: sempre uguali. 128 px, filtro "nearest" per un aspetto retro pulito.

// (1.111.2) Una parete da immagine: si disegna sopra la texture dipinta appena l'immagine arriva (la stessa texture,
// quindi i muri gia' costruiti la usano subito). cond = lo stato della casa (sporco, pulito) come per le pareti dipinte.
// (1.111.7) La leva che si muove: le immagini intermedie (45, 90, 135 gradi) e quelle finali (giu', su), per il tema.
let leverFrames = null;
const leverEnds = {};

// Una leva della pianta e' passata da giu' (K) a su (k) o viceversa: la texture di quello stato passa per le posizioni
// intermedie (circa 90 ms l'una) prima di fermarsi sull'immagine finale.
function animateLevers(before, after) {
    if (!leverFrames || !before || before.length !== after.length || !leverEnds.lever0 || !leverEnds.lever1) return;
    if (!leverFrames.every(i => i instanceof HTMLCanvasElement || (i.complete && i.naturalWidth))) return;
    for (let y = 0; y < after.length; y++) for (let x = 0; x < after[y].length; x++) {
        const a = before[y][x], b = after[y][x];
        if (!(a === 'K' && b === 'k') && !(a === 'k' && b === 'K')) continue;
        const up = b === 'k', key = up ? 'lever1' : 'lever0', target = textures[key];
        const seq = (up ? leverFrames : [...leverFrames].reverse()).concat([leverEnds[key]]);
        seq.forEach((img, i) => setTimeout(() => { if (gl && textures[key] === target) imageIntoTexture(target, img, null); }, i * 90));
        return;
    }
}

// (1.114.13) LA LEVA PER OGNI AMBIENTAZIONE: le immagini trasparenti dell'utente (HR_Lewer: una lancetta su un disco)
// sopra la parete del tema, l'immagine HR se c'e' o il disegno. Giu' (spenta) = ore 6, su (tirata) = ore 12; tirandola
// passa per le ore 9 (senso orario), tornando giu' al contrario.
const LEVER_IMGS = { down: 'assets/CrawlerImages/lever_6.webp', mid: ['assets/CrawlerImages/lever_9.webp'], up: 'assets/CrawlerImages/lever_12.webp' };
function buildLevers(th, dress, cond) {
    leverFrames = null;
    const t0 = textures.lever0, t1 = textures.lever1;
    const load = u => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = assetUrl(u); });
    const painted = () => {
        const p = dress(th.wall || paintWall), c = document.createElement('canvas');
        c.width = c.height = 128;
        p(c.getContext('2d'), rng(p.name.length * 7919));
        return c;
    };
    Promise.all([th.wallImg ? load(th.wallImg) : Promise.resolve(painted()), load(LEVER_IMGS.down), load(LEVER_IMGS.up), ...LEVER_IMGS.mid.map(load)])
        .then(([base, down, up, ...mid]) => {
            if (!gl || textures.lever0 !== t0 || !base || !down || !up) return;      // cambiato livello, o immagini mancanti: resta il disegno
            const comp = over => {
                const c = document.createElement('canvas');
                c.width = c.height = 512;
                const g = c.getContext('2d');
                g.imageSmoothingEnabled = !!th.wallImg;                 // il disegno resta a pixel netti, come le altre pareti
                g.drawImage(base, 0, 0, 512, 512);
                g.imageSmoothingEnabled = true;
                g.drawImage(over, 0, 0, 512, 512);
                return c;
            };
            leverEnds.lever0 = comp(down); leverEnds.lever1 = comp(up);
            leverFrames = mid.filter(Boolean).map(comp);
            const c2 = th.wallImg ? cond : null;
            imageIntoTexture(t0, leverEnds.lever0, c2);
            imageIntoTexture(t1, leverEnds.lever1, c2);
        });
}

// (1.115.1) Un elemento trasparente (le bocche di una trappola...) sopra la parete del tema: l'immagine HR se c'e', il disegno se no.
// scale (1.115.6): il ritaglio rimpicciolito al centro della parete (1 = tutta la parete)
// (1.115.14) onFloor: sopra il pavimento del tema invece che sulla parete
function overlayOnWall(th, dress, key, overUrl, halo, scale = 1, onFloor = false) {
    const target = textures[key];
    const baseImg = onFloor ? th.floorImg : th.wallImg;
    const load = u => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = assetUrl(u); });
    const painted = () => {
        const p = dress(onFloor ? th.floor || paintFloor : th.wall || paintWall), c = document.createElement('canvas');
        c.width = c.height = 128;
        p(c.getContext('2d'), rng(p.name.length * 7919));
        return c;
    };
    Promise.all([baseImg ? load(baseImg) : Promise.resolve(painted()), load(overUrl)]).then(([base, over]) => {
        if (!gl || textures[key] !== target || !base || !over) return;
        const c = document.createElement('canvas');
        c.width = c.height = 512;
        const g = c.getContext('2d');
        g.imageSmoothingEnabled = !!baseImg;
        g.drawImage(base, 0, 0, 512, 512);
        g.imageSmoothingEnabled = true;
        const sz = 512 * Math.min(1, Math.max(0.1, scale || 1)), o = (512 - sz) / 2;
        g.drawImage(over, o, o, sz, sz);
        imageIntoTexture(target, c, null, halo);
    });
}

function loadWallImage(url, cond, key = 'wall', halo = false) {
    const target = textures[key], img = new Image();
    img.onload = () => {
        if (!gl || textures[key] !== target) return;           // nel frattempo si e' cambiato livello o vista
        if (key === 'lever0' || key === 'lever1') leverEnds[key] = img;
        imageIntoTexture(target, img, cond, halo);
    };
    img.src = assetUrl(url);
}

// halo (1.111.9): una trappola armata e scoperta ha l'alone rosso anche sopra l'immagine, come il disegno di prima
function imageIntoTexture(target, img, cond, halo = false) {
    {
        const c = document.createElement('canvas');
        c.width = c.height = 512;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0, 512, 512);
        if (halo) {
            const r = g.createRadialGradient(256, 256, 120, 256, 256, 360);
            r.addColorStop(0, 'rgba(255,40,20,0.10)'); r.addColorStop(1, 'rgba(255,40,20,0.42)');
            g.fillStyle = r; g.fillRect(0, 0, 512, 512);
            g.save(); g.shadowColor = 'rgba(255,50,30,1)'; g.shadowBlur = 28;
            g.strokeStyle = 'rgba(225,55,35,0.95)'; g.lineWidth = 14; g.strokeRect(34, 34, 444, 444);
            g.restore();
        }
        if (cond !== null) { g.save(); g.scale(4, 4); dressed(() => { }, cond)(g, rng(7919)); g.restore(); }
        gl.bindTexture(gl.TEXTURE_2D, target);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
}

function makeTexture(paint) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    paint(g, rng(paint.name.length * 7919));
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    return t;
}

function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function shade(r, g, b, k) { return `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`; }

function grain(g, rnd, n, alpha) {
    for (let i = 0; i < n; i++) {
        g.fillStyle = rnd() < 0.5 ? `rgba(0,0,0,${alpha})` : `rgba(255,255,255,${alpha * 0.6})`;
        g.fillRect(Math.floor(rnd() * 128), Math.floor(rnd() * 128), 1 + Math.floor(rnd() * 2), 1);
    }
}

function paintWall(g, rnd) {
    g.fillStyle = '#2b2622'; g.fillRect(0, 0, 128, 128);                 // malta
    const bh = 16;
    for (let row = 0; row < 8; row++) {
        const off = row % 2 ? 16 : 0;
        for (let bx = -32; bx < 128; bx += 32) {
            const k = 0.75 + rnd() * 0.4;
            g.fillStyle = shade(118, 108, 96, k);
            g.fillRect(bx + off + 1, row * bh + 1, 30, bh - 2);
            g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(bx + off + 1, row * bh + 1, 30, 2);   // spigolo alto
            g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(bx + off + 1, row * bh + bh - 3, 30, 2);     // ombra in basso
        }
    }
    grain(g, rnd, 1400, 0.18);
    // qualche macchia di muschio e di umido
    for (let i = 0; i < 5; i++) {
        g.fillStyle = `rgba(60,80,40,${0.12 + rnd() * 0.12})`;
        g.beginPath(); g.arc(rnd() * 128, 90 + rnd() * 38, 6 + rnd() * 12, 0, Math.PI * 2); g.fill();
    }
}

function paintDoor(g, rnd) {
    for (let px = 0; px < 128; px += 16) {
        g.fillStyle = shade(104, 66, 36, 0.8 + rnd() * 0.35);
        g.fillRect(px, 0, 16, 128);
        g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(px, 0, 1, 128);
        for (let i = 0; i < 6; i++) {                                     // venature
            g.fillStyle = 'rgba(40,20,8,0.35)';
            g.fillRect(px + 3 + Math.floor(rnd() * 10), Math.floor(rnd() * 128), 1, 10 + Math.floor(rnd() * 30));
        }
    }
    for (const by of [18, 100]) {                                          // fasce di ferro con i chiodi
        g.fillStyle = '#3b3b40'; g.fillRect(0, by, 128, 10);
        g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(0, by, 128, 2);
        g.fillStyle = '#8a8a90';
        for (let x = 6; x < 128; x += 20) g.fillRect(x, by + 4, 3, 3);
    }
    g.strokeStyle = '#9a9aa0'; g.lineWidth = 3;                            // l'anello
    g.beginPath(); g.arc(98, 64, 7, 0, Math.PI * 2); g.stroke();
    grain(g, rnd, 600, 0.12);
}

function paintFloor(g, rnd) {
    g.fillStyle = '#1e1b19'; g.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 32) for (let x = 0; x < 128; x += 32) {
        const k = 0.7 + rnd() * 0.35;
        g.fillStyle = shade(92, 88, 82, k);
        g.fillRect(x + 1, y + 1, 30, 30);
        if (rnd() < 0.35) {                                                // una crepa
            g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 1;
            g.beginPath(); g.moveTo(x + 4 + rnd() * 20, y + 3); g.lineTo(x + 6 + rnd() * 20, y + 16); g.lineTo(x + 4 + rnd() * 24, y + 29); g.stroke();
        }
    }
    grain(g, rnd, 1600, 0.16);
}

function paintCeiling(g, rnd) {
    g.fillStyle = '#141210'; g.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 64) for (let x = 0; x < 128; x += 64) {
        g.fillStyle = shade(62, 56, 50, 0.75 + rnd() * 0.3);
        g.fillRect(x + 2, y + 2, 60, 60);
    }
    grain(g, rnd, 1200, 0.2);
}

// ---- i cinque ambienti delle proprieta' (1.86.0): texture basiche, da sostituire con immagini migliori ----
const GAS_OVR = 'assets/CrawlerImages/gas_ovr.webp', GAS_OVR_WALL = 0.85;   // (1.115.14)
const FIRE_OVR = 'assets/CrawlerImages/fire_ovr.webp', FIRE_OVR_WALL = 0.85;   // (1.115.27)
const DARTFLOOR_OVR = { armed: 'assets/CrawlerImages/dartfloor_ovr.webp', spent: 'assets/CrawlerImages/dartfloor_ovr_unarmed.webp' };
const BLADES_OVR = 'assets/CrawlerImages/blades_ovr.webp', BLADES_OVR_SCALE = 0.9;   // (1.115.19)
const PIT_OVR = { armed: 'assets/CrawlerImages/pit_ovr.webp', open: 'assets/CrawlerImages/pit_open_ovr.webp' }, PIT_OVR_SCALE = 0.95;   // (1.115.18)
const NICHE_OVR = 'assets/CrawlerImages/niche_ovr.webp';      // (1.128.0) la cornice della nicchia (da HRCantinaNicchia) con l'incavo in ombra
const FINISH_CEIL = { library: 'assets/CrawlerImages/ceil_library.webp' };   // (1.128.0) i soffitti diversi dal pavimento: le travi della biblioteca
const LECTERN_IMG = 'assets/CrawlerImages/wall_library_lectern.webp';
const DOOR_IMG = 'assets/CrawlerImages/door_wood.webp', GATE_IMG = 'assets/CrawlerImages/gate_iron.webp';
function lockedDoorTexture() {
    const target = textures.locked, img = new Image();
    img.onload = () => {
        if (!gl || textures.locked !== target) return;
        const c = document.createElement('canvas'); c.width = c.height = 512;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0, 512, 512);
        // il lucchetto sopra la placca della serratura (a destra, a meta' altezza)
        const x = 374, y = 300;
        g.lineWidth = 16; g.strokeStyle = '#8a8f96'; g.beginPath(); g.arc(x, y - 6, 30, Math.PI, 0); g.stroke();
        g.lineWidth = 6; g.strokeStyle = '#c9ced4'; g.beginPath(); g.arc(x - 3, y - 8, 30, Math.PI * 1.1, Math.PI * 1.6); g.stroke();
        const gr = g.createLinearGradient(x - 44, y, x + 44, y + 70); gr.addColorStop(0, '#f2cf6a'); gr.addColorStop(0.5, '#c8962e'); gr.addColorStop(1, '#7a5512');
        g.fillStyle = gr; roundRect(g, x - 44, y - 6, 88, 76, 12); g.fill();
        g.strokeStyle = '#5a3c0c'; g.lineWidth = 3; roundRect(g, x - 44, y - 6, 88, 76, 12); g.stroke();
        g.fillStyle = '#2a1a06'; g.beginPath(); g.arc(x, y + 24, 9, 0, 7); g.fill(); g.fillRect(x - 4, y + 24, 8, 24);
        imageIntoTexture(target, c, null);
    };
    img.src = assetUrl(DOOR_IMG);
}
const STAIRS_IMG = { down: 'assets/CrawlerImages/stairs_down.webp', up: 'assets/CrawlerImages/stairs_up.webp' };
const PLATE_OVR = { up: 'assets/CrawlerImages/plate_ovr.webp', down: 'assets/CrawlerImages/plate_ovr_down.webp' }, PLATE_OVR_SCALE = 0.8;   // (1.115.16)
const THEMES = {
    // (1.114.0) ground / outWall: fuori dalla porta (giardino con siepe, bosco, cimitero, cortile)
    cottage: { wall: paintWallPlanks, floor: paintFloorBoards, ceil: paintCeilBeams, outWall: paintHedge },
    // (1.126.3, richiesta dell'utente) le caverne ardenti: la roccia dell'utente (HRCaveWall, HRCaveFloor; il soffitto come il pavimento);
    // (1.126.4) il muro incrinato da sfondare: HRCaveWallCracked
    cave: { wall: paintWallRock, floor: paintFloorDirt, ceil: paintCeilRock,
            wallImg: 'assets/CrawlerImages/wall_cave.webp', floorImg: 'assets/CrawlerImages/floor_cave.webp',
            ceilImg: 'assets/CrawlerImages/floor_cave.webp', crackedImg: 'assets/CrawlerImages/wall_cave_cracked.webp',
            nicheImg: 'assets/CrawlerImages/wall_cave_niche.webp' },     // (1.128.0) HRCaveWallNicchia
    tower: { wall: paintWallAshlar, floor: paintFloorFlags, ceil: paintCeilAshlar },
    chapel: { wall: paintWallLimestone, floor: paintFloorChecker, ceil: paintCeilVault, outWall: paintGraveWall },
    undercroft: { wall: paintWallBrick, floor: paintFloorCobbles, ceil: paintCeilBrick, ground: paintFloorCobbles, outWall: paintWallBrick },
    // (1.101.0) i livelli degli Atti II e III ("theme" nel file del livello)
    // (1.111.2) la parete della cripta e' un'immagine (i loculi sigillati del cimitero); paintWallCrypt resta finche' non arriva
    crypt: { wall: paintWallCrypt, wallImg: 'assets/CrawlerImages/wall_crypt.webp', dartsImg: 'assets/CrawlerImages/wall_crypt_darts.webp',   // (1.111.3) le bocche dei dardi
             floor: paintFloorCrypt, floorImg: 'assets/CrawlerImages/floor_crypt.webp', ceil: paintCeilCrypt,   // (1.111.4) il pavimento
             ceilImg: 'assets/CrawlerImages/floor_crypt.webp',                                                     // (1.111.7) il soffitto: le stesse lastre
             // (1.115.28) la piastra dei dardi: le grate comuni (DARTFLOOR_OVR) sopra il pavimento della cripta
             dartsSpentImg: 'assets/CrawlerImages/wall_crypt_darts_unarmed.webp',
             spikesImg: 'assets/CrawlerImages/floor_crypt_darts.webp', spikesSpentImg: 'assets/CrawlerImages/floor_crypt_darts_unarmed.webp',   // (1.112.4) le punte: la piastra dei dardi
             crackedImg: 'assets/CrawlerImages/wall_crypt_cracked.webp',   // (1.123.1) il muro incrinato da sfondare (HRCatacombaCracked): catacombe, cripta, ossario
             nicheImg: 'assets/CrawlerImages/wall_crypt_niche.webp' },                                            // (1.111.12) la nicchia; la leva: quella comune (1.114.13)
    // (1.114.1) le cantine sotto la Taverna (capitolo 1): il pavimento di lastre dell'utente (HRCantinaFloor); muri e soffitto di sempre
    // (1.115.9) i mattoni (HRCantinaWall), il pavimento nuovo (HRCantinaFloor) e il muro incrinato da sfondare (HRCantinaCracked)
    cellar: { floorImg: 'assets/CrawlerImages/floor_cellar.webp', wallImg: 'assets/CrawlerImages/wall_cellar.webp',
              crackedImg: 'assets/CrawlerImages/wall_cellar_cracked.webp',
              ceilImg: 'assets/CrawlerImages/floor_cellar.webp',          // (1.115.11) il soffitto: le stesse lastre del pavimento
              nicheImg: 'assets/CrawlerImages/wall_cellar_niche.webp',   // (1.115.10) la nicchia (HRCantinaNicchia)
              // (1.115.1) prova: le bocche dei dardi trasparenti sopra il muro disegnato (armata, scattata o disinnescata)
              // (1.115.7) armata: le bocche vuote + le punte 3D (dartTips) e l'alone; scattata: le bocche vuote
              dartsOvr: 'assets/CrawlerImages/wall_darts_ovr_unarmed.webp', dartsSpentOvr: 'assets/CrawlerImages/wall_darts_ovr_unarmed.webp',
              dartsOvrScale: 0.6, dartTips: true },                         // (1.115.6) bocche piu' piccole: dardi, non lance
    // (1.114.3) le fogne sotto il Mercato (capitolo 2): i mattoni dell'utente (HRSewers*) per muri, pavimento e volta; la nicchia;
    // le grate: dardi e punte dal pavimento, gas, e - finche' non arrivano immagini proprie - le lame dal muro, il fuoco e l'allarme
    sewer: { wallImg: 'assets/CrawlerImages/floor_sewer.webp', floorImg: 'assets/CrawlerImages/floor_sewer.webp', ceilImg: 'assets/CrawlerImages/floor_sewer.webp',
             nicheImg: 'assets/CrawlerImages/wall_sewer_niche.webp',
             crackedImg: 'assets/CrawlerImages/wall_sewer_cracked.webp',   // (1.119.2) il muro incrinato da sfondare (HRSewersCracked)
             // (1.115.28) la piastra dei dardi: le grate comuni (DARTFLOOR_OVR) sopra i mattoni
             spikesImg: 'assets/CrawlerImages/floor_sewer_darts.webp', spikesSpentImg: 'assets/CrawlerImages/floor_sewer_darts_unarmed.webp',
             gasImg: 'assets/CrawlerImages/floor_sewer_gas.webp',
             trapImg: 'assets/CrawlerImages/floor_sewer_gas.webp', trapSpentImg: 'assets/CrawlerImages/floor_sewer_gas.webp' },
    // (1.124.5) la biblioteca sepolta: gli scaffali dell'utente (HRBiblioteca) e la libreria che si apre sul passaggio segreto (HRBibliotecaCracked)
    library: { wall: paintWallShelves, floor: paintFloorBoards, ceil: paintCeilBeams,
               wallImg: 'assets/CrawlerImages/wall_library.webp', crackedImg: 'assets/CrawlerImages/wall_library_cracked.webp',
               nicheImg: 'assets/CrawlerImages/wall_library_niche.webp',            // (1.124.6) la nicchia fra gli scaffali (HRBibliotecaNicchia)
               // (1.124.6) i dardi a parete: le bocche trasparenti sopra gli scaffali, con le punte 3D (come nelle cantine)
               dartsOvr: 'assets/CrawlerImages/wall_darts_ovr_unarmed.webp', dartsSpentOvr: 'assets/CrawlerImages/wall_darts_ovr_unarmed.webp',
               dartsOvrScale: 0.6, dartTips: true },
    // (1.115.14) i livelli infuocati (lago, cuore): la pietra con le crepe di lava dell'utente (HRVulcanoWall, HRVulcanoFloor)
    // (1.124.0) la citta' degli eroi: le vie di sanpietrini (HRStradaSanPietrino) e la piazza lastricata (HRPiazzaFloor)
    herocity: { ground: paintFloorCobbles, groundImg: 'assets/CrawlerImages/floor_street.webp', outWall: paintCityWall, city: true },
    herocityplaza: { ground: paintFloorCobbles, groundImg: 'assets/CrawlerImages/floor_plaza.webp', outWall: paintCityWall, city: true },
    inferno: { wall: paintWallBasalt, floor: paintFloorAsh, ceil: paintCeilBasalt, glow: 0.3,
               wallImg: 'assets/CrawlerImages/wall_volcano.webp', floorImg: 'assets/CrawlerImages/floor_volcano.webp',
               ceilImg: 'assets/CrawlerImages/floor_volcano.webp',   // (1.115.20) il soffitto: le stesse lastre del pavimento
               nicheImg: 'assets/CrawlerImages/wall_volcano_niche.webp',   // (1.128.0)
               crackedImg: 'assets/CrawlerImages/wall_volcano_cracked.webp' }   // (1.115.21) il muro incrinato da sfondare (HRVulcanoCracked)
};

// cripta: conci scuri con due file di loculi (nicchie funerarie), qualcuna con un teschio in fondo
function paintWallCrypt(g, rnd) {
    g.fillStyle = '#1c1b1e'; g.fillRect(0, 0, 128, 128);
    for (let row = 0; row < 8; row++) {
        const off = row % 2 ? 16 : 0;
        for (let bx = -32; bx < 128; bx += 32) { g.fillStyle = shade(92, 90, 96, 0.65 + rnd() * 0.3); g.fillRect(bx + off + 1, row * 16 + 1, 30, 14); }
    }
    for (const y0 of [18, 74]) for (const x0 of [10, 70]) {
        g.fillStyle = '#0b0a0c'; g.fillRect(x0, y0, 48, 34);                                   // il loculo
        g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(x0, y0 + 32, 48, 3);                 // la soglia
        g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(x0 - 2, y0 - 2, 52, 3);
        if (rnd() < 0.6) {                                                                     // ossa in fondo
            g.fillStyle = shade(200, 190, 168, 0.5 + rnd() * 0.3);
            g.beginPath(); g.arc(x0 + 14 + rnd() * 20, y0 + 22, 6, 0, Math.PI * 2); g.fill();
            g.fillRect(x0 + 6, y0 + 28, 34, 3);
        }
    }
    grain(g, rnd, 1300, 0.16);
}
function paintFloorCrypt(g, rnd) {
    g.fillStyle = '#141316'; g.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 32) for (let x = 0; x < 128; x += 64) {
        const o = (y / 32) % 2 ? 32 : 0;
        g.fillStyle = shade(78, 76, 82, 0.7 + rnd() * 0.3); g.fillRect((x + o) % 128 + 1, y + 1, 62, 30);
    }
    for (let i = 0; i < 5; i++) { g.strokeStyle = 'rgba(0,0,0,0.5)'; g.beginPath(); g.moveTo(rnd() * 128, rnd() * 128); g.lineTo(rnd() * 128, rnd() * 128); g.stroke(); }
    grain(g, rnd, 1500, 0.16);
}
function paintCeilCrypt(g, rnd) { paintWallCrypt(g, rnd); g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(0, 0, 128, 128); }

// biblioteca: scaffali pieni di libri (dorsi di colori diversi), legno scuro
function paintWallShelves(g, rnd) {
    g.fillStyle = '#2a1a10'; g.fillRect(0, 0, 128, 128);
    const cols = [[120, 30, 30], [40, 70, 110], [50, 90, 50], [140, 110, 50], [90, 50, 90], [110, 80, 60], [60, 60, 70]];
    for (let sh = 0; sh < 4; sh++) {
        const y0 = sh * 32 + 4;
        let x = 6;
        while (x < 122) {
            const w = 4 + Math.floor(rnd() * 6), h = 18 + Math.floor(rnd() * 8), c = cols[Math.floor(rnd() * cols.length)];
            if (x + w > 122) break;
            const tilt = rnd() < 0.08;
            g.fillStyle = shade(c[0], c[1], c[2], 0.6 + rnd() * 0.5);
            if (tilt) { g.save(); g.translate(x, y0 + 26); g.rotate(-0.3); g.fillRect(0, -h, w, h); g.restore(); x += w + 4; continue; }
            g.fillRect(x, y0 + 26 - h, w, h);
            g.fillStyle = 'rgba(230,200,120,0.35)'; g.fillRect(x, y0 + 26 - h + 4, w, 2);         // il titolo dorato
            x += w + (rnd() < 0.1 ? 6 : 0);
        }
        g.fillStyle = '#4a2e1a'; g.fillRect(0, y0 + 26, 128, 4);                                  // il ripiano
        g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, y0 + 30, 128, 2);
    }
    g.fillStyle = '#3a2414'; g.fillRect(0, 0, 5, 128); g.fillRect(123, 0, 5, 128);             // i montanti
    grain(g, rnd, 900, 0.12);
}

// inferno: basalto nero a lastre, crepe di lava arancione che si irradiano; cenere a terra con qualche brace
function paintWallBasalt(g, rnd) {
    g.fillStyle = '#1a0e0a'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 40; i++) {
        g.fillStyle = shade(52, 46, 50, 0.6 + rnd() * 0.6);
        const cx = rnd() * 128, cy = rnd() * 128, r = 8 + rnd() * 14;
        g.beginPath(); for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2; g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); } g.closePath(); g.fill();
    }
    for (let i = 0; i < 4; i++) {
        let x = rnd() * 128, y = rnd() < 0.5 ? 0 : 128;
        for (const [w, col] of [[9, 'rgba(255,50,0,0.35)'], [5, 'rgba(255,90,10,0.75)'], [2, 'rgba(255,200,90,1)']]) {
            g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(x, y);
            let xx = x, yy = y; const r2 = rng(Math.floor(x * 31 + i));
            for (let k = 0; k < 7; k++) { xx += (r2() - 0.5) * 34; yy += (y === 0 ? 1 : -1) * (8 + r2() * 14); g.lineTo(xx, yy); }
            g.stroke();
        }
    }
    grain(g, rnd, 1200, 0.18);
}
function paintFloorAsh(g, rnd) {
    g.fillStyle = '#1e1a18'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(80,74,70,${0.2 + rnd() * 0.3})`; g.beginPath(); g.arc(rnd() * 128, rnd() * 128, 4 + rnd() * 12, 0, Math.PI * 2); g.fill(); }
    for (let i = 0; i < 14; i++) { g.fillStyle = rnd() < 0.5 ? 'rgba(255,120,30,0.9)' : 'rgba(255,200,90,0.8)'; g.fillRect(rnd() * 128, rnd() * 128, 2, 2); }
    grain(g, rnd, 1600, 0.18);
}
function paintCeilBasalt(g, rnd) { paintWallBasalt(g, rnd); g.fillStyle = 'rgba(30,0,0,0.55)'; g.fillRect(0, 0, 128, 128); }

// gli arredi nuovi (1.101.0): il sarcofago di pietra con la croce dei fondatori, le braci a terra
function paintCoffin(g, rnd) {
    g.fillStyle = '#5e5a58'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 30; i++) { g.fillStyle = `rgba(0,0,0,${0.05 + rnd() * 0.12})`; g.beginPath(); g.arc(rnd() * 128, rnd() * 128, 4 + rnd() * 10, 0, Math.PI * 2); g.fill(); }
    g.strokeStyle = 'rgba(30,26,24,0.8)'; g.lineWidth = 3; g.strokeRect(8, 8, 112, 112);
    g.fillStyle = 'rgba(30,26,24,0.7)'; g.fillRect(58, 20, 12, 88); g.fillRect(36, 44, 56, 12);
    grain(g, rnd, 900, 0.16);
}
function paintEmbers(g, rnd) {
    for (let i = 0; i < 30; i++) {
        const x = 16 + rnd() * 96, y = 16 + rnd() * 96, r = 2 + rnd() * 6;
        g.fillStyle = `rgba(40,30,26,${0.7})`; g.beginPath(); g.arc(x, y, r + 3, 0, Math.PI * 2); g.fill();
        g.fillStyle = rnd() < 0.5 ? 'rgba(255,110,30,0.95)' : 'rgba(255,200,90,0.95)'; g.beginPath(); g.arc(x, y, r * 0.6, 0, Math.PI * 2); g.fill();
    }
}

// Lo stato della casa sulle texture: malandata = macchie, crepe e ragnatele; bella = una luce calda e pulita.
// ---- (1.114.0) all'aperto ----------------------------------------------------------------------------
function paintGrass(g, rnd) {
    g.fillStyle = '#3d5a26'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(${20 + rnd() * 30},${50 + rnd() * 40},${10 + rnd() * 20},0.35)`; g.beginPath(); g.arc(rnd() * 128, rnd() * 128, 6 + rnd() * 16, 0, Math.PI * 2); g.fill(); }
    for (let i = 0; i < 420; i++) {                                                     // i fili d'erba
        const x = rnd() * 128, y = rnd() * 128, h = 3 + rnd() * 6;
        g.strokeStyle = shade(90 + rnd() * 50, 130 + rnd() * 60, 50 + rnd() * 30, 0.8); g.lineWidth = 1;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 3, y - h); g.stroke();
    }
    for (let i = 0; i < 6; i++) { g.fillStyle = rnd() < 0.5 ? '#e8e070' : '#f2f2f2'; g.beginPath(); g.arc(rnd() * 128, rnd() * 128, 1.4, 0, Math.PI * 2); g.fill(); }
}
function paintSky(g, rnd) {
    const gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, '#6f9fd8'); gr.addColorStop(1, '#9cc3ea');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 7; i++) {                                                       // qualche nuvola
        const cx = rnd() * 128, cy = rnd() * 128;
        for (let k = 0; k < 5; k++) { g.fillStyle = 'rgba(255,255,255,0.28)'; g.beginPath(); g.arc(cx + (rnd() - 0.5) * 30, cy + (rnd() - 0.5) * 10, 6 + rnd() * 9, 0, Math.PI * 2); g.fill(); }
    }
}
function paintTreeLine(g, rnd) {
    const gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, '#24401c'); gr.addColorStop(1, '#16260f');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 4; i++) { const x = 8 + i * 32 + (rnd() - 0.5) * 10; g.fillStyle = '#3b2a1a'; g.fillRect(x, 70, 7, 58); }   // i tronchi
    for (let i = 0; i < 70; i++) {                                                      // le chiome
        g.fillStyle = shade(40 + rnd() * 30, 80 + rnd() * 50, 30 + rnd() * 20, 0.6 + rnd() * 0.5);
        g.beginPath(); g.arc(rnd() * 128, rnd() * 96, 8 + rnd() * 14, 0, Math.PI * 2); g.fill();
    }
}
function paintHedge(g, rnd) {
    g.fillStyle = '#2f4a1f'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 160; i++) { g.fillStyle = shade(50 + rnd() * 30, 95 + rnd() * 50, 35 + rnd() * 20, 0.55 + rnd() * 0.5); g.beginPath(); g.ellipse(rnd() * 128, rnd() * 128, 3 + rnd() * 4, 2 + rnd() * 3, rnd() * 3, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = '#5a4128'; g.fillRect(0, 112, 128, 4); g.fillRect(0, 122, 128, 3);    // la staccionata davanti
    for (let x = 4; x < 128; x += 16) g.fillRect(x, 104, 4, 24);
}
function paintGraveWall(g, rnd) {
    g.fillStyle = '#2e3a2a'; g.fillRect(0, 0, 128, 70);                                 // alberi scuri sopra il muretto
    for (let i = 0; i < 40; i++) { g.fillStyle = shade(40, 60 + rnd() * 30, 40, 0.5 + rnd() * 0.5); g.beginPath(); g.arc(rnd() * 128, rnd() * 64, 6 + rnd() * 10, 0, Math.PI * 2); g.fill(); }
    for (let row = 0; row < 4; row++)                                                    // il muretto di pietre del cimitero
        for (let x = (row % 2) * -10; x < 128; x += 22) { g.fillStyle = shade(118, 114, 104, 0.6 + rnd() * 0.4); g.fillRect(x + 1, 72 + row * 14, 20, 12); }
    grain(g, rnd, 900, 0.15);
}

function dressed(paint, cond) {
    const f = function (g, rnd) {
        paint(g, rnd);
        if (cond <= 0) {
            for (let i = 0; i < 9; i++) { g.fillStyle = `rgba(20,16,10,${0.18 + rnd() * 0.2})`; g.beginPath(); g.arc(rnd() * 128, rnd() * 128, 5 + rnd() * 16, 0, Math.PI * 2); g.fill(); }
            g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 1;
            for (let i = 0; i < 4; i++) { let x = rnd() * 128, y = rnd() * 128; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 4; k++) { x += (rnd() - 0.5) * 30; y += rnd() * 18; g.lineTo(x, y); } g.stroke(); }
            g.strokeStyle = 'rgba(220,220,220,0.28)';                                  // una ragnatela nell'angolo
            for (let a = 0; a <= 4; a++) { g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a * Math.PI / 8) * 40, Math.sin(a * Math.PI / 8) * 40); g.stroke(); }
            for (const r of [12, 22, 32]) { g.beginPath(); g.arc(0, 0, r, 0, Math.PI / 2); g.stroke(); }
        } else if (cond >= 2) {
            g.fillStyle = 'rgba(255,214,150,0.10)'; g.fillRect(0, 0, 128, 128);
            g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(0, 0, 128, 64);
        }
    };
    Object.defineProperty(f, 'name', { value: paint.name });
    return f;
}

// casetta: assi di legno verticali, una trave in alto, intonaco che si stacca
function paintWallPlanks(g, rnd) {
    for (let px = 0; px < 128; px += 16) {
        g.fillStyle = shade(122, 86, 52, 0.75 + rnd() * 0.3); g.fillRect(px, 0, 16, 128);
        g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(px, 0, 1, 128);
        for (let i = 0; i < 5; i++) { g.fillStyle = 'rgba(50,28,12,0.35)'; g.fillRect(px + 3 + Math.floor(rnd() * 10), Math.floor(rnd() * 128), 1, 12 + Math.floor(rnd() * 26)); }
        if (rnd() < 0.5) { g.fillStyle = '#2a1a0e'; g.beginPath(); g.arc(px + 8, 20 + rnd() * 90, 1.6, 0, Math.PI * 2); g.fill(); }
    }
    g.fillStyle = '#4a3020'; g.fillRect(0, 0, 128, 12); g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(0, 0, 128, 2);
    for (let i = 0; i < 3; i++) { g.fillStyle = 'rgba(200,190,160,0.35)'; g.fillRect(rnd() * 100, 14 + rnd() * 30, 10 + rnd() * 18, 6 + rnd() * 10); }
    grain(g, rnd, 700, 0.12);
}
function paintFloorBoards(g, rnd) {
    for (let py = 0; py < 128; py += 16) {
        const off = Math.floor(rnd() * 64);
        g.fillStyle = shade(108, 74, 44, 0.7 + rnd() * 0.3); g.fillRect(0, py, 128, 16);
        g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(0, py, 128, 1); g.fillRect(off, py, 1, 16); g.fillRect((off + 64) % 128, py, 1, 16);
        for (let i = 0; i < 4; i++) { g.fillStyle = 'rgba(40,22,10,0.3)'; g.fillRect(Math.floor(rnd() * 128), py + 4 + Math.floor(rnd() * 8), 14 + Math.floor(rnd() * 20), 1); }
    }
    grain(g, rnd, 900, 0.12);
}
function paintCeilBeams(g, rnd) {
    g.fillStyle = '#2a1e14'; g.fillRect(0, 0, 128, 128);
    for (let px = 0; px < 128; px += 32) { g.fillStyle = shade(78, 52, 30, 0.8 + rnd() * 0.3); g.fillRect(px + 4, 0, 20, 128); g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(px + 22, 0, 2, 128); }
    grain(g, rnd, 800, 0.15);
}

// caverna: roccia irregolare, terra battuta con sassolini
function paintWallRock(g, rnd) {
    g.fillStyle = '#3a342c'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 46; i++) {
        const k = 0.6 + rnd() * 0.5, r = 8 + rnd() * 18;
        g.fillStyle = shade(112, 100, 84, k);
        g.beginPath(); g.ellipse(rnd() * 128, rnd() * 128, r, r * (0.5 + rnd() * 0.5), rnd() * 3, 0, Math.PI * 2); g.fill();
    }
    for (let i = 0; i < 8; i++) { g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 1; g.beginPath(); g.moveTo(rnd() * 128, rnd() * 128); g.lineTo(rnd() * 128, rnd() * 128); g.stroke(); }
    grain(g, rnd, 1600, 0.2);
}
function paintFloorDirt(g, rnd) {
    g.fillStyle = '#4a3e30'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 30; i++) { g.fillStyle = `rgba(30,22,14,${0.1 + rnd() * 0.2})`; g.beginPath(); g.arc(rnd() * 128, rnd() * 128, 6 + rnd() * 14, 0, Math.PI * 2); g.fill(); }
    for (let i = 0; i < 40; i++) { g.fillStyle = shade(130, 120, 104, 0.6 + rnd() * 0.5); g.beginPath(); g.arc(rnd() * 128, rnd() * 128, 1 + rnd() * 2.5, 0, Math.PI * 2); g.fill(); }
    grain(g, rnd, 1800, 0.18);
}
function paintCeilRock(g, rnd) { paintWallRock(g, rnd); g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, 0, 128, 128); }

// torre: grandi conci grigi, lastre di pietra, muschio nelle fughe
function paintWallAshlar(g, rnd) {
    g.fillStyle = '#26262a'; g.fillRect(0, 0, 128, 128);
    for (let row = 0; row < 4; row++) {
        const off = row % 2 ? 32 : 0;
        for (let bx = -64; bx < 128; bx += 64) {
            g.fillStyle = shade(120, 120, 128, 0.7 + rnd() * 0.3);
            g.fillRect(bx + off + 2, row * 32 + 2, 60, 28);
            g.fillStyle = 'rgba(255,255,255,0.07)'; g.fillRect(bx + off + 2, row * 32 + 2, 60, 2);
        }
    }
    for (let i = 0; i < 6; i++) { g.fillStyle = `rgba(70,96,50,${0.2 + rnd() * 0.2})`; g.fillRect(rnd() * 128, Math.floor(rnd() * 4) * 32, 6 + rnd() * 16, 3); }
    grain(g, rnd, 1300, 0.16);
}
function paintFloorFlags(g, rnd) {
    g.fillStyle = '#1e1e22'; g.fillRect(0, 0, 128, 128);
    const cells = [[0, 0, 70, 50], [72, 0, 56, 38], [72, 40, 56, 40], [0, 52, 44, 76], [46, 52, 24, 40], [46, 94, 82, 34], [72, 82, 56, 10]];
    for (const [x, y, w, h] of cells) { g.fillStyle = shade(104, 104, 110, 0.7 + rnd() * 0.35); g.fillRect(x + 1, y + 1, w - 2, h - 2); }
    grain(g, rnd, 1500, 0.16);
}
function paintCeilAshlar(g, rnd) { paintWallAshlar(g, rnd); g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(0, 0, 128, 128); }

// chiesa: calcare chiaro con una fascia dipinta sbiadita, pavimento a scacchi consumato, volta scura
function paintWallLimestone(g, rnd) {
    g.fillStyle = '#5a5448'; g.fillRect(0, 0, 128, 128);
    for (let row = 0; row < 6; row++) {
        const off = row % 2 ? 24 : 0, bh = 128 / 6;
        for (let bx = -48; bx < 128; bx += 48) {
            g.fillStyle = shade(176, 166, 146, 0.7 + rnd() * 0.25);
            g.fillRect(bx + off + 1, row * bh + 1, 46, bh - 2);
        }
    }
    g.fillStyle = 'rgba(120,40,40,0.35)'; g.fillRect(0, 54, 128, 8);
    g.fillStyle = 'rgba(190,150,60,0.35)'; for (let x = 4; x < 128; x += 16) g.fillRect(x, 56, 6, 4);
    for (let i = 0; i < 4; i++) { g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(rnd() * 128, 0); g.lineTo(rnd() * 128, 40 + rnd() * 80); g.stroke(); }
    grain(g, rnd, 1200, 0.14);
}
function paintFloorChecker(g, rnd) {
    for (let y = 0; y < 128; y += 32) for (let x = 0; x < 128; x += 32) {
        const dark = ((x + y) / 32) % 2 === 1;
        g.fillStyle = dark ? shade(60, 56, 52, 0.8 + rnd() * 0.3) : shade(170, 162, 146, 0.75 + rnd() * 0.25);
        g.fillRect(x, y, 32, 32);
        g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x, y, 32, 1); g.fillRect(x, y, 1, 32);
    }
    for (let i = 0; i < 4; i++) { g.fillStyle = 'rgba(40,36,30,0.35)'; g.beginPath(); g.arc(rnd() * 128, rnd() * 128, 5 + rnd() * 9, 0, Math.PI * 2); g.fill(); }
    grain(g, rnd, 1400, 0.14);
}
function paintCeilVault(g, rnd) {
    g.fillStyle = '#22201c'; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = 'rgba(150,140,120,0.35)'; g.lineWidth = 6;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(128, 128); g.moveTo(128, 0); g.lineTo(0, 128); g.stroke();
    grain(g, rnd, 1200, 0.18);
}

// sotterraneo: mattoni rossi piccoli e umidi, ciottoli bagnati
function paintWallBrick(g, rnd) {
    g.fillStyle = '#2a1e1a'; g.fillRect(0, 0, 128, 128);
    for (let row = 0; row < 16; row++) {
        const off = row % 2 ? 8 : 0;
        for (let bx = -16; bx < 128; bx += 16) { g.fillStyle = shade(128, 62, 46, 0.65 + rnd() * 0.35); g.fillRect(bx + off + 1, row * 8 + 1, 14, 6); }
    }
    for (let i = 0; i < 5; i++) { g.fillStyle = `rgba(20,30,30,${0.2 + rnd() * 0.2})`; g.fillRect(rnd() * 128, 0, 3 + rnd() * 6, 60 + rnd() * 68); }
    grain(g, rnd, 1200, 0.16);
}
function paintFloorCobbles(g, rnd) {
    g.fillStyle = '#16161a'; g.fillRect(0, 0, 128, 128);
    for (let y = 6; y < 128; y += 12) for (let x = (y / 12) % 2 ? 6 : 0; x < 128; x += 13) {
        g.fillStyle = shade(84, 84, 90, 0.6 + rnd() * 0.4);
        g.beginPath(); g.ellipse(x + 6, y, 6, 5, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = 'rgba(180,200,220,0.12)'; g.fillRect(x + 3, y - 3, 4, 1);
    }
    g.fillStyle = 'rgba(60,80,110,0.25)'; g.beginPath(); g.ellipse(80, 90, 26, 10, 0.3, 0, Math.PI * 2); g.fill();
    grain(g, rnd, 1000, 0.15);
}
function paintCeilBrick(g, rnd) { paintWallBrick(g, rnd); g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(0, 0, 128, 128); }

function paintStairs(g, rnd) {
    paintFloor(g, rnd);
    // gradini che scendono nel buio: bande sempre piu' scure verso il fondo della casella
    for (let i = 0; i < 6; i++) {
        const y = 14 + i * 17;
        g.fillStyle = `rgba(0,0,0,${0.25 + i * 0.12})`; g.fillRect(14, y, 100, 17);
        g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(14, y, 100, 2);
    }
    g.strokeStyle = '#000'; g.lineWidth = 3; g.strokeRect(13, 13, 102, 103);
}

function paintStairsUp(g, rnd) {
    paintFloor(g, rnd);
    // gradini che salgono: bande sempre piu' chiare, e la luce che viene dall'alto
    for (let i = 0; i < 6; i++) {
        const y = 14 + i * 17;
        g.fillStyle = `rgba(255,236,200,${0.04 + (5 - i) * 0.05})`; g.fillRect(14, y, 100, 17);
        g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(14, y + 15, 100, 2);
    }
    g.strokeStyle = '#000'; g.lineWidth = 3; g.strokeRect(13, 13, 102, 103);
}

function paintLocked(g, rnd) {
    paintDoor(g, rnd);
    // una piastra d'ottone con la toppa al posto dell'anello
    g.fillStyle = '#7d6a4a'; g.fillRect(84, 46, 30, 38);
    g.fillStyle = '#c8a24e'; g.fillRect(86, 48, 26, 34);
    g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(86, 48, 26, 3);
    g.fillStyle = '#1a1208';
    g.beginPath(); g.arc(99, 60, 4, 0, Math.PI * 2); g.fill();
    g.fillRect(97, 60, 4, 12);
}

function paintGate(g, rnd) {
    // sbarre di ferro su fondo trasparente (alpha 0 = si vede attraverso)
    g.clearRect(0, 0, 128, 128);
    for (let x = 6; x < 128; x += 20) {
        g.fillStyle = shade(70, 70, 76, 0.85 + rnd() * 0.3); g.fillRect(x, 0, 7, 128);
        g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(x, 0, 2, 128);
        g.fillStyle = 'rgba(90,40,20,0.5)';
        for (let i = 0; i < 4; i++) g.fillRect(x + 1 + Math.floor(rnd() * 5), Math.floor(rnd() * 128), 2, 3 + Math.floor(rnd() * 6));
    }
    for (const y of [10, 62, 112]) {
        g.fillStyle = '#3e3e44'; g.fillRect(0, y, 128, 8);
        g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(0, y, 128, 2);
    }
    // le punte in basso
    g.fillStyle = '#4a4a50';
    for (let x = 6; x < 128; x += 20) { g.beginPath(); g.moveTo(x, 120); g.lineTo(x + 7, 120); g.lineTo(x + 3.5, 128); g.fill(); }
}

function paintLever(g, rnd, up) {
    paintWall(g, rnd);
    g.fillStyle = '#26262b'; g.fillRect(50, 52, 28, 28);                 // la piastra
    g.fillStyle = '#55555c'; g.fillRect(52, 54, 24, 24);
    g.fillStyle = '#1b1b1f'; g.fillRect(60, 56, 8, 20);                  // la fessura
    g.save(); g.translate(64, 66); g.rotate(up ? Math.PI : 0);
    g.fillStyle = '#6d5435'; g.fillRect(-3, 0, 6, 34);                   // il manico (in giu' = spenta)
    g.fillStyle = '#9c2a20'; g.beginPath(); g.arc(0, 36, 6, 0, Math.PI * 2); g.fill();
    g.restore();
}
function paintLeverDown(g, rnd) { paintLever(g, rnd, false); }
function paintLeverUp(g, rnd) { paintLever(g, rnd, true); }

function paintNiche(g, rnd) {
    paintWall(g, rnd);
    // un incavo scuro con l'arco in alto e il ripiano in basso
    g.fillStyle = '#0d0b0a'; g.fillRect(34, 40, 60, 44);
    g.beginPath(); g.arc(64, 40, 30, Math.PI, 0); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(32, 84, 64, 3);
    g.fillStyle = shade(118, 108, 96, 0.8); g.fillRect(30, 86, 68, 8);
    g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(30, 93, 68, 2);
}

function paintCracked(g, rnd) {
    paintWall(g, rnd);
    g.strokeStyle = 'rgba(0,0,0,0.85)'; g.lineWidth = 2;
    for (let k = 0; k < 4; k++) {
        let x = 54 + rnd() * 20, y = 10 + rnd() * 20;
        g.beginPath(); g.moveTo(x, y);
        for (let i = 0; i < 6; i++) { x += (rnd() - 0.5) * 26; y += 14 + rnd() * 6; g.lineTo(x, y); }
        g.stroke();
    }
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(40, 40, 48, 48);
}

function paintPlateUp(g, rnd) {
    paintFloor(g, rnd);
    g.fillStyle = '#000'; g.fillRect(22, 22, 84, 84);
    g.fillStyle = shade(120, 112, 98, 1); g.fillRect(24, 24, 80, 80);
    g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(24, 24, 80, 3);
    grain(g, rnd, 300, 0.15);
}

function paintPlateDown(g, rnd) {
    paintFloor(g, rnd);
    g.fillStyle = '#000'; g.fillRect(22, 22, 84, 84);
    g.fillStyle = shade(120, 112, 98, 0.6); g.fillRect(26, 26, 76, 76);
    g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(26, 26, 76, 4);
}

// Una trappola trovata dal Ladro: una lastra bordata di rosso, con i fori da cui escono dardi, lame o fiamme.
function paintTrap(g, rnd) {
    paintFloor(g, rnd);
    g.fillStyle = '#000'; g.fillRect(20, 20, 88, 88);
    g.fillStyle = shade(112, 96, 84, 1); g.fillRect(23, 23, 82, 82);
    g.strokeStyle = 'rgba(210,60,40,0.9)'; g.lineWidth = 4; g.strokeRect(25, 25, 78, 78);
    g.fillStyle = '#0a0706';
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { g.beginPath(); g.arc(37 + x * 18, 37 + y * 18, 3.2, 0, Math.PI * 2); g.fill(); }
    grain(g, rnd, 250, 0.15);
}

// Disinnescata in parte: la stessa lastra, bloccata da un cuneo di legno (bordo arancio).
function paintTrapHalf(g, rnd) {
    paintTrap(g, rnd);
    g.strokeStyle = 'rgba(230,150,50,0.95)'; g.lineWidth = 4; g.strokeRect(25, 25, 78, 78);
    g.fillStyle = '#7a5530'; g.beginPath(); g.moveTo(30, 98); g.lineTo(98, 70); g.lineTo(98, 80); g.lineTo(36, 104); g.closePath(); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(40, 92, 50, 2);
}

// Una botola trovata: le assi del coperchio, le cerniere e la fessura nera tutto intorno.
function paintPit(g, rnd) {
    paintFloor(g, rnd);
    g.fillStyle = '#020202'; g.fillRect(16, 16, 96, 96);
    g.fillStyle = shade(96, 70, 46, 1); g.fillRect(21, 21, 86, 86);
    g.fillStyle = 'rgba(0,0,0,0.45)';
    for (let x = 21; x < 107; x += 17) g.fillRect(x, 21, 2, 86);
    g.fillStyle = '#3a3a3a'; g.fillRect(28, 26, 14, 6); g.fillRect(86, 26, 14, 6);
    g.strokeStyle = 'rgba(210,60,40,0.9)'; g.lineWidth = 3; g.strokeRect(18, 18, 92, 92);
    grain(g, rnd, 260, 0.18);
}

// Una trappola scattata (o disinnescata): la lastra abbassata, i dardi spezzati, segni di bruciato.
function paintTrapSprung(g, rnd) {
    paintFloor(g, rnd);
    g.fillStyle = '#000'; g.fillRect(22, 22, 84, 84);
    g.fillStyle = shade(80, 72, 64, 1); g.fillRect(25, 25, 78, 78);
    g.strokeStyle = 'rgba(30,20,15,0.9)'; g.lineWidth = 3;
    for (let i = 0; i < 7; i++) { const x = 30 + rnd() * 66, y = 30 + rnd() * 66, a = rnd() * Math.PI; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 14, y + Math.sin(a) * 14); g.stroke(); }
    g.fillStyle = 'rgba(20,10,5,0.35)'; g.beginPath(); g.arc(64, 64, 30, 0, Math.PI * 2); g.fill();
    grain(g, rnd, 260, 0.15);
}

// La botola aperta: un buco nero, il coperchio penzola.
function paintPitOpen(g, rnd) {
    paintFloor(g, rnd);
    g.fillStyle = '#000'; g.fillRect(18, 18, 92, 92);
    g.fillStyle = shade(96, 70, 46, 1); g.fillRect(18, 18, 92, 10);
    g.fillStyle = 'rgba(40,30,20,0.9)'; g.fillRect(18, 28, 92, 4);
}

// La linea di una trappola a parete scoperta: una fila di piastrelle incrinate segnata di rosso.
// (1.124.9) Il passaggio di una trappola a parete scoperta: il pavimento del livello (l'immagine del tema o quello disegnato)
// con sopra soltanto le righe rosse tratteggiate, come prima su quello generico.
function trapLineOverFloor(th, dress) {
    const target = textures.trapLine;
    const draw = base => {
        if (!gl || textures.trapLine !== target) return;
        const c = document.createElement('canvas'); c.width = c.height = 512;
        const g = c.getContext('2d');
        g.imageSmoothingEnabled = !!th.floorImg;
        g.drawImage(base, 0, 0, 512, 512);
        g.strokeStyle = 'rgba(210,60,40,0.85)'; g.lineWidth = 12; g.setLineDash([40, 28]);
        g.beginPath(); g.moveTo(0, 256); g.lineTo(512, 256); g.stroke(); g.beginPath(); g.moveTo(256, 0); g.lineTo(256, 512); g.stroke();
        imageIntoTexture(target, c, null);
    };
    if (th.floorImg) { const i = new Image(); i.onload = () => draw(i); i.src = assetUrl(th.floorImg); return; }
    const p = dress(th.floor || paintFloor), c = document.createElement('canvas');
    c.width = c.height = 128; p(c.getContext('2d'), rng(p.name.length * 7919));
    draw(c);
}
function paintTrapLine(g, rnd) {
    paintFloor(g, rnd);
    g.strokeStyle = 'rgba(210,60,40,0.85)'; g.lineWidth = 3; g.setLineDash([10, 7]);
    g.beginPath(); g.moveTo(0, 64); g.lineTo(128, 64); g.stroke(); g.beginPath(); g.moveTo(64, 0); g.lineTo(64, 128); g.stroke();
    g.setLineDash([]);
}

// Una bocca nel muro: il muro con una fila di fori scuri e un bordo rossastro.
function paintWallTrap(g, rnd) {
    paintWall(g, rnd);
    g.fillStyle = 'rgba(120,30,20,0.35)'; g.fillRect(14, 50, 100, 28);
    g.fillStyle = '#080505';
    for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(22 + i * 17, 64, 4.5, 0, Math.PI * 2); g.fill(); }
}

function paintTeleporter(g, rnd) {
    g.fillStyle = '#0a0618'; g.fillRect(0, 0, 128, 128);
    for (let r = 60; r > 4; r -= 7) {
        g.strokeStyle = `rgba(${120 + r},${90 + r * 2},255,${0.35 + (60 - r) / 120})`; g.lineWidth = 3;
        g.beginPath(); g.arc(64, 64, r, 0, Math.PI * 2); g.stroke();
    }
    for (let i = 0; i < 90; i++) {
        g.fillStyle = `rgba(200,220,255,${0.3 + rnd() * 0.6})`;
        g.fillRect(Math.floor(rnd() * 128), Math.floor(rnd() * 128), 2, 2);
    }
}

// ---- gli arredi (1.78.0) ----------------------------------------------------------------------------

function paintBarrel(g, rnd) {
    for (let px = 0; px < 128; px += 16) {                                  // doghe
        g.fillStyle = shade(122, 78, 42, 0.75 + rnd() * 0.35);
        g.fillRect(px, 0, 16, 128);
        g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(px, 0, 1, 128);
        for (let i = 0; i < 5; i++) {
            g.fillStyle = 'rgba(50,25,10,0.35)';
            g.fillRect(px + 3 + Math.floor(rnd() * 10), Math.floor(rnd() * 128), 1, 12 + Math.floor(rnd() * 30));
        }
    }
    for (const by of [14, 56, 104]) {                                        // cerchi di ferro
        g.fillStyle = '#34343a'; g.fillRect(0, by, 128, 9);
        g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(0, by, 128, 2);
        g.fillStyle = 'rgba(120,60,30,0.35)';                                // ruggine
        for (let i = 0; i < 8; i++) g.fillRect(Math.floor(rnd() * 128), by + 2 + Math.floor(rnd() * 6), 3, 2);
    }
    grain(g, rnd, 500, 0.12);
}

function paintBarrelTop(g, rnd) {
    g.fillStyle = '#2c2a2e'; g.fillRect(0, 0, 128, 128);                   // il cerchio di ferro sul bordo
    g.save(); g.beginPath(); g.arc(64, 64, 54, 0, Math.PI * 2); g.clip();
    for (let py = 0; py < 128; py += 18) {                                   // assi del coperchio
        g.fillStyle = shade(140, 94, 52, 0.75 + rnd() * 0.3);
        g.fillRect(0, py, 128, 18);
        g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, py, 128, 1);
    }
    g.restore();
    g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 4;
    g.beginPath(); g.arc(64, 64, 54, 0, Math.PI * 2); g.stroke();
    grain(g, rnd, 300, 0.12);
}

function paintCrate(g, rnd) {
    for (let py = 0; py < 128; py += 21) {                                   // assi orizzontali
        g.fillStyle = shade(160, 116, 66, 0.78 + rnd() * 0.3);
        g.fillRect(0, py, 128, 21);
        g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(0, py, 128, 1);
        for (let i = 0; i < 4; i++) { g.fillStyle = 'rgba(70,40,15,0.3)'; g.fillRect(Math.floor(rnd() * 128), py + 4 + Math.floor(rnd() * 14), 18 + Math.floor(rnd() * 30), 1); }
    }
    g.strokeStyle = shade(96, 64, 32, 1); g.lineWidth = 14;                  // cornice e traversa
    g.strokeRect(7, 7, 114, 114);
    g.beginPath(); g.moveTo(10, 118); g.lineTo(118, 10); g.stroke();
    g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 2; g.strokeRect(14, 14, 100, 100);
    g.fillStyle = '#2a2a2a';                                                 // chiodi
    for (const [nx, ny] of [[7, 7], [121, 7], [7, 121], [121, 121], [64, 7], [64, 121], [7, 64], [121, 64]]) g.fillRect(nx - 2, ny - 2, 4, 4);
    grain(g, rnd, 600, 0.12);
}

function paintPillar(g, rnd) {
    g.fillStyle = '#3a3530'; g.fillRect(0, 0, 128, 128);
    for (let row = 0; row < 4; row++) {                                      // rocchi di pietra
        const k = 0.8 + rnd() * 0.3;
        g.fillStyle = shade(140, 132, 120, k); g.fillRect(0, row * 32 + 1, 128, 30);
        g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(0, row * 32 + 1, 128, 3);
        g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, row * 32 + 27, 128, 3);
    }
    for (let px = 0; px < 128; px += 16) { g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(px, 0, 3, 128); }   // scanalature
    grain(g, rnd, 1200, 0.16);
}

function paintRubble(g, rnd) {
    g.fillStyle = '#4a443d'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 40; i++) {                                           // sassi e frammenti
        g.fillStyle = shade(120, 110, 98, 0.55 + rnd() * 0.6);
        const cx = rnd() * 128, cy = rnd() * 128, r = 4 + rnd() * 12;
        g.beginPath();
        for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2 + rnd() * 0.5, rr = r * (0.6 + rnd() * 0.5); g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
        g.closePath(); g.fill();
    }
    g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 1;
    for (let i = 0; i < 10; i++) { g.beginPath(); g.moveTo(rnd() * 128, rnd() * 128); g.lineTo(rnd() * 128, rnd() * 128); g.stroke(); }
    grain(g, rnd, 1400, 0.2);
}

function paintWood(g, rnd) {
    for (let py = 0; py < 128; py += 16) {
        g.fillStyle = shade(98, 62, 34, 0.75 + rnd() * 0.3);
        g.fillRect(0, py, 128, 16);
        g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, py, 128, 1);
        for (let i = 0; i < 5; i++) { g.fillStyle = 'rgba(40,20,8,0.35)'; g.fillRect(Math.floor(rnd() * 128), py + 3 + Math.floor(rnd() * 11), 20 + Math.floor(rnd() * 40), 1); }
    }
    grain(g, rnd, 500, 0.12);
}

// a terra: sfondo trasparente (si vede il pavimento)
function bone(g, x0, y0, x1, y1, w) {
    g.strokeStyle = '#d8d0bc'; g.lineWidth = w; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    g.fillStyle = '#e4dcc8';
    for (const [x, y] of [[x0, y0], [x1, y1]]) {
        const a = Math.atan2(y1 - y0, x1 - x0) + Math.PI / 2, d = w * 0.55;
        g.beginPath(); g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, w * 0.65, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.arc(x - Math.cos(a) * d, y - Math.sin(a) * d, w * 0.65, 0, Math.PI * 2); g.fill();
    }
}

function paintBones(g, rnd) {
    bone(g, 14, 26, 70, 42, 10); bone(g, 48, 100, 112, 74, 10); bone(g, 24, 70, 40, 116, 8); bone(g, 86, 14, 116, 42, 8);
    g.fillStyle = '#e8e0cc';                                                  // un teschio
    g.beginPath(); g.arc(76, 58, 19, 0, Math.PI * 2); g.fill();
    g.fillRect(66, 68, 20, 13);
    g.fillStyle = '#1a1410';
    g.beginPath(); g.arc(69, 56, 5.5, 0, Math.PI * 2); g.arc(84, 56, 5.5, 0, Math.PI * 2); g.fill();
    g.fillRect(69, 74, 3, 7); g.fillRect(75, 74, 3, 7); g.fillRect(81, 74, 3, 7);
}

function paintDebris(g, rnd) {
    for (let i = 0; i < 26; i++) {
        g.fillStyle = shade(120, 112, 100, 0.5 + rnd() * 0.6);
        const cx = 14 + rnd() * 100, cy = 14 + rnd() * 100, r = 2 + rnd() * 7;
        g.beginPath();
        for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2 + rnd(), rr = r * (0.6 + rnd() * 0.5); g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
        g.closePath(); g.fill();
    }
}

function paintPuddle(g, rnd) {
    const water = g.createRadialGradient(64, 66, 6, 64, 66, 56);              // acqua scura, piu' chiara verso il bordo
    water.addColorStop(0, 'rgba(38,58,66,0.95)'); water.addColorStop(1, 'rgba(70,92,96,0.9)');
    g.fillStyle = water;
    g.beginPath(); g.ellipse(64, 66, 52, 36, 0.3, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(36, 40, 20, 14, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(30,26,22,0.9)'; g.lineWidth = 3;                   // il bordo bagnato
    g.beginPath(); g.ellipse(64, 66, 52, 36, 0.3, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = 'rgba(170,195,205,0.95)'; g.lineWidth = 2;               // riflessi
    for (let i = 0; i < 5; i++) { const y = 46 + rnd() * 40, x = 34 + rnd() * 50; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 10 + rnd() * 16, y - 2); g.stroke(); }
}

function paintStraw(g, rnd) {
    g.lineWidth = 2; g.lineCap = 'round';
    for (let i = 0; i < 160; i++) {
        const a = rnd() * Math.PI, d = rnd() * 46, b = rnd() * Math.PI * 2;
        const cx = 64 + Math.cos(b) * d, cy = 64 + Math.sin(b) * d * 0.8, l = 8 + rnd() * 14;
        g.strokeStyle = shade(212, 178, 92, 0.6 + rnd() * 0.45);
        g.beginPath(); g.moveTo(cx - Math.cos(a) * l, cy - Math.sin(a) * l); g.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l); g.stroke();
    }
}

// ==================================================================================================
// LA CITTA' DEGLI EROI (1.124.0, fase 4): la piazza e i quartieri come livelli all'aperto (HeroCityWalk nel Core).
// I lotti sono muri per il motore: qui al loro posto si disegna la casa del tipo del proprietario (casetta, caverna,
// torre, chiesa, sotterraneo) nel suo stato (malandata, sistemata, bella): una FACCIATA intera rivolta alla via (con il
// tetto ritagliato sul cielo), i FIANCHI e il TETTO di un materiale che si ripete. Finche' non arrivano le immagini
// dell'utente (CITY_IMG) tutto e' disegnato qui. La targa col nome sta su un paletto all'angolo del lotto.
// ==================================================================================================
let cityNow = null;          // { lots, gates, fountain } del livello corrente; null = non e' la citta'
const CITY_SKY = [0.55, 0.7, 0.88];
// Le immagini definitive dell'utente, quando arrivano: 'facade_cottage_2' -> url (stessi nomi delle chiavi qui sotto)
const CITY_IMG = {};
// Le misure di ogni tipo di casa nel lotto (3x3): la facciata (larga fw, alta fh, da fu a sinistra), il corpo
// (profondo dep, muri alti wh), il tetto (alto rh sopra i muri; 0 = piatto)
const CITY_KIND = {
    Cottage:    { fu: 0,   fw: 3, fh: 2.5, dep: 2.6, wh: 1.6, rh: 0.9 },
    Chapel:     { fu: 0,   fw: 3, fh: 3.4, dep: 2.8, wh: 2.0, rh: 1.0 },
    Tower:      { fu: 0.5, fw: 2, fh: 4.6, dep: 2.0, wh: 4.4, rh: 0 },
    Cave:       { fu: 0,   fw: 3, fh: 2.2, dep: 2.6, wh: 1.8, rh: 0 },
    Undercroft: { fu: 0.5, fw: 2, fh: 1.5, dep: 1.6, wh: 1.3, rh: 0 }
};
// (1.124.1) le case fatte a RIQUADRI dell'utente (1x1: muro con la trave, finestra, porta, coppi): per tipo e stato.
// Il piano terra e' una fila di riquadri interi (finestra, porta, finestra), sopra una fascia di mezzo riquadro e il timpano.
const CITY_KITS = {
    Cottage_0: { wall: 'assets/CrawlerImages/house1_wall.webp', window: 'assets/CrawlerImages/house1_window.webp',
                 door: 'assets/CrawlerImages/house1_door.webp', roof: 'assets/CrawlerImages/house1_roof.webp', dep: 2.6, rh: 0.9 }
};
const CITY_GLOW = { cityF: 0.66, cityS: 0.5, cityR: 0.56, cityP: 0.7, cityG: 0.62, cityV: 0.8, cityW: 0.5, cityL: 0.42 };

function cityCanvasTex(w, h, paint, repeat) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    paint(c.getContext('2d'), w, h);
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const wr = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wr);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wr);
    return t;
}
// una texture della citta' (creata la prima volta che serve; se c'e' l'immagine dell'utente la sostituisce)
function cityTex(key, make) {
    if (!textures[key]) {
        textures[key] = make();
        const img = CITY_IMG[key.slice(key.indexOf(':') + 1)];
        if (img) cityLoadImage(img, key);
    }
    return key;
}

// l'immagine dell'utente nella texture (1024 px, le facciate alte e strette restano nitide); i fianchi e i tetti si ripetono
function cityLoadImage(url, key) {
    const target = textures[key], img = new Image();
    img.onload = () => {
        if (!gl || textures[key] !== target) return;
        const c = document.createElement('canvas');
        c.width = c.height = 1024;
        c.getContext('2d').drawImage(img, 0, 0, 1024, 1024);
        gl.bindTexture(gl.TEXTURE_2D, target);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
        gl.generateMipmap(gl.TEXTURE_2D);
    };
    img.src = assetUrl(url);
}

// ---- i segnaposto disegnati ----
function cPlaster(g, x, y, w, h, r, col = '#d8c9a8') {
    g.fillStyle = col; g.fillRect(x, y, w, h);
    for (let i = 0; i < w * h / 60; i++) { g.fillStyle = `rgba(${r() < .5 ? '90,70,40' : '255,250,230'},${r() * .12})`; g.fillRect(x + r() * w, y + r() * h, 2 + r() * 5, 2 + r() * 5); }
}
function cStone(g, x, y, w, h, r, base = [120, 116, 108], bh = 28) {
    g.fillStyle = '#3a3630'; g.fillRect(x, y, w, h);
    for (let row = 0; row * bh < h; row++) {
        const off = row % 2 ? 26 : 0;
        for (let bx = -52; bx < w; bx += 52) {
            const k = .75 + r() * .3; g.fillStyle = `rgb(${base[0] * k | 0},${base[1] * k | 0},${base[2] * k | 0})`;
            g.fillRect(x + bx + off + 2, y + row * bh + 2, 48, bh - 4);
        }
    }
}
function cRock(g, x, y, w, h, r) {
    g.fillStyle = '#5a5248'; g.fillRect(x, y, w, h);
    for (let i = 0; i < w * h / 900; i++) {
        const k = .6 + r() * .5; g.fillStyle = `rgb(${110 * k | 0},${100 * k | 0},${88 * k | 0})`;
        g.beginPath(); g.ellipse(x + r() * w, y + r() * h, 14 + r() * 30, 10 + r() * 22, r() * 3, 0, 7); g.fill();
    }
    g.fillStyle = 'rgba(60,90,40,.35)'; for (let i = 0; i < w / 6; i++) g.fillRect(x + r() * w, y + r() * h, 6, 3);
}
function cWindow(g, x, y, w, h, frame = '#5a3a1e', lit = 0.25) {
    g.fillStyle = frame; g.fillRect(x - 6, y - 6, w + 12, h + 12);
    g.fillStyle = '#26384a'; g.fillRect(x, y, w, h);
    g.fillStyle = `rgba(255,220,140,${lit})`; g.fillRect(x + 4, y + 4, w / 2 - 6, h / 2 - 6);
    g.fillStyle = frame; g.fillRect(x + w / 2 - 3, y, 6, h); g.fillRect(x, y + h / 2 - 3, w, 6);
}
function cDoor(g, x, y, w, h, wood = '#7a4f28') {
    g.fillStyle = '#4a2e16'; g.beginPath(); g.moveTo(x - 8, y + h); g.lineTo(x - 8, y + w / 2); g.arc(x + w / 2, y + w / 2, w / 2 + 8, Math.PI, 0); g.lineTo(x + w + 8, y + h); g.fill();
    g.fillStyle = wood; g.beginPath(); g.moveTo(x, y + h); g.lineTo(x, y + w / 2); g.arc(x + w / 2, y + w / 2, w / 2, Math.PI, 0); g.lineTo(x + w, y + h); g.fill();
    g.strokeStyle = '#4a2e16'; g.lineWidth = 3; for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(x + i * w / 4, y + 10); g.lineTo(x + i * w / 4, y + h); g.stroke(); }
    g.fillStyle = '#d8b040'; g.beginPath(); g.arc(x + w * .78, y + h * .58, 5, 0, 7); g.fill();
}
function cTiles(g, x, y, w, h, slate) {
    g.fillStyle = slate ? '#2e3238' : '#5a2418'; g.fillRect(x, y, w, h);
    for (let row = 0; row * 18 < h; row++) for (let bx = (row % 2) * -14; bx < w; bx += 28) {
        g.fillStyle = slate ? `rgb(${70 + (row * 37 + bx) % 30},${76 + (bx * 7) % 20},${86 + (row * 13) % 20})` : `rgb(${150 + (row * 37 + bx) % 40},${62 + (bx * 7) % 20},40)`;
        if (slate) g.fillRect(x + bx + 2, y + row * 18 + 2, 24, 15);
        else { g.beginPath(); g.ellipse(x + bx + 14, y + row * 18 + 12, 13, 10, 0, 0, Math.PI); g.fill(); }
    }
}
// lo stato della casa sopra il disegno: malandata = sporco, crepe e ragnatele; bella = fiori e luce calda
function cCondition(g, w, h, cond, r) {
    if (cond === 0) {
        g.fillStyle = 'rgba(40,30,20,.28)'; g.fillRect(0, 0, w, h);
        g.strokeStyle = 'rgba(20,14,8,.7)'; g.lineWidth = 3;
        for (let i = 0; i < 7; i++) { let x = r() * w, y = h * (.3 + r() * .6); g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 5; k++) { x += (r() - .5) * 60; y -= 20 + r() * 30; g.lineTo(x, y); } g.stroke(); }
        g.fillStyle = 'rgba(60,80,30,.45)'; for (let i = 0; i < 40; i++) g.fillRect(r() * w, h - r() * 90, 8 + r() * 16, 4 + r() * 10);
    } else if (cond === 2) {
        g.fillStyle = 'rgba(255,230,170,.10)'; g.fillRect(0, 0, w, h);
        for (let i = 0; i < 26; i++) {
            const x = r() * w, y = h - 10 - r() * 40;
            g.fillStyle = '#3a6a2a'; g.fillRect(x - 2, y, 4, 14);
            g.fillStyle = ['#c04060', '#e0c040', '#d070c0', '#f08040'][i % 4]; g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill();
        }
    }
}
// La facciata intera di un tipo nel suo stato: un'immagine larga fw x alta fh (256 px per casella), il cielo trasparente.
function paintFacade(kind, cond) {
    const k = CITY_KIND[kind], W = k.fw * 256, H = k.fh * 256;
    return cityCanvasTex(512, 512, (g0) => {
        g0.save(); g0.scale(512 / W, 512 / H);
        const g = g0, r = rng(kind.length * 131 + cond * 17), lit = cond === 0 ? 0.05 : cond === 2 ? 0.45 : 0.25;
        if (kind === 'Cottage') {
            const eave = H - k.wh * 256;
            g.save(); g.beginPath(); g.moveTo(0, eave); g.lineTo(W / 2, 0); g.lineTo(W, eave); g.closePath(); g.clip(); cTiles(g, 0, 0, W, eave); g.restore();
            g.fillStyle = '#d8c9a8'; g.beginPath(); g.moveTo(60, eave); g.lineTo(W / 2, 40); g.lineTo(W - 60, eave); g.fill();
            cWindow(g, W / 2 - 40, eave - 150, 80, 80, '#5a3a1e', lit);
            cPlaster(g, 0, eave, W, H - eave, r);
            g.fillStyle = '#5a3a1e'; for (const bx of [0, W / 3 - 8, 2 * W / 3 - 8, W - 16]) g.fillRect(bx, eave, 16, H - eave);
            g.fillRect(0, eave, W, 14); g.fillRect(0, eave + 190, W, 12);
            for (const [wx, wy] of [[70, 60], [W - 170, 60], [70, 250], [W - 170, 250]]) cWindow(g, wx, eave + wy, 100, 100, '#5a3a1e', lit);
            cDoor(g, W / 2 - 70, H - 250, 140, 250);
        } else if (kind === 'Chapel') {
            const eave = H - k.wh * 256, ridge = eave - k.rh * 256;
            g.save(); g.beginPath(); g.moveTo(0, eave); g.lineTo(W / 2, ridge); g.lineTo(W, eave); g.closePath(); g.clip(); cTiles(g, 0, 0, W, eave, true); g.restore();
            g.fillStyle = '#cfc6b4'; g.beginPath(); g.moveTo(50, eave); g.lineTo(W / 2, ridge + 40); g.lineTo(W - 50, eave); g.fill();
            cStone(g, W / 2 - 60, 0, 120, ridge + 60, r, [200, 194, 180]);          // il campanile sul timpano
            g.fillStyle = '#2a2420'; g.beginPath(); g.moveTo(W / 2 - 30, ridge + 40); g.lineTo(W / 2 - 30, 60); g.arc(W / 2, 60, 30, Math.PI, 0); g.lineTo(W / 2 + 30, ridge + 40); g.fill();
            g.fillStyle = '#c8a040'; g.beginPath(); g.arc(W / 2, 110, 18, 0, 7); g.fill();
            cStone(g, 0, eave, W, H - eave, r, [200, 194, 180], 32);
            g.fillStyle = '#26384a'; g.beginPath(); g.arc(W / 2, eave + 110, 60, 0, 7); g.fill();     // il rosone
            g.strokeStyle = '#8a7a5a'; g.lineWidth = 6; for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; g.beginPath(); g.moveTo(W / 2, eave + 110); g.lineTo(W / 2 + Math.cos(a) * 60, eave + 110 + Math.sin(a) * 60); g.stroke(); }
            g.fillStyle = `rgba(255,200,120,${lit})`; g.beginPath(); g.arc(W / 2, eave + 110, 52, 0, 7); g.fill();
            for (const wx of [90, W - 150]) { g.fillStyle = '#26384a'; g.beginPath(); g.moveTo(wx, eave + 360); g.lineTo(wx, eave + 220); g.arc(wx + 30, eave + 220, 30, Math.PI, 0); g.lineTo(wx + 60, eave + 360); g.fill(); }
            cDoor(g, W / 2 - 80, H - 270, 160, 270, '#6a3f22');
        } else if (kind === 'Tower') {
            cStone(g, 0, 60, W, H - 60, r, [110, 104, 128]);
            for (let bx = 0; bx < W; bx += 64) { g.fillStyle = '#6e6880'; g.fillRect(bx + 4, 0, 40, 64); }
            g.fillStyle = '#4a4460'; g.fillRect(0, 60, W, 16);
            for (const y of [180, 420, 660]) { g.fillStyle = '#20182e'; g.beginPath(); g.moveTo(W / 2 - 30, y + 110); g.lineTo(W / 2 - 30, y + 30); g.arc(W / 2, y + 30, 30, Math.PI, 0); g.lineTo(W / 2 + 30, y + 110); g.fill(); g.fillStyle = `rgba(160,120,255,${lit + .1})`; g.fillRect(W / 2 - 22, y + 30, 44, 76); }
            g.fillStyle = '#d8c060'; g.font = '40px serif'; g.textAlign = 'center'; g.fillText('\u2605', W / 2, 140);
            cDoor(g, W / 2 - 70, H - 270, 140, 270, '#4a3a60');
        } else if (kind === 'Cave') {
            g.save(); g.beginPath(); g.moveTo(0, H); g.lineTo(0, 120); g.quadraticCurveTo(W * .2, 0, W * .5, 30); g.quadraticCurveTo(W * .8, 0, W, 140); g.lineTo(W, H); g.closePath(); g.clip();
            cRock(g, 0, 0, W, H, r); g.restore();
            g.fillStyle = '#120e0a'; g.beginPath(); g.moveTo(W / 2 - 110, H); g.lineTo(W / 2 - 110, H - 200); g.quadraticCurveTo(W / 2, H - 380, W / 2 + 110, H - 200); g.lineTo(W / 2 + 110, H); g.fill();
            g.fillStyle = `rgba(255,170,80,${lit * .8})`; g.beginPath(); g.arc(W / 2, H - 120, 40, 0, 7); g.fill();
            g.fillStyle = '#6b4a2a'; g.fillRect(W / 2 - 150, H - 230, 12, 230); g.fillRect(W / 2 + 138, H - 230, 12, 230);
            g.fillStyle = '#3a6a2a'; for (let i = 0; i < 30; i++) { g.beginPath(); g.arc(r() * W, 40 + r() * 140, 12 + r() * 14, 0, 7); g.fill(); }
        } else {           // Undercroft: l'ingresso del sotterraneo, una grata ad arco in un muretto
            cStone(g, 0, 40, W, H - 40, r, [100, 98, 94], 26);
            g.fillStyle = '#5a5650'; g.fillRect(0, 20, W, 30);
            g.fillStyle = '#0c0a08'; g.beginPath(); g.moveTo(W / 2 - 100, H); g.lineTo(W / 2 - 100, H - 170); g.arc(W / 2, H - 170, 100, Math.PI, 0); g.lineTo(W / 2 + 100, H); g.fill();
            g.fillStyle = '#2a2a2a'; for (let x = W / 2 - 90; x < W / 2 + 95; x += 22) g.fillRect(x, H - 260, 6, 260);
            g.fillRect(W / 2 - 100, H - 180, 200, 8); g.fillRect(W / 2 - 100, H - 80, 200, 8);
            g.fillStyle = '#c8a040'; g.fillRect(W / 2 + 60, H - 140, 16, 20);
        }
        cCondition(g, W, H, cond, r);
        g0.restore();
    });
}
function paintSide(kind) {
    return cityCanvasTex(256, 256, (g, w, h) => {
        const r = rng(kind.length * 977);
        if (kind === 'Cottage') { cPlaster(g, 0, 0, w, h, r); g.fillStyle = '#5a3a1e'; g.fillRect(0, 0, 14, h); g.fillRect(0, 0, w, 12); g.fillRect(0, 128, w, 10); }
        else if (kind === 'Chapel') cStone(g, 0, 0, w, h, r, [200, 194, 180], 32);
        else if (kind === 'Tower') cStone(g, 0, 0, w, h, r, [110, 104, 128]);
        else if (kind === 'Cave') cRock(g, 0, 0, w, h, r);
        else cStone(g, 0, 0, w, h, r, [100, 98, 94], 26);
    }, true);
}
function paintRoof(kind) { return cityCanvasTex(256, 256, (g, w, h) => cTiles(g, 0, 0, w, h, kind === 'Chapel'), true); }
function paintCityWall(g, rnd) {          // il muro di cinta della citta' (bordo dei livelli e spazi fra i lotti)
    g.fillStyle = '#4a463e'; g.fillRect(0, 0, 128, 128);
    for (let row = 0; row < 8; row++) { const off = row % 2 ? 12 : 0; for (let bx = -24; bx < 128; bx += 24) { g.fillStyle = shade(140, 132, 118, 0.7 + rnd() * 0.3); g.fillRect(bx + off + 1, row * 16 + 1, 22, 14); } }
    g.fillStyle = 'rgba(50,90,40,.55)'; for (let i = 0; i < 60; i++) g.fillRect(rnd() * 128, rnd() * 50, 4 + rnd() * 6, 3 + rnd() * 5);
}
function paintLawn(g, w, h) { const r = rng(21); g.fillStyle = '#4a6a2c'; g.fillRect(0, 0, w, h); for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(${r() < .5 ? '30,50,10' : '140,170,70'},.5)`; g.fillRect(r() * w, r() * h, 2, 5); } }
function cityText(g, text, x, y, maxW, px, color) {
    g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
    let size = px; do { g.font = `bold ${size}px Georgia, serif`; size -= 2; } while (g.measureText(text).width > maxW && size > 10);
    g.fillText(text, x, y);
}
function paintPlate(name, mine, community) {
    return cityCanvasTex(256, 64, (g, w, h) => {
        g.fillStyle = community ? '#8a6410' : '#6b4a2a'; g.fillRect(0, 0, w, h);
        g.fillStyle = community ? '#f2c94c' : mine ? '#f0d878' : '#e8d8a8'; g.fillRect(5, 5, w - 10, h - 10);
        if (mine || community) { g.strokeStyle = community ? '#7a5208' : '#b08820'; g.lineWidth = 3; g.strokeRect(9, 9, w - 18, h - 18); }
        cityText(g, (community ? '\u2605 ' : '') + name, w / 2, h / 2 + 1, w - 24, 30, '#3a2410');   // (1.125.0) luogo della comunita': targa d'oro
    });
}
function paintVeil(label, color) {        // dietro le porte della piazza: la luce della via e il nome di dove si va
    return cityCanvasTex(256, 512, (g, w, h) => {
        const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#cfe0f0'); gr.addColorStop(1, '#f4ead0'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
        g.fillStyle = color; g.fillRect(0, 20, w, 110);
        g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(0, 126, w, 6);
        const words = label.split(' '); const mid = Math.ceil(words.length / 2);
        cityText(g, words.slice(0, mid).join(' '), w / 2, 55, w - 20, 34, '#fff');
        cityText(g, words.slice(mid).join(' '), w / 2, 100, w - 20, 34, '#fff');
    });
}

// Un sistema di riferimento del lotto: u lungo la facciata (da sinistra, guardandola dalla via), v verso l'interno, h in alto.
function cityFrame(x, y, face, n = 3) {          // n = il lato (3 per i lotti; 1 per bacheca e statua, 1.125.0)
    let o, U, D;
    if (face === 0) { o = [x + n, y]; U = [-1, 0]; D = [0, 1]; }          // facciata a nord
    else if (face === 2) { o = [x, y + n]; U = [1, 0]; D = [0, -1]; }     // a sud
    else if (face === 1) { o = [x + n, y + n]; U = [0, -1]; D = [-1, 0]; } // a est
    else { o = [x, y]; U = [0, 1]; D = [1, 0]; }                          // a ovest
    const P = (u, v, h) => [o[0] + U[0] * u + D[0] * v, h, o[1] + U[1] * u + D[1] * v];
    return { P, out: [-D[0], 0, -D[1]], U: [U[0], 0, U[1]], D: [D[0], 0, D[1]] };
}
function cTri(out, a, b, c, ua, ub, uc, n = NO_NORMAL) { vtx(out, a, ua[0], ua[1], n); vtx(out, b, ub[0], ub[1], n); vtx(out, c, uc[0], uc[1], n); }
const negV = v => [-v[0], -v[1], -v[2]];

// Le caselle coperte dai lotti e dalla fontana: per il motore sono muri, qui non si disegnano come muri.
function cityCovered() {
    const set = new Set();
    if (!cityNow) return set;
    for (const l of cityNow.lots || []) for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) set.add((l.x + dx) + ',' + (l.y + dy));
    if (cityNow.fountain) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) set.add((cityNow.fountain.x + dx) + ',' + (cityNow.fountain.y + dy));
    for (const p of cityNow.places || []) for (let dy = 0; dy < p.d; dy++) for (let dx = 0; dx < p.w; dx++) set.add((p.x + dx) + ',' + (p.y + dy));   // (1.125.0)
    return set;
}

function buildCity(g, solidAt) {
    if (!cityNow) return;
    const lawn = cityTex('cityL:lawn', () => cityCanvasTex(256, 256, paintLawn, true));
    for (const l of cityNow.lots || []) {
        // il prato del lotto
        quad(g(lawn), [l.x, 0.003, l.y + 3], [l.x + 3, 0.003, l.y + 3], [l.x + 3, 0.003, l.y], [l.x, 0.003, l.y], NO_NORMAL, 3, 3);
        const F = cityFrame(l.x, l.y, l.face), P = F.P;
        // (1.124.3, richiesta dell'utente) al primo stato (malandata) ogni tipo e' la casa di fango
        const kit = l.site && (CITY_KITS[l.site + '_' + l.cond] || (l.cond === 0 ? CITY_KITS.Cottage_0 : null));
        if (kit) { cityKitHouse(g, l, F, kit); cityPlate(g, l, F); continue; }
        const k = l.site && CITY_KIND[l.site];
        if (!k) { cityFreeLot(g, l, F); continue; }
        const fk = cityTex(`cityF:facade_${l.site.toLowerCase()}_${l.cond}`, () => paintFacade(l.site, l.cond));
        const sk = cityTex(`cityS:side_${l.site.toLowerCase()}`, () => paintSide(l.site));
        const u0 = k.fu, u1 = k.fu + k.fw, d = k.dep, h = k.wh;
        // la facciata (un filo davanti al corpo)
        quad(g(fk), P(u0, -0.01, 0), P(u1, -0.01, 0), P(u1, -0.01, k.fh), P(u0, -0.01, k.fh), F.out);
        // i fianchi e il retro
        quad(g(sk), P(u0, d, 0), P(u0, 0, 0), P(u0, 0, h), P(u0, d, h), negV(F.U), d, h);
        quad(g(sk), P(u1, 0, 0), P(u1, d, 0), P(u1, d, h), P(u1, 0, h), F.U, d, h);
        quad(g(sk), P(u1, d, 0), P(u0, d, 0), P(u0, d, h), P(u1, d, h), F.D, u1 - u0, h);
        if (k.rh > 0) {
            const rk = cityTex(`cityR:roof_${l.site.toLowerCase()}`, () => paintRoof(l.site));
            const um = (u0 + u1) / 2, top = h + k.rh, slope = Math.hypot(um - u0, k.rh);
            quad(g(rk), P(u0 - 0.08, -0.02, h - 0.05), P(u0 - 0.08, d + 0.08, h - 0.05), P(um, d + 0.08, top), P(um, -0.02, top), [0, 1, 0], d + 0.1, slope);
            quad(g(rk), P(u1 + 0.08, d + 0.08, h - 0.05), P(u1 + 0.08, -0.02, h - 0.05), P(um, -0.02, top), P(um, d + 0.08, top), [0, 1, 0], d + 0.1, slope);
            cTri(g(sk), P(u1, d, h), P(u0, d, h), P(um, d, top), [0, 0], [u1 - u0, 0], [(u1 - u0) / 2, k.rh], F.D);
        } else {
            quad(g(sk), P(u0, 0, h), P(u1, 0, h), P(u1, d, h), P(u0, d, h), [0, 1, 0], u1 - u0, d);     // il tetto piatto
        }
        cityPlate(g, l, F);
    }
    if (cityNow.fountain) {
        const f = cityNow.fountain;                      // il lastricato sotto la fontana (per il motore sono muri)
        quad(g('ground'), [f.x - 1, 0, f.y + 2], [f.x + 2, 0, f.y + 2], [f.x + 2, 0, f.y - 1], [f.x - 1, 0, f.y - 1], NO_NORMAL, 3, 3);
        // (1.124.4) la fontana dell'utente (HRPiazzaFontana): un'immagine rivolta verso chi guarda, larga quanto la vasca
        const fs = { x: f.x, y: f.y, tex: null, w: 3.1, h: 2.4, lift: 0, dx: 0, dz: 0, flash: 0, glow: 0.72 };
        loadSprite(fs, 'assets/CrawlerImages/plaza_fountain.webp');
        propSprites.push(fs);
    }
    for (const gt of cityNow.gates || []) cityGate(g, gt);
    for (const p of cityNow.places || []) cityPlace(g, p);          // (1.125.0, fase 5) i luoghi condivisi
    // (1.125.0) dietro la bacheca e la statua (una casella, non coprono tutto): le facce dei muri accanto, che il motore non
    // disegna perche' da' su una casella "muro"
    const cov = cityCovered();
    for (const p of cityNow.places || []) {
        if (p.w !== 1 || p.d !== 1) continue;
        const x = p.x, y = p.y, wl = g('outWall');
        if (solidAt(x, y - 1) && !cov.has(x + ',' + (y - 1))) quad(wl, [x, 0, y], [x + 1, 0, y], [x + 1, OUT_H, y], [x, OUT_H, y], NO_NORMAL, 1, OUT_H);
        if (solidAt(x, y + 1) && !cov.has(x + ',' + (y + 1))) quad(wl, [x + 1, 0, y + 1], [x, 0, y + 1], [x, OUT_H, y + 1], [x + 1, OUT_H, y + 1], NO_NORMAL, 1, OUT_H);
        if (solidAt(x - 1, y) && !cov.has((x - 1) + ',' + y)) quad(wl, [x, 0, y + 1], [x, 0, y], [x, OUT_H, y], [x, OUT_H, y + 1], NO_NORMAL, 1, OUT_H);
        if (solidAt(x + 1, y) && !cov.has((x + 1) + ',' + y)) quad(wl, [x + 1, 0, y], [x + 1, 0, y + 1], [x + 1, OUT_H, y + 1], [x + 1, OUT_H, y], NO_NORMAL, 1, OUT_H);
    }
}

// la targa col nome su un paletto all'angolo sinistro del lotto, verso la via
function cityPlate(g, l, F) {
    const P = F.P, pk = `cityP:plate_${l.lot}_${l.community ? 1 : 0}`;
    if (!textures[pk]) textures[pk] = paintPlate(l.owner || '', !!l.mine, !!l.community);
    const post = cityTex('cityW:post', () => cityCanvasTex(64, 64, (gg, w, hh) => { gg.fillStyle = '#5a3a1e'; gg.fillRect(0, 0, w, hh); }, true));
    quad(g(post), P(0.38, -0.12, 0), P(0.44, -0.12, 0), P(0.44, -0.12, 0.62), P(0.38, -0.12, 0.62), F.out);
    quad(g(pk), P(0.05, -0.14, 0.38), P(0.77, -0.14, 0.38), P(0.77, -0.14, 0.6), P(0.05, -0.14, 0.6), F.out);
    quad(g(pk), P(0.77, -0.1, 0.38), P(0.05, -0.1, 0.38), P(0.05, -0.1, 0.6), P(0.77, -0.1, 0.6), negV(F.out));
}

// un quadrilatero con le coordinate della texture scelte (u0,v0 in basso a sinistra, u1,v1 in alto a destra)
function quadUV(out, a, b, c, d, u0, v0, u1, v1, n = NO_NORMAL) {
    const v = [[...a, u0, v0, ...n], [...b, u1, v0, ...n], [...c, u1, v1, ...n], [...d, u0, v1, ...n]];
    for (const i of [0, 1, 2, 0, 2, 3]) out.push(...v[i]);
}
// una texture del kit: un colore finche' non arriva l'immagine
function cityKitTex(key, url) {
    if (!textures[key]) { textures[key] = cityCanvasTex(16, 16, (gg, w, h) => { gg.fillStyle = '#a8845a'; gg.fillRect(0, 0, w, h); }, true); cityLoadImage(url, key); }
    return key;
}
// (1.124.1) la casa a riquadri: fronte (finestra, porta, finestra), fianchi e retro di muro con una finestra, fascia, timpano, tetto
function cityKitHouse(g, l, F, kit) {
    const P = F.P, id = l.site.toLowerCase() + l.cond;
    const tw = cityKitTex(`cityF:kw_${id}`, kit.wall), tn = cityKitTex(`cityF:kn_${id}`, kit.window), td = cityKitTex(`cityF:kd_${id}`, kit.door);
    const tr = cityKitTex(`cityR:kr_${id}`, kit.roof);
    const d = kit.dep, H1 = 1, H2 = 1.5, top = H2 + kit.rh;
    // una parete da (ua) a (ub) lungo la linea f(u) -> punto, riquadri interi in basso e la meta' alta di un muro sopra
    const row = (pts, tiles, n) => {
        for (let i = 0; i < tiles.length; i++) {
            const [a, b] = [pts(i), pts(i + 1)];
            quadUV(g(tiles[i]), [a[0], 0, a[2]], [b[0], 0, b[2]], [b[0], H1, b[2]], [a[0], H1, a[2]], 0, 0, 1, 1, n);
            quadUV(g(tw), [a[0], H1, a[2]], [b[0], H1, b[2]], [b[0], H2, b[2]], [a[0], H2, a[2]], 0, 0.5, 1, 1, n);
        }
    };
    row(i => P(i, -0.005, 0), [tn, td, tn], F.out);                                         // la facciata
    const along = (u, v0, v1, k) => i => P(u, v0 + (v1 - v0) * i / k, 0);
    const n = Math.round(d), sideTiles = Array.from({ length: n }, (_, i) => i === Math.floor(n / 2) ? tn : tw);
    row(i => P(0, d - d * i / n, 0), sideTiles, negV(F.U));                                   // fianco sinistro
    row(i => P(3, d * i / n, 0), sideTiles, F.U);                                             // fianco destro
    row(i => P(3 - i, d, 0), [tw, tn, tw], F.D);                                              // il retro
    // i timpani (muro) e il tetto di coppi
    const um = 1.5;
    cTri(g(tw), P(0, -0.005, H2), P(3, -0.005, H2), P(um, -0.005, top), [0, 0], [3, 0], [1.5, kit.rh], F.out);
    cTri(g(tw), P(3, d, H2), P(0, d, H2), P(um, d, top), [0, 0], [3, 0], [1.5, kit.rh], F.D);
    const slope = Math.hypot(um, kit.rh);
    quad(g(tr), P(-0.1, -0.12, H2 - 0.06), P(-0.1, d + 0.1, H2 - 0.06), P(um, d + 0.1, top), P(um, -0.12, top), [0, 1, 0], d + 0.2, slope);
    quad(g(tr), P(3.1, d + 0.1, H2 - 0.06), P(3.1, -0.12, H2 - 0.06), P(um, -0.12, top), P(um, d + 0.1, top), [0, 1, 0], d + 0.2, slope);
}

// Un lotto libero: il muretto con il cancello sulla via e il cartello.
function cityFreeLot(g, l, F) {
    const P = F.P;
    const wk = cityTex('cityW:lowwall', () => cityCanvasTex(256, 64, (gg, w, h) => { cStone(gg, 0, 0, w, h, rng(31), [140, 132, 118], 21); gg.fillStyle = '#8a8478'; gg.fillRect(0, 0, w, 8); }, true));
    const gk = cityTex('cityG:gate', () => cityCanvasTex(256, 128, (gg, w, h) => { gg.fillStyle = '#222'; for (let x = 12; x < w; x += 24) { gg.fillRect(x, 14, 6, h - 14); gg.beginPath(); gg.moveTo(x - 4, 16); gg.lineTo(x + 3, 0); gg.lineTo(x + 10, 16); gg.fill(); } gg.fillRect(0, 40, w, 6); gg.fillRect(0, h - 30, w, 6); }));
    const sk = cityTex('cityP:freesign', () => cityCanvasTex(256, 128, (gg, w, h) => { gg.fillStyle = '#6b4a2a'; gg.fillRect(0, 0, w, h); gg.fillStyle = '#e8d8a8'; gg.fillRect(8, 8, w - 16, h - 16); cityText(gg, cityNow.freeText || '', w / 2, h / 2, w - 30, 30, '#3a2410'); }));
    const wall = (a, b) => { quad(g(wk), P(a, 0, 0), P(b, 0, 0), P(b, 0, 0.33), P(a, 0, 0.33), F.out, b - a, 1); quad(g(wk), P(b, 0.06, 0), P(a, 0.06, 0), P(a, 0.06, 0.33), P(b, 0.06, 0.33), negV(F.out), b - a, 1);
                                 quad(g(wk), P(a, 0, 0.33), P(b, 0, 0.33), P(b, 0.06, 0.33), P(a, 0.06, 0.33), [0, 1, 0], b - a, 0.2); };
    wall(0, 1.1); wall(1.9, 3);
    quad(g(gk), P(1.1, 0.03, 0), P(1.9, 0.03, 0), P(1.9, 0.03, 0.6), P(1.1, 0.03, 0.6), F.out);
    // il cartello su due paletti, dietro il cancello
    const post = cityTex('cityW:post', () => cityCanvasTex(64, 64, (gg, w, hh) => { gg.fillStyle = '#5a3a1e'; gg.fillRect(0, 0, w, hh); }, true));
    for (const u of [1.14, 1.82]) quad(g(post), P(u, 0.9, 0), P(u + 0.05, 0.9, 0), P(u + 0.05, 0.9, 0.5), P(u, 0.9, 0.5), F.out);
    quad(g(sk), P(1.08, 0.88, 0.3), P(1.92, 0.88, 0.3), P(1.92, 0.88, 0.72), P(1.08, 0.88, 0.72), F.out);
    quad(g(sk), P(1.92, 0.92, 0.3), P(1.08, 0.92, 0.3), P(1.08, 0.92, 0.72), P(1.92, 0.92, 0.72), negV(F.out));
}

function cityFountain(g, cx, cz) {
    const st = cityTex('cityS:fountain', () => cityCanvasTex(256, 256, (gg, w, h) => cStone(gg, 0, 0, w, h, rng(5), [176, 170, 158], 32), true));
    const wa = cityTex('cityV:water', () => cityCanvasTex(128, 128, (gg, w, h) => { const gr = gg.createRadialGradient(64, 64, 6, 64, 64, 64); gr.addColorStop(0, '#9fd0f0'); gr.addColorStop(1, '#3a78a8'); gg.fillStyle = gr; gg.fillRect(0, 0, w, h); gg.strokeStyle = 'rgba(255,255,255,.35)'; gg.lineWidth = 2; for (let r = 12; r < 64; r += 12) { gg.beginPath(); gg.arc(64, 64, r, 0, 7); gg.stroke(); } }));
    cylinder(g(st), cx, cz, [1.35, 1.35], [0, 0.42], 24, 8);          // la vasca
    cylinder(g(st), cx, cz, [1.2, 1.2], [0.2, 0.42], 24, 8);
    disc(g(st), cx, cz, 1.35, 0.42, 24);
    disc(g(wa), cx, cz, 1.2, 0.36, 24);                              // l'acqua (sopra il bordo della vasca interna)
    cylinder(g(st), cx, cz, [0.2, 0.16, 0.16], [0.36, 0.9, 1.3], 12, 2);   // la colonna
    cylinder(g(st), cx, cz, [0.16, 0.5, 0.52], [1.3, 1.42, 1.48], 16, 3);  // la coppa
    disc(g(wa), cx, cz, 0.46, 1.46, 16);
}

// Le porte della piazza (e quella del quartiere verso la piazza): un arco sul bordo interno della casella della porta e,
// in fondo alla casella, il velo di luce con il nome di dove si va (o la grata del cantiere).
function cityGate(g, gt) {
    const x = gt.x, y = gt.y;
    let a, b, n, fa, fb;          // a,b = il bordo interno (sinistra, destra guardando fuori); fa,fb = il bordo esterno
    if (gt.out === 0) { a = [x, y + 1]; b = [x + 1, y + 1]; fa = [x, y]; fb = [x + 1, y]; n = [0, 0, 1]; }
    else if (gt.out === 2) { a = [x + 1, y]; b = [x, y]; fa = [x + 1, y + 1]; fb = [x, y + 1]; n = [0, 0, -1]; }
    else if (gt.out === 1) { a = [x, y]; b = [x, y + 1]; fa = [x + 1, y]; fb = [x + 1, y + 1]; n = [-1, 0, 0]; }
    else { a = [x + 1, y + 1]; b = [x + 1, y]; fa = [x, y + 1]; fb = [x, y]; n = [1, 0, 0]; }
    const L = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    const V = (p, h) => [p[0], h, p[1]];
    const st = cityTex('cityS:arch', () => cityCanvasTex(256, 256, (gg, w, h) => cStone(gg, 0, 0, w, h, rng(8), [150, 142, 128], 28), true));
    // i due pilastri e l'architrave
    for (const [t0, t1] of [[0, 0.14], [0.86, 1]]) {
        const p0 = L(a, b, t0), p1 = L(a, b, t1);
        quad(g(st), V(p0, 0), V(p1, 0), V(p1, 2.0), V(p0, 2.0), n, 0.15, 2);
    }
    quad(g(st), V(a, 1.55), V(b, 1.55), V(b, 2.0), V(a, 2.0), n, 1, 0.45);
    const key = `cityV:veil_${gt.district}_${gt.closed ? 1 : 0}`;
    if (!textures[key]) textures[key] = paintVeil(gt.label || '', gt.closed ? '#6d6d6d' : (gt.color || '#7a5a20'));
    quad(g(key), V(fa, 0), V(fb, 0), V(fb, 2.0), V(fa, 2.0), n);
}

// ==================================================================================================
// (1.125.0, fase 5) I LUOGHI CONDIVISI: la Taverna e il Mercato della piazza e le sale di gilda dei quartieri (edifici
// 3x3 con la facciata e l'insegna), la bacheca delle classifiche e la statua degli eroi (una casella). Texture semplici
// disegnate qui finche' non arrivano le immagini dell'utente (CITY_IMG: 'place_tavern', 'place_market', 'place_guild_N').
// ==================================================================================================
const PLACE_KIND = {
    tavern: { fh: 3.0, dep: 2.7, wh: 2.0, rh: 0.95, side: 'Cottage', roof: 'Cottage' },
    market: { fh: 2.5, dep: 2.4, wh: 1.9, rh: 0.6, side: 'Chapel', roof: 'Cottage' },
    guild:  { fh: 3.6, dep: 2.8, wh: 2.5, rh: 1.05, side: 'Chapel', roof: 'Chapel' }
};
function cityPlace(g, p) {
    // il lastricato sotto (per il motore sono muri)
    quad(g('ground'), [p.x, 0, p.y + p.d], [p.x + p.w, 0, p.y + p.d], [p.x + p.w, 0, p.y], [p.x, 0, p.y], NO_NORMAL, p.w, p.d);
    if (p.kind === 'board') return cityBoard(g, p);
    if (p.kind === 'statue') return cityStatue(g, p);
    const k = PLACE_KIND[p.kind]; if (!k) return;
    const F = cityFrame(p.x, p.y, p.face), P = F.P;
    const fk = cityTex(`cityF:place_${p.kind}${p.kind === 'guild' ? '_' + p.district : ''}`, () => paintPlaceFacade(p, k));
    const sk = cityTex(`cityS:side_${k.side.toLowerCase()}`, () => paintSide(k.side));
    const rk = cityTex(`cityR:roof_${k.roof.toLowerCase()}`, () => paintRoof(k.roof));
    const d = k.dep, h = k.wh;
    quad(g(fk), P(0, -0.01, 0), P(3, -0.01, 0), P(3, -0.01, k.fh), P(0, -0.01, k.fh), F.out);
    quad(g(sk), P(0, d, 0), P(0, 0, 0), P(0, 0, h), P(0, d, h), negV(F.U), d, h);
    quad(g(sk), P(3, 0, 0), P(3, d, 0), P(3, d, h), P(3, 0, h), F.U, d, h);
    quad(g(sk), P(3, d, 0), P(0, d, 0), P(0, d, h), P(3, d, h), F.D, 3, h);
    const um = 1.5, top = h + k.rh, slope = Math.hypot(um, k.rh);
    quad(g(rk), P(-0.08, -0.02, h - 0.05), P(-0.08, d + 0.08, h - 0.05), P(um, d + 0.08, top), P(um, -0.02, top), [0, 1, 0], d + 0.1, slope);
    quad(g(rk), P(3.08, d + 0.08, h - 0.05), P(3.08, -0.02, h - 0.05), P(um, -0.02, top), P(um, d + 0.08, top), [0, 1, 0], d + 0.1, slope);
    cTri(g(sk), P(3, d, h), P(0, d, h), P(um, d, top), [0, 0], [3, 0], [1.5, k.rh], F.D);
}

// la facciata intera (larga 3 caselle, alta fh): il tetto ritagliato sul cielo, l'insegna con il nome
function paintPlaceFacade(p, k) {
    const W = 3 * 256, H = k.fh * 256, eave = H - k.wh * 256;
    return cityCanvasTex(512, 512, (g0) => {
        g0.save(); g0.scale(512 / W, 512 / H);
        const g = g0, r = rng(p.kind.length * 71 + (p.district + 2) * 13);
        const gable = (slate) => { g.save(); g.beginPath(); g.moveTo(0, eave); g.lineTo(W / 2, 0); g.lineTo(W, eave); g.closePath(); g.clip(); cTiles(g, 0, 0, W, eave, slate); g.restore(); };
        const sign = (x, y, w, h, bg, fg) => { g.fillStyle = '#4a2e16'; g.fillRect(x - 6, y - 6, w + 12, h + 12); g.fillStyle = bg; g.fillRect(x, y, w, h); cityText(g, p.sign || '', x + w / 2, y + h / 2 + 2, w - 24, h * 0.62, fg); };
        if (p.kind === 'tavern') {
            gable(false);
            g.fillStyle = '#d8c9a8'; g.beginPath(); g.moveTo(70, eave); g.lineTo(W / 2, 50); g.lineTo(W - 70, eave); g.fill();
            cWindow(g, W / 2 - 45, eave - 160, 90, 90, '#5a3a1e', 0.5);
            cPlaster(g, 0, eave, W, H - eave, r, '#e0d0a8');
            g.fillStyle = '#5a3a1e'; for (const bx of [0, W / 3 - 8, 2 * W / 3 - 8, W - 16]) g.fillRect(bx, eave, 16, H - eave);
            g.fillRect(0, eave, W, 14);
            for (const wx of [60, W - 180]) cWindow(g, wx, eave + 150, 120, 110, '#5a3a1e', 0.55);
            cDoor(g, W / 2 - 75, H - 260, 150, 260, '#6a3f22');
            sign(W / 2 - 170, eave + 26, 340, 92, '#e8d8a8', '#5a2410');
            g.fillStyle = '#c08a30'; g.beginPath(); g.ellipse(W / 2 + 200, H - 210, 28, 36, 0, 0, 7); g.fill();     // la lanterna
            g.fillStyle = 'rgba(255,220,140,.6)'; g.beginPath(); g.arc(W / 2 + 200, H - 210, 18, 0, 7); g.fill();
        } else if (p.kind === 'market') {
            cStone(g, 0, eave, W, H - eave, r, [196, 176, 140], 30);
            // il tendone a strisce sotto il tetto
            g.save(); g.beginPath(); g.moveTo(0, eave); g.lineTo(W / 2, 0); g.lineTo(W, eave); g.closePath(); g.clip(); cTiles(g, 0, 0, W, eave); g.restore();
            for (let i = 0; i < 12; i++) { g.fillStyle = i % 2 ? '#f2ead8' : '#b8322a'; g.beginPath(); g.moveTo(i * W / 12, eave); g.lineTo((i + 1) * W / 12, eave); g.lineTo((i + 1) * W / 12, eave + 70); g.arc((i + 0.5) * W / 12, eave + 70, W / 24, 0, Math.PI); g.fill(); }
            // tre arcate aperte con le merci
            for (let a = 0; a < 3; a++) {
                const ax = 30 + a * (W - 60) / 3, aw = (W - 60) / 3 - 30, top = eave + 140;
                g.fillStyle = '#2a1e14'; g.beginPath(); g.moveTo(ax, H); g.lineTo(ax, top + aw / 2); g.arc(ax + aw / 2, top + aw / 2, aw / 2, Math.PI, 0); g.lineTo(ax + aw, H); g.fill();
                g.fillStyle = '#8a5a2a'; g.fillRect(ax + 10, H - 70, aw - 20, 70);                                       // il banco
                const goods = ['#d84a2a', '#e8b030', '#6aa040', '#a05ac0'];
                for (let i = 0; i < 6; i++) { g.fillStyle = goods[(a + i) % 4]; g.beginPath(); g.arc(ax + 26 + i * (aw - 40) / 5, H - 80, 14, 0, 7); g.fill(); }
            }
            sign(W / 2 - 160, eave + 76, 320, 66, '#e8d8a8', '#3a2410');
        } else {         // la sala di gilda: pietra, il portale, lo stendardo del colore del quartiere
            gable(true);
            g.fillStyle = '#cfc6b4'; g.beginPath(); g.moveTo(60, eave); g.lineTo(W / 2, 60); g.lineTo(W - 60, eave); g.fill();
            cStone(g, 0, eave, W, H - eave, r, [186, 180, 168], 32);
            for (const cx of [50, W - 90]) { g.fillStyle = '#e4ddcc'; g.fillRect(cx, eave + 10, 40, H - eave - 10); }          // le colonne
            const col = p.color || '#7a5a20';
            for (const bx of [130, W - 230]) {                                                                        // gli stendardi
                g.fillStyle = col; g.beginPath(); g.moveTo(bx, eave + 40); g.lineTo(bx + 100, eave + 40); g.lineTo(bx + 100, eave + 330); g.lineTo(bx + 50, eave + 290); g.lineTo(bx, eave + 330); g.fill();
                g.fillStyle = 'rgba(255,230,150,.85)'; g.beginPath(); g.arc(bx + 50, eave + 150, 26, 0, 7); g.fill();
            }
            g.fillStyle = col; g.beginPath(); g.arc(W / 2, eave - 150, 56, 0, 7); g.fill();                              // il rosone del colore della gilda
            g.strokeStyle = '#8a7a5a'; g.lineWidth = 6; g.beginPath(); g.arc(W / 2, eave - 150, 56, 0, 7); g.stroke();
            cDoor(g, W / 2 - 95, H - 330, 190, 330, '#5a3820');
            sign(W / 2 - 190, eave + 30, 380, 86, '#f2ead8', '#2a1a0a');
        }
        g0.restore();
    });
}

// la bacheca: due pali, la tavola con i fogli e il tettuccio, rivolta verso chi arriva
function cityBoard(g, p) {
    const F = cityFrame(p.x, p.y, p.face, 1), P = F.P;
    const post = cityTex('cityW:post', () => cityCanvasTex(64, 64, (gg, w, hh) => { gg.fillStyle = '#5a3a1e'; gg.fillRect(0, 0, w, hh); }, true));
    const bk = cityTex('cityP:board', () => cityCanvasTex(512, 384, (gg, w, h) => {
        gg.fillStyle = '#5a3a1e'; gg.fillRect(0, 0, w, h); gg.fillStyle = '#7a5230'; gg.fillRect(14, 14, w - 28, h - 28);
        const rr = rng(77);
        for (let i = 0; i < 7; i++) {                         // i fogli inchiodati, un po' storti
            const x = 30 + (i % 4) * 118 + rr() * 10, y = 90 + Math.floor(i / 4) * 140 + rr() * 10;
            gg.save(); gg.translate(x + 50, y + 60); gg.rotate((rr() - .5) * .16); gg.fillStyle = '#efe4c4'; gg.fillRect(-50, -60, 100, 120);
            gg.fillStyle = 'rgba(60,40,20,.55)'; for (let l = 0; l < 7; l++) gg.fillRect(-38, -44 + l * 14, 60 + rr() * 16, 4);
            gg.fillStyle = '#8a1a10'; gg.beginPath(); gg.arc(0, -52, 5, 0, 7); gg.fill(); gg.restore();
        }
        gg.fillStyle = '#e8d8a8'; gg.fillRect(110, 22, w - 220, 54); cityText(gg, p.sign || '', w / 2, 50, w - 250, 36, '#3a2410');
    }));
    for (const u of [0.1, 0.84]) quad(g(post), P(u, 0.4, 0), P(u + 0.06, 0.4, 0), P(u + 0.06, 0.4, 1.75), P(u, 0.4, 1.75), F.out);
    quad(g(bk), P(0.04, 0.36, 0.62), P(0.96, 0.36, 0.62), P(0.96, 0.36, 1.6), P(0.04, 0.36, 1.6), F.out);
    quad(g(post), P(0.96, 0.44, 0.62), P(0.04, 0.44, 0.62), P(0.04, 0.44, 1.6), P(0.96, 0.44, 1.6), negV(F.out));
    const rk = cityTex('cityR:roof_cottage', () => paintRoof('Cottage'));
    quad(g(rk), P(-0.02, 0.18, 1.72), P(1.02, 0.18, 1.72), P(1.02, 0.5, 1.86), P(-0.02, 0.5, 1.86), [0, 1, 0], 1, 0.4);
    quad(g(rk), P(1.02, 0.66, 1.72), P(-0.02, 0.66, 1.72), P(-0.02, 0.5, 1.86), P(1.02, 0.5, 1.86), [0, 1, 0], 1, 0.4);
}

// la statua: il piedistallo di pietra con la targa e l'eroe di bronzo (un'immagine rivolta verso chi guarda)
function cityStatue(g, p) {
    const st = cityTex('cityS:arch', () => cityCanvasTex(256, 256, (gg, w, h) => cStone(gg, 0, 0, w, h, rng(8), [150, 142, 128], 28), true));
    const cx = p.x + 0.5, cz = p.y + 0.5;
    box(g(st), cx, cz, 0.42, 0.42, 0, 0.18, 0, 1);
    box(g(st), cx, cz, 0.32, 0.32, 0.18, 0.95, 0, 1);
    box(g(st), cx, cz, 0.38, 0.38, 0.95, 1.05, 0, 1);
    const F = cityFrame(p.x, p.y, p.face, 1), P = F.P;
    const pk = cityTex('cityP:statueplate', () => cityCanvasTex(256, 96, (gg, w, h) => { gg.fillStyle = '#8a6a2a'; gg.fillRect(0, 0, w, h); gg.fillStyle = '#d8b860'; gg.fillRect(6, 6, w - 12, h - 12); cityText(gg, p.sign || '', w / 2, h / 2 + 2, w - 30, 40, '#3a2410'); }));
    quad(g(pk), P(0.26, 0.17, 0.45), P(0.74, 0.17, 0.45), P(0.74, 0.17, 0.72), P(0.26, 0.17, 0.72), F.out);
    if (!cityStatueUrl) cityStatueUrl = paintStatueFigure();
    const fs = { x: p.x, y: p.y, tex: null, w: 0.9, h: 1.6, lift: 1.05, dx: 0, dz: 0, flash: 0, glow: 0.62 };
    loadSprite(fs, cityStatueUrl);
    propSprites.push(fs);
}
let cityStatueUrl = null;
// l'eroe di bronzo: una sagoma disegnata (spada alzata, scudo, mantello), finche' non c'e' l'immagine dell'utente
function paintStatueFigure() {
    const c = document.createElement('canvas'); c.width = 256; c.height = 448;
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(40, 0, 220, 0); gr.addColorStop(0, '#3e5a48'); gr.addColorStop(0.5, '#7a9a7a'); gr.addColorStop(1, '#2e4636');
    g.fillStyle = gr; g.strokeStyle = '#1e2e24'; g.lineWidth = 4;
    const shape = (f) => { g.beginPath(); f(); g.fill(); g.stroke(); };
    shape(() => { g.moveTo(80, 170); g.lineTo(176, 170); g.lineTo(200, 440); g.lineTo(56, 440); g.closePath(); });          // il mantello
    shape(() => { g.moveTo(96, 160); g.lineTo(160, 160); g.lineTo(168, 300); g.lineTo(88, 300); g.closePath(); });          // il corpo
    shape(() => { g.rect(92, 300, 30, 140); }); shape(() => { g.rect(134, 300, 30, 140); });                               // le gambe
    shape(() => { g.arc(128, 128, 30, 0, 7); });                                                                            // la testa
    shape(() => { g.moveTo(160, 175); g.lineTo(200, 120); g.lineTo(212, 128); g.lineTo(172, 190); g.closePath(); });       // il braccio alzato
    shape(() => { g.moveTo(203, 124); g.lineTo(226, 10); g.lineTo(236, 12); g.lineTo(213, 126); g.closePath(); });         // la spada
    shape(() => { g.rect(194, 118, 30, 10); });
    shape(() => { g.ellipse(84, 230, 34, 46, 0, 0, 7); });                                                                  // lo scudo
    g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(104, 170, 10, 120);
    return c.toDataURL('image/png');
}
