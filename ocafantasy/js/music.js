// ========================================================================================
// LA SPIRALE — LA MUSICA (1.72.0)
//
// Solo il suono: quale brano deve suonare lo decide la pagina (Spirale.razor) e lo chiede con track(url).
// Due lettori <audio> in loop: il brano nuovo entra in dissolvenza mentre il vecchio sfuma. Gli effetti
// (sfx) suonano sopra la musica. I browser non fanno partire l'audio prima di un gesto dell'utente: in quel
// caso si riprova al primo clic o tasto.
// ========================================================================================

let a = null, b = null, cur = null, want = null, vol = 0.5, on = true, armed = false;

function player() {
    const x = new Audio();
    x.loop = true; x.preload = 'auto'; x.volume = 0;
    return x;
}

export function init(volume, enabled) {
    vol = clamp(volume); on = !!enabled;
    if (!a) { a = player(); b = player(); cur = a; }
    if (!armed) {
        armed = true;
        const go = () => apply();
        window.addEventListener('pointerdown', go, true);
        window.addEventListener('keydown', go, true);
    }
}

// Il brano che deve suonare adesso (null = silenzio).
export function track(url) { want = url || null; apply(); }

export function setVolume(v) { vol = clamp(v); if (on && cur && !cur.paused) fadeTo(cur, vol, null, 6); }

export function setOn(enabled) { on = !!enabled; apply(); }

// Un effetto sopra la musica; ms = dopo quanto sfuma (0 = fino alla fine).
export function sfx(url, ms) {
    if (!on || !url) return;
    const x = new Audio(new URL(url, document.baseURI).href);
    x.volume = vol;
    x.play().catch(() => { });
    if (ms > 0) setTimeout(() => fadeTo(x, 0, () => x.pause()), ms);
}

export function dispose() {
    for (const x of [a, b]) if (x) { clearInterval(x._f); x.pause(); }
    want = null;
}

function apply() {
    if (!cur) return;
    const target = on && want ? new URL(want, document.baseURI).href : null;
    if (target && cur.src === target) {
        if (cur.paused) cur.play().catch(() => { });
        fadeTo(cur, vol);
        return;
    }
    const old = cur;
    if (!old.paused) fadeTo(old, 0, () => old.pause());
    if (!target) return;
    const next = old === a ? b : a;
    clearInterval(next._f);
    next.src = target; next.volume = 0;
    next.play().then(() => fadeTo(next, vol)).catch(() => { });     // senza un gesto: riprova al primo clic
    cur = next;
}

// Porta il volume a v in circa un secondo (steps passi da 50 ms), poi chiama done.
function fadeTo(x, v, done, steps = 20) {
    clearInterval(x._f);
    const from = x.volume, d = (v - from) / steps;
    if (Math.abs(d) < 1e-4) { x.volume = clamp(v); if (done) done(); return; }
    let i = 0;
    x._f = setInterval(() => {
        i++;
        x.volume = clamp(i >= steps ? v : from + d * i);
        if (i >= steps) { clearInterval(x._f); if (done) done(); }
    }, 50);
}

function clamp(v) { return Math.max(0, Math.min(1, Number(v) || 0)); }
