// La Spirale, Fase E (1.90.0): copiare il codice del dungeon e scaricarlo come file .ocad.
// Solo disegno e appunti: le regole (codice, firma, controlli) stanno nel Core.
window.ggShare = {
    async copy(text) {
        try { await navigator.clipboard.writeText(text); return true; } catch { }
        // di riserva (appunti moderni negati): un testo nascosto selezionato e il vecchio "copia"
        const t = document.createElement("textarea");
        t.value = text; t.setAttribute("readonly", ""); t.style.position = "fixed"; t.style.opacity = "0";
        document.body.appendChild(t); t.select();
        let ok = false;
        try { ok = document.execCommand("copy"); } catch { }
        t.remove();
        return ok;
    },
    download(name, text) {
        const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
        const a = document.createElement("a");
        a.href = url; a.download = name;
        document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
    }
};
