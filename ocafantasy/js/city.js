// La citta' degli eroi (1.121.0): zoom e trascinamento della mappa dall'alto (CityMap.razor).
// Rotella = zoom dove sta il puntatore, trascinare = spostarsi, due dita = zoom, doppio clic = tutta la citta'.
// Il <g class="gg-city-pan"> lo muove solo questo file (Blazor non ne tocca il transform). Dopo un trascinamento il
// clic che segue non sceglie il lotto sotto il dito.
window.ggCity = (function () {
    function st(svg) { return svg.__city || (svg.__city = { z: 1, tx: 0, ty: 0, pts: new Map(), moved: 0, pinch: 0 }); }
    function apply(svg) {
        const s = st(svg), g = svg.querySelector('.gg-city-pan');
        if (g) g.setAttribute('transform', `translate(${s.tx} ${s.ty}) scale(${s.z})`);
    }
    function toSvg(svg, cx, cy) {
        const m = svg.getScreenCTM(); if (!m) return { x: 0, y: 0 };
        const p = new DOMPoint(cx, cy).matrixTransform(m.inverse());
        return { x: p.x, y: p.y };
    }
    function zoomAt(svg, k, px, py) {
        const s = st(svg), z = Math.min(12, Math.max(0.7, s.z * k)); k = z / s.z;
        s.tx = px - (px - s.tx) * k; s.ty = py - (py - s.ty) * k; s.z = z; apply(svg);
    }
    function attach(svg) {
        if (!svg || svg.__cityOn) return; svg.__cityOn = true;
        const s = st(svg);
        svg.addEventListener('wheel', e => {
            e.preventDefault();
            const p = toSvg(svg, e.clientX, e.clientY);
            zoomAt(svg, e.deltaY < 0 ? 1.18 : 1 / 1.18, p.x, p.y);
        }, { passive: false });
        svg.addEventListener('pointerdown', e => {
            s.pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); s.moved = 0;
            if (s.pts.size === 2) { const [a, b] = [...s.pts.values()]; s.pinch = Math.hypot(a.x - b.x, a.y - b.y); }
        });
        svg.addEventListener('pointermove', e => {
            const old = s.pts.get(e.pointerId); if (!old) return;
            const now = { x: e.clientX, y: e.clientY };
            if (s.pts.size === 1) {
                const a = toSvg(svg, old.x, old.y), b = toSvg(svg, now.x, now.y);
                s.tx += b.x - a.x; s.ty += b.y - a.y; apply(svg);
            } else if (s.pts.size === 2) {
                s.pts.set(e.pointerId, now);
                const [a, b] = [...s.pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
                if (s.pinch > 0) { const c = toSvg(svg, (a.x + b.x) / 2, (a.y + b.y) / 2); zoomAt(svg, d / s.pinch, c.x, c.y); }
                s.pinch = d;
            }
            s.moved += Math.abs(now.x - old.x) + Math.abs(now.y - old.y);
            s.pts.set(e.pointerId, now);
            if (s.moved > 6) svg.setPointerCapture?.(e.pointerId);
        });
        const up = e => { s.pts.delete(e.pointerId); if (s.pts.size < 2) s.pinch = 0; };
        svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
        svg.addEventListener('click', e => { if (s.moved > 6) { e.stopPropagation(); e.preventDefault(); s.moved = 0; } }, true);
        svg.addEventListener('dblclick', e => { e.preventDefault(); reset(svg); });
        svg.style.touchAction = 'none';
    }
    function reset(svg) { const s = st(svg); s.z = 1; s.tx = 0; s.ty = 0; apply(svg); }
    function zoom(svg, k) {
        if (!svg) return; if (k === 0) { reset(svg); return; }
        const r = svg.getBoundingClientRect(), p = toSvg(svg, r.left + r.width / 2, r.top + r.height / 2);
        zoomAt(svg, k, p.x, p.y);
    }
    function focus(svg, x, y, z) { if (!svg) return; const s = st(svg); s.z = z; s.tx = -x * z; s.ty = -y * z; apply(svg); }
    return { attach, zoom, focus };
})();
