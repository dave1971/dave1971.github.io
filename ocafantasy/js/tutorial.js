// OcaFantasy — il TUTORIAL guidato (1.83.0).
// Per chi comincia: dalla schermata iniziale al primo dungeon della Spirale. A ogni passo tutto si sfuma
// tranne cio' che va usato (un "foro" nella sfumatura), con un breve commento; si passa al passo dopo
// premendo davvero quel tasto (oppure "Avanti" nei passi che spiegano soltanto).
// E' solo una guida sopra la pagina: non tocca le regole ne' i salvataggi del gioco. Gli elementi da
// illuminare portano l'attributo data-tut="..." nelle pagine Razor. Stato in localStorage "gg.tutorial":
// { step, done }. Attivo da solo per chi non ha ancora una squadra (gg.roster); 🎓 in alto lo ricomincia.
(function () {
    'use strict';
    const KEY = 'gg.tutorial';
    const T = (it, en, es) => ({ it, en, es });

    // I passi. sel: cosa illuminare (uno o piu' data-tut, il foro li comprende tutti); go: 'next' (pulsante
    // Avanti) o il data-tut da premere; touch: si puo' usare cio' che e' illuminato (scrivere, scegliere);
    // skip: se c'e' questo e manca sel, il passo e' gia' fatto (es. la compagnia esiste gia').
    const STEPS = [
        { title: T('Benvenuto in OcaFantasy!', 'Welcome to OcaFantasy!', '¡Bienvenido a OcaFantasy!'),
          text: T("Un gioco dell'oca fantasy: eroi, mostri, trappole e tesori. Questa breve guida ti accompagna dalla creazione dell'eroe al primo dungeon della Spirale: a ogni passo si illumina solo ciò che devi usare.",
                  'A fantasy game of the goose: heroes, monsters, traps and treasure. This short guide takes you from creating your hero to the first dungeon of the Spiral: at each step only what you need to use lights up.',
                  'Un juego de la oca fantástico: héroes, monstruos, trampas y tesoros. Esta breve guía te acompaña desde la creación del héroe hasta la primera mazmorra de la Espiral: en cada paso solo se ilumina lo que debes usar.'),
          go: 'next' },
        { sel: ['title-new'], go: 'title-new', skip: ['setup-hero', 'city-party'],
          title: T('Nuova partita', 'New game', 'Nueva partida'),
          text: T('Da qui si comincia una nuova partita; sotto ci sono i salvataggi, del tabellone e della Spirale.',
                  'A new game starts here; below are the saved games, for the board and for the Spiral.',
                  'Aquí empieza una nueva partida; debajo están las partidas guardadas, del tablero y de la Espiral.') },
        { sel: ['new-board'], go: 'new-board', skip: ['setup-hero', 'city-party'],
          title: T('Tabellone o Spirale', 'Board or Spiral', 'Tablero o Espiral'),
          text: T('Si può giocare al tabellone (il gioco dell\'oca con la città) o scendere subito nella Spirale. Per la guida scegli il tabellone: dalla città si scende anche nella Spirale.',
                  'You can play the board (the game of the goose with the city) or go straight down the Spiral. For this guide choose the board: from the city you can go down the Spiral too.',
                  'Se puede jugar al tablero (el juego de la oca con la ciudad) o bajar directamente a la Espiral. Para la guía elige el tablero: desde la ciudad también se baja a la Espiral.') },
        { sel: ['setup-hero'], touch: true, go: 'next', skip: 'city-party',
          title: T('Il tuo eroe', 'Your hero', 'Tu héroe'),
          text: T('Scrivi un nome (o tieni quello proposto) e scegli la classe: Guerriero, Mago, Chierico, Ladro o Ranger. Poi premi Avanti.',
                  'Type a name (or keep the suggested one) and choose the class: Warrior, Wizard, Cleric, Rogue or Ranger. Then press Next.',
                  'Escribe un nombre (o deja el propuesto) y elige la clase: Guerrero, Mago, Clérigo, Pícaro o Explorador. Luego pulsa Siguiente.') },
        { sel: ['setup-more'], touch: true, go: 'next', skip: 'city-party',
          title: T('La squadra', 'The party', 'El grupo'),
          text: T('Con + eroe la squadra arriva fino a 4 eroi, ognuno con nome e classe. Per cominciare ne basta uno.',
                  'With + hero the party grows up to 4 heroes, each with a name and a class. One is enough to start.',
                  'Con + héroe el grupo llega hasta 4 héroes, cada uno con nombre y clase. Para empezar basta uno.') },
        { sel: ['setup-go'], go: 'setup-go', skip: 'city-party',
          title: T('In città', 'To the city', 'A la ciudad'),
          text: T('Quando sei pronto, porta la squadra in città.', 'When you are ready, take the party to the city.', 'Cuando estés listo, lleva el grupo a la ciudad.') },
        { sel: ['city-party'], go: 'next',
          title: T('La squadra in città', 'The party in the city', 'El grupo en la ciudad'),
          text: T("Ogni scheda mostra livello, oro, salute, forza ed esperienza dell'eroe. Un clic su un eroe apre il suo inventario.",
                  "Each card shows the hero's level, gold, health, strength and experience. Clicking a hero opens their inventory.",
                  'Cada ficha muestra nivel, oro, salud, fuerza y experiencia del héroe. Un clic en un héroe abre su inventario.') },
        { sel: ['city-quests'], go: 'next',
          title: T('La bacheca', 'The quest board', 'El tablón'),
          text: T("Le missioni della bacheca si giocano sul tabellone: il gioco dell'oca classico, a turni, con i dadi.",
                  'The quests on the board are played on the game board: the classic game of the goose, in turns, with dice.',
                  'Las misiones del tablón se juegan en el tablero: el juego de la oca clásico, por turnos, con dados.') },
        { sel: ['city-spiral'], go: 'city-spiral',
          title: T('La Spirale', 'The Spiral', 'La Espiral'),
          text: T('Oggi però scendiamo nella Spirale, il dungeon in prima persona sotto la città. Entra!',
                  'Today, though, we go down the Spiral, the first-person dungeon beneath the city. Go in!',
                  'Pero hoy bajamos a la Espiral, la mazmorra en primera persona bajo la ciudad. ¡Entra!') },
        { sel: ['spi-cands', 'spi-found'], touch: true, go: 'spi-found', skip: ['spi-hero', 'crawl-view'],
          title: T('La compagnia', 'The company', 'La compañía'),
          text: T("Scegli chi scende con un clic sui ritratti: l'ordine è la formazione (1-2 in prima fila, 3-4 dietro). Poi fonda la compagnia.",
                  'Choose who goes down by clicking the portraits: the order is the formation (1-2 in the front row, 3-4 behind). Then found the company.',
                  'Elige quién baja con un clic en los retratos: el orden es la formación (1-2 en primera fila, 3-4 detrás). Luego funda la compañía.') },
        { sel: ['spi-hero'], go: 'next', skip: 'crawl-view',
          title: T("La scheda dell'eroe", "The hero's card", 'La ficha del héroe'),
          text: T('Punti vita, esperienza (il nuovo livello si prende riposando in Taverna) e abilità. 🎒 Inventario per armi e oggetti, 🌟 Abilità per spendere i punti guadagnati.',
                  'Hit points, experience (the new level is taken by resting at the Tavern) and skills. 🎒 Inventory for weapons and items, 🌟 Skills to spend the points you earn.',
                  'Puntos de vida, experiencia (el nuevo nivel se toma descansando en la Taberna) y habilidades. 🎒 Inventario para armas y objetos, 🌟 Habilidades para gastar los puntos ganados.') },
        { sel: ['spi-acts'], go: 'next', skip: 'crawl-view',
          title: T('La città della Spirale', 'The Spiral city', 'La ciudad de la Espiral'),
          text: T("💰 è la borsa comune. In Taverna l'ostessa vi fa riposare o vi presenta nuovi compagni; al Mercato si compra e si vende; qui si salva e si carica.",
                  '💰 is the shared purse. At the Tavern the hostess lets you rest or introduces new companions; at the Market you buy and sell; here you save and load.',
                  '💰 es la bolsa común. En la Taberna la posadera os deja descansar u os presenta nuevos compañeros; en el Mercado se compra y se vende; aquí se guarda y se carga.') },
        { sel: ['gear'], go: 'next', skip: 'crawl-view',
          title: T("L'ingranaggio", 'The gear', 'El engranaje'),
          text: T('⚙️ in alto raccoglie il resto: 🎯 la strategia (cosa fa ogni eroe quando comincia un combattimento), gioca insieme, la musica, la vetrina, importa un dungeon, la lingua, l\'account e questa guida.',
                  '⚙️ at the top holds the rest: 🎯 strategy (what each hero does when a fight starts), play together, music, the showcase, import a dungeon, the language, your account and this guide.',
                  '⚙️ arriba reúne el resto: 🎯 la estrategia (qué hace cada héroe al empezar un combate), jugar juntos, la música, el escaparate, importar una mazmorra, el idioma, la cuenta y esta guía.') },
        { sel: ['spi-chapter'], go: 'spi-descend', skip: 'crawl-view',
          title: T('Il primo capitolo', 'The first chapter', 'El primer capítulo'),
          text: T('Ogni capitolo ha un obiettivo e una ricompensa. Il primo vi aspetta nelle cantine sotto la Taverna: scendete!',
                  'Each chapter has a goal and a reward. The first one awaits you in the cellars under the Tavern: go down!',
                  'Cada capítulo tiene un objetivo y una recompensa. El primero os espera en las bodegas bajo la Taberna: ¡bajad!') },
        { sel: ['crawl-view'], go: 'next',
          title: T('Nel dungeon', 'In the dungeon', 'En la mazmorra'),
          text: T('La vista in prima persona. W o ↑ avanza, S o ↓ indietreggia, A e D di lato, Q ed E (o ← →) per girarsi. Spazio usa ciò che hai davanti (porte, leve, mostri), G raccoglie.',
                  'The first-person view. W or ↑ moves forward, S or ↓ back, A and D sideways, Q and E (or ← →) turn. Space uses what is in front of you (doors, levers, monsters), G picks up.',
                  'La vista en primera persona. W o ↑ avanza, S o ↓ retrocede, A y D de lado, Q y E (o ← →) para girar. Espacio usa lo que tienes delante (puertas, palancas, monstruos), G recoge.') },
        { sel: ['crawl-pad', 'crawl-use'], go: 'next',
          title: T('I comandi', 'The controls', 'Los controles'),
          text: T('Gli stessi comandi anche con il mouse: girare, avanzare, spostarsi di lato, usare e aspettare.',
                  'The same controls with the mouse too: turn, move, step sideways, use and wait.',
                  'Los mismos controles también con el ratón: girar, avanzar, moverse de lado, usar y esperar.') },
        { sel: ['crawl-party'], go: 'next',
          title: T('La formazione', 'The formation', 'La formación'),
          text: T('Davanti si combatte corpo a corpo, dietro con armi a distanza e magie. Clic su un eroe per la sua scheda (oggetti ed effetti attivi); ⇄ o trascinarlo per spostarlo.',
                  'The front row fights in melee, the back row with ranged weapons and spells. Click a hero for their sheet (items and active effects); ⇄ or drag to move them.',
                  'Delante se combate cuerpo a cuerpo, detrás con armas a distancia y magia. Clic en un héroe para su ficha (objetos y efectos activos); ⇄ o arrastrarlo para moverlo.') },
        { sel: ['crawl-map'], go: 'next',
          title: T('La mappa', 'The map', 'El mapa'),
          text: T('Si disegna da sola mentre esplori: porte, leve, scale e i mostri che avete visto.',
                  'It draws itself as you explore: doors, levers, stairs and the monsters you have seen.',
                  'Se dibuja sola mientras exploras: puertas, palancas, escaleras y los monstruos que habéis visto.') },
        { title: T('Buona avventura!', 'Good luck!', '¡Buena aventura!'),
          text: T('La guida è finita. Puoi rivederla quando vuoi con 🎓 in alto.', 'The guide is over. You can see it again any time with 🎓 at the top.', 'La guía ha terminado. Puedes volver a verla cuando quieras con 🎓 arriba.'),
          go: 'next', last: true }
    ];

    const UI = {
        next: T('Avanti', 'Next', 'Siguiente'), end: T('Fine', 'Finish', 'Fin'),
        skip: T('Salta la guida', 'Skip the guide', 'Saltar la guía'),
        wait: T('Guida in pausa: torna dove eri per continuare.', 'Guide paused: go back where you were to continue.', 'Guía en pausa: vuelve donde estabas para continuar.'),
        press: T('👉 Premi il tasto illuminato', '👉 Press the highlighted button', '👉 Pulsa el botón iluminado')
    };

    function lang() {
        const l = localStorage.getItem('gg.lang');
        return l === 'Italian' ? 'it' : l === 'Spanish' ? 'es' : 'en';
    }
    const tr = o => o[lang()] || o.en;

    function load() {
        try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s) return s; } catch (e) { }
        // nessuno stato: la guida parte da sola solo per chi comincia (nessuna squadra salvata)
        const fresh = !localStorage.getItem('gg.roster') && !localStorage.getItem('gg.spirale.company');
        const s = fresh ? { step: 0, done: false } : { step: 0, done: true };
        save(s);
        return s;
    }
    function save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { } }

    let state = null, root, shade, frame, bubble, pill, blockers = [], shownStep = -1, scrolledStep = -1, missingSince = 0;

    function build() {
        root = document.createElement('div');
        root.className = 'gg-tut';
        root.innerHTML = '<div class="gg-tut-shade"></div><div class="gg-tut-frame"></div><div class="gg-tut-bubble" role="dialog" aria-live="polite"></div>';
        for (let i = 0; i < 5; i++) { const b = document.createElement('div'); b.className = 'gg-tut-block'; root.appendChild(b); blockers.push(b); }
        shade = root.querySelector('.gg-tut-shade');
        frame = root.querySelector('.gg-tut-frame');
        bubble = root.querySelector('.gg-tut-bubble');
        pill = document.createElement('div');
        pill.className = 'gg-tut-pill';
        document.body.appendChild(root);
        document.body.appendChild(pill);
        bubble.addEventListener('click', onBubble);
        pill.addEventListener('click', onBubble);
        // si avanza quando si preme davvero il tasto illuminato (il clic arriva prima alla pagina, poi si va avanti)
        document.addEventListener('click', e => {
            const st = current();
            if (!st || st.go === 'next' || !e.target || !e.target.closest) return;
            const hit = e.target.closest('[data-tut="' + st.go + '"]');
            if (hit && !hit.disabled) setTimeout(advance, 60);
        }, true);
    }

    function current() { return state && !state.done ? STEPS[state.step] : null; }

    function advance() {
        if (!state || state.done) return;
        if (state.step >= STEPS.length - 1) { state.done = true; }
        else { state.step++; }
        save(state);
        shownStep = -1;
        tick();
    }

    function finish() { if (!state) return; state.done = true; save(state); tick(); }

    function onBubble(e) {
        const a = e.target.closest && e.target.closest('[data-act]');
        if (!a) return;
        e.preventDefault(); e.stopPropagation();
        if (a.dataset.act === 'next') advance();
        else if (a.dataset.act === 'skip') finish();
    }

    // cio' che e' illuminato: l'unione dei riquadri degli elementi visibili del passo
    function targetRect(st) {
        let box = null, found = 0;
        for (const id of st.sel) {
            const el = document.querySelector('[data-tut="' + id + '"]');
            if (!el) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) continue;
            found++;
            box = box ? { l: Math.min(box.l, r.left), t: Math.min(box.t, r.top), r: Math.max(box.r, r.right), b: Math.max(box.b, r.bottom) }
                      : { l: r.left, t: r.top, r: r.right, b: r.bottom };
        }
        return found ? box : null;
    }

    function setBlock(b, l, t, w, h) {
        b.style.left = l + 'px'; b.style.top = t + 'px';
        b.style.width = Math.max(0, w) + 'px'; b.style.height = Math.max(0, h) + 'px';
        b.style.display = w > 0 && h > 0 ? 'block' : 'none';
    }

    function renderBubble(st) {
        const n = STEPS.length;
        const goBtn = st.go === 'next'
            ? '<button class="gg-btn gg-btn-main" data-act="next">' + tr(st.last ? UI.end : UI.next) + ' →</button>'
            : '<span class="gg-tut-press">' + tr(UI.press) + '</span>';
        bubble.innerHTML = '<div class="gg-tut-head"><b>' + tr(st.title) + '</b><small>' + (state.step + 1) + ' / ' + n + '</small></div>'
            + '<p>' + tr(st.text) + '</p>'
            + '<div class="gg-tut-acts">' + (st.last ? '' : '<button class="gg-tut-skip" data-act="skip">' + tr(UI.skip) + '</button>') + goBtn + '</div>';
    }

    function hideAll() {
        root.classList.remove('on');
        root.setAttribute('aria-hidden', 'true');
        pill.classList.remove('on');
        document.body.classList.remove('gg-tut-active');
    }

    function tick() {
        if (!root) return;
        const st = current();
        if (!st) { hideAll(); shownStep = -1; return; }
        if (!document.querySelector('.gg')) { hideAll(); return; }     // l'app sta ancora caricando
        const W = window.innerWidth, H = window.innerHeight, pad = 8;
        let box = null;
        if (st.sel) {
            box = targetRect(st);
            if (!box && st.skip && [].concat(st.skip).some(id => document.querySelector('[data-tut="' + id + '"]'))) { advance(); return; }
            if (!box) {
                // il tasto non c'e' (altra pagina, finestra aperta...): niente sfumatura, solo un promemoria
                if (!missingSince) missingSince = Date.now();
                root.classList.remove('on');
                root.setAttribute('aria-hidden', 'true');
                document.body.classList.remove('gg-tut-active');
                if (Date.now() - missingSince > 1200) {
                    pill.innerHTML = '🎓 <b>' + tr(st.title) + '</b> · ' + tr(UI.wait) + ' <button class="gg-tut-skip" data-act="skip">' + tr(UI.skip) + '</button>';
                    pill.classList.add('on');
                }
                return;
            }
        }
        missingSince = 0;
        pill.classList.remove('on');
        if (shownStep !== state.step) { renderBubble(st); shownStep = state.step; }
        if (lang() !== bubble.dataset.lang) { renderBubble(st); bubble.dataset.lang = lang(); }
        root.classList.add('on');
        root.removeAttribute('aria-hidden');
        document.body.classList.add('gg-tut-active');

        if (!box) {
            // passo senza tasto: tutto sfumato e il fumetto al centro
            frame.style.display = 'none';
            shade.style.display = 'block';
            setBlock(blockers[0], 0, 0, W, H);
            for (let i = 1; i < 5; i++) setBlock(blockers[i], 0, 0, 0, 0);
            bubble.style.left = Math.max(10, (W - bubble.offsetWidth) / 2) + 'px';
            bubble.style.top = Math.max(10, (H - bubble.offsetHeight) / 2) + 'px';
            return;
        }
        if (scrolledStep !== state.step) {
            scrolledStep = state.step;
            const el = document.querySelector('[data-tut="' + st.sel[0] + '"]');
            if (el && (box.t < 0 || box.b > H)) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
        }
        const l = Math.max(0, box.l - pad), t = Math.max(0, box.t - pad), r = Math.min(W, box.r + pad), b = Math.min(H, box.b + pad);
        shade.style.display = 'none';
        frame.style.display = 'block';
        frame.style.left = l + 'px'; frame.style.top = t + 'px';
        frame.style.width = (r - l) + 'px'; frame.style.height = (b - t) + 'px';
        // quattro "muri" trasparenti attorno al foro: fuori non si clicca; il quinto copre il foro nei passi da guardare
        setBlock(blockers[0], 0, 0, W, t);
        setBlock(blockers[1], 0, b, W, H - b);
        setBlock(blockers[2], 0, t, l, b - t);
        setBlock(blockers[3], r, t, W - r, b - t);
        if (st.go === 'next' && !st.touch) setBlock(blockers[4], l, t, r - l, b - t); else setBlock(blockers[4], 0, 0, 0, 0);
        // il fumetto: sotto il foro se c'e' posto, altrimenti sopra, altrimenti in basso sopra la scena
        const bw = bubble.offsetWidth, bh = bubble.offsetHeight, gap = 14;
        let top;
        if (b + gap + bh <= H - 6) top = b + gap;
        else if (t - gap - bh >= 6) top = t - gap - bh;
        else top = H - bh - 12;
        let left = (l + r) / 2 - bw / 2;
        left = Math.max(10, Math.min(W - bw - 10, left));
        bubble.style.left = left + 'px';
        bubble.style.top = top + 'px';
    }

    window.ggTutorial = {
        restart: function () {
            state = { step: 0, done: false };
            save(state);
            shownStep = -1; scrolledStep = -1;
            const home = document.baseURI || '/';
            if (location.href.split('#')[0] !== home) location.href = home; else tick();
        },
        stop: finish
    };

    function start() {
        state = load();
        build();
        setInterval(tick, 150);
        window.addEventListener('resize', tick);
        window.addEventListener('scroll', tick, true);
        tick();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
