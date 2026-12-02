/* FilmonMex · catálogo personal
 * Lee data/catalog.json (y data/synopses.json en segundo plano) y lo pinta.
 */
(() => {
  "use strict";
  const IMG = "https://image.tmdb.org/t/p/";
  const PAGE = 90;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

  const regionName = (() => { try { const d = new Intl.DisplayNames(["es"], { type: "region" }); return c => { try { return d.of(c) || c; } catch { return c; } }; } catch { return c => c; } })();
  const langName = (() => { try { const d = new Intl.DisplayNames(["es"], { type: "language" }); return c => { try { const n = d.of(c); return n ? n[0].toUpperCase() + n.slice(1) : c; } catch { return c; } }; } catch { return c => c; } })();

  // almacenamiento local (puede fallar en modo privado)
  const store = {
    get(k, def) { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } }
  };
  let myList = new Set(store.get("fmx.list", []));
  let myProvs = new Set(store.get("fmx.provs", []));

  // Búsqueda directa en cada plataforma cuando hay un patrón fiable;
  // si no, se usa la ficha de TMDB (que enlaza a la plataforma vía JustWatch).
  const SEARCH = [
    [/netflix/i, q => `https://www.netflix.com/search?q=${q}`],
    [/amazon prime video|prime video/i, q => `https://www.primevideo.com/search?phrase=${q}`],
    [/apple tv/i, q => `https://tv.apple.com/mx/search?term=${q}`],
    [/youtube/i, q => `https://www.youtube.com/results?search_query=${q}`],
    [/google play/i, q => `https://play.google.com/store/search?q=${q}&c=movies`],
    [/mubi/i, q => `https://mubi.com/es/search/films?query=${q}`],
  ];

  let DATA = null, ITEMS = [], SYN = {}, view = "all", shown = 0, current = [];
  const st = { es: "", q: "", type: "", avail: "", genre: "", country: "", lang: "", decade: "", sort: "pop", provs: new Set() };

  // ---------- carga ----------
  fetch("data/catalog.json", { cache: "no-cache" })
    .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(init)
    .catch(() => { $("#count").innerHTML = "No hay datos todavía. Ejecuta el workflow <b>Actualizar catálogo</b> en GitHub Actions (ver README)."; });

  function init(data) {
    DATA = data;
    ITEMS = data.items.map(it => ({
      ...it,
      _s: norm([it.t, it.te, it.o, ...(it.d || [])].join(" | ")),
      _mx: Object.values(it.mx || {}).flat()
    }));
    const d = new Date(data.generated);
    $("#updated").textContent = `Datos actualizados el ${d.toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" })} · ${ITEMS.length.toLocaleString("es-MX")} títulos`;
    buildFilters();
    readHash();
    syncControls();
    run();
    fetch("data/synopses.json").then(r => r.json()).then(s => { SYN = s; }).catch(() => { });
    updateListCount();
  }

  function buildFilters() {
    const count = (arr) => arr.reduce((m, k) => (m[k] = (m[k] || 0) + 1, m), {});
    const fill = (sel, entries) => { for (const [v, label] of entries) sel.insertAdjacentHTML("beforeend", `<option value="${esc(v)}">${esc(label)}</option>`); };

    const g = count(ITEMS.flatMap(i => i.g || []));
    fill($("#fGenre"), Object.keys(g).filter(k => DATA.genres[k]).sort((a, b) => DATA.genres[a].localeCompare(DATA.genres[b], "es")).map(k => [k, `${DATA.genres[k]} (${g[k]})`]));

    const c = count(ITEMS.flatMap(i => i.c || []));
    fill($("#fCountry"), Object.keys(c).map(k => [k, regionName(k), c[k]]).sort((a, b) => a[1].localeCompare(b[1], "es")).map(([k, n, x]) => [k, `${n} (${x})`]));

    const l = count(ITEMS.map(i => i.l).filter(Boolean));
    fill($("#fLang"), Object.keys(l).filter(k => l[k] > 2).map(k => [k, langName(k), l[k]]).sort((a, b) => b[2] - a[2]).map(([k, n, x]) => [k, `${n} (${x})`]));

    const dec = count(ITEMS.filter(i => i.y).map(i => Math.floor(i.y / 10) * 10));
    fill($("#fDecade"), Object.keys(dec).sort((a, b) => b - a).map(k => [k, `Años ${k} (${dec[k]})`]));

    // chips de plataformas mexicanas, ordenadas por nº de títulos de suscripción/gratis
    const pc = count(ITEMS.flatMap(i => [...(i.mx.s || []), ...(i.mx.f || []), ...(i.mx.a || [])]));
    const allMx = count(ITEMS.flatMap(i => i._mx));
    const ids = Object.keys(allMx).sort((a, b) => (pc[b] || 0) - (pc[a] || 0) || allMx[b] - allMx[a]);
    $("#fProv").innerHTML = ids.filter(id => pc[id]).map((id, i) => {
      const p = DATA.providers[id] || { n: id };
      return `<button class="chip${i >= 14 ? " extra" : ""}" data-id="${id}">${p.l ? `<img src="${IMG}w92${p.l}" alt="">` : ""}${esc(p.n)} <span class="n">${pc[id]}</span></button>`;
    }).join("") + (ids.filter(id => pc[id]).length > 14 ? `<button class="chip toggle" id="moreProv">+ ${ids.filter(id => pc[id]).length - 14} más</button>` : "");

    $("#myProvs").innerHTML = ids.map(id => {
      const p = DATA.providers[id] || { n: id };
      return `<label><input type="checkbox" value="${id}" ${myProvs.has(id) ? "checked" : ""}>${p.l ? `<img src="${IMG}w92${p.l}" alt="">` : ""}${esc(p.n)}</label>`;
    }).join("");
  }

  // ---------- filtrado ----------
  function matches(it) {
    if (view === "list" && !myList.has(it.k)) return false;
    if (view === "new" && !it.fs) return false;
    if (view === "es" && !(it.c || []).includes("ES")) return false;
    if (view === "es" && st.es === "solo" && (it.c || []).length > 1) return false;
    if (view === "es" && st.es === "co" && (it.c || []).length < 2) return false;
    if (st.type && it.k[0] !== st.type) return false;
    if (st.q && !st.q.split(/\s+/).every(w => it._s.includes(w))) return false;
    if (st.genre && !(it.g || []).includes(+st.genre)) return false;
    if (st.country && !(it.c || []).includes(st.country)) return false;
    if (st.lang && it.l !== st.lang) return false;
    if (st.decade && !(it.y >= +st.decade && it.y < +st.decade + 10)) return false;
    const mx = it.mx || {};
    switch (st.avail) {
      case "any": if (!it._mx.length) return false; break;
      case "s": if (!mx.s) return false; break;
      case "f": if (!mx.f && !mx.a) return false; break;
      case "rb": if (!mx.r && !mx.b) return false; break;
      case "none": if (it._mx.length) return false; break;
      case "mine": if (!it._mx.some(p => myProvs.has(p))) return false; break;
    }
    if (st.provs.size && !it._mx.some(p => st.provs.has(p))) return false;
    return true;
  }

  const SORTS = {
    pop: (a, b) => b.pop - a.pop,
    new: (a, b) => (b.fs || "").localeCompare(a.fs || "") || b.pop - a.pop,
    yd: (a, b) => (b.y || 0) - (a.y || 0),
    ya: (a, b) => (a.y || 9999) - (b.y || 9999),
    az: (a, b) => a.t.localeCompare(b.t, "es"),
    vote: (a, b) => (b.n >= 30) - (a.n >= 30) || b.v - a.v
  };

  function run() {
    const sort = view === "new" && st.sort === "pop" ? "new" : st.sort;
    current = ITEMS.filter(matches).sort(SORTS[sort]);
    $("#grid").innerHTML = "";
    shown = 0;
    more();
    const n = current.length.toLocaleString("es-MX");
    $("#count").textContent = current.length
      ? `${n} título${current.length === 1 ? "" : "s"}`
      : "";
    if (!current.length) $("#grid").innerHTML = `<p class="empty">${view === "list" ? "Tu lista está vacía. Usa ♥ en cualquier título." : view === "new" ? "Aún no hay novedades: aparecerán a partir de la segunda actualización." : "Nada coincide con esos filtros."}</p>`;
    writeHash();
  }

  function more() {
    const frag = document.createDocumentFragment();
    for (const it of current.slice(shown, shown + PAGE)) frag.appendChild(card(it));
    $("#grid").appendChild(frag);
    shown += PAGE;
  }
  new IntersectionObserver(e => { if (e[0].isIntersecting && shown < current.length) more(); }, { rootMargin: "800px" }).observe($("#sentinel"));

  function badges(it) {
    const mx = it.mx || {};
    const subs = [...new Set([...(mx.s || []), ...(mx.f || []), ...(mx.a || [])])];
    subs.sort((a, b) => myProvs.has(b) - myProvs.has(a));
    if (subs.length) {
      const imgs = subs.slice(0, 4).map(id => { const p = DATA.providers[id]; return p?.l ? `<img src="${IMG}w92${p.l}" alt="${esc(p.n)}" title="${esc(p.n)}">` : ""; }).join("");
      return `<div class="badge">${imgs}${subs.length > 4 ? `<span class="more">+${subs.length - 4}</span>` : ""}</div>`;
    }
    if (mx.r || mx.b) return `<span class="tag pay">Renta / compra</span>`;
    return `<span class="tag none">No está en MX</span>`;
  }

  function card(it) {
    const el = document.createElement("article");
    el.className = "card";
    el.dataset.k = it.k;
    const meta = [it.k[0] === "t" ? "Serie" : null, it.y, it.d?.[0]].filter(Boolean).join(" · ");
    el.innerHTML = `
      <div class="poster">
        ${it.p ? `<img class="p" loading="lazy" src="${IMG}w342${it.p}" alt="">` : `<div class="noimg">${esc(it.t)}</div>`}
        ${badges(it)}
        ${it.fs && view !== "new" && isRecent(it.fs) ? `<span class="newdot">NUEVO</span>` : ""}
        <button class="heart ${myList.has(it.k) ? "on" : ""}" title="Mi lista">${myList.has(it.k) ? "♥" : "♡"}</button>
      </div>
      <h3>${esc(it.t)}</h3>
      <div class="meta">${esc(meta)}</div>`;
    return el;
  }
  const isRecent = fs => (Date.now() - new Date(fs).getTime()) < 30 * 864e5;

  // ---------- ficha ----------
  function provLinks(ids, it) {
    return `<div class="provs">${ids.map(id => {
      const p = DATA.providers[id] || { n: id };
      const s = SEARCH.find(([re]) => re.test(p.n));
      const href = s ? s[1](encodeURIComponent(it.t)) : tmdbWatch(it);
      return `<a class="prov ${myProvs.has(id) ? "mine" : ""}" href="${href}" target="_blank" rel="noopener">${p.l ? `<img src="${IMG}w92${p.l}" alt="">` : ""}${esc(p.n)}</a>`;
    }).join("")}</div>`;
  }
  const tmdbType = it => it.k[0] === "m" ? "movie" : "tv";
  const tmdbId = it => it.k.slice(1);
  const tmdbWatch = it => `https://www.themoviedb.org/${tmdbType(it)}/${tmdbId(it)}/watch?locale=${DATA.target_region}`;

  function openDetail(k) {
    const it = ITEMS.find(i => i.k === k);
    if (!it) return;
    const mx = it.mx || {};
    const g = (it.g || []).map(x => DATA.genres[x]).filter(Boolean).join(", ");
    const facts = [
      it.k[0] === "t" ? "Serie" : "Película",
      it.y,
      it.r ? (it.k[0] === "m" ? `${it.r} min` : `${it.r} temporada${it.r > 1 ? "s" : ""}`) : null,
      (it.c || []).map(regionName).join(" / "),
      it.l ? langName(it.l) : null
    ].filter(Boolean).join(" · ");
    const groups = [["s", "Por suscripción"], ["f", "Gratis"], ["a", "Gratis con anuncios"], ["r", "Renta"], ["b", "Compra digital"]];
    const where = groups.filter(([key]) => mx[key]).map(([key, label]) => `<h4>${label}</h4>${provLinks(mx[key], it)}`).join("");
    const q = encodeURIComponent(it.te || it.t);
    $("#detail").innerHTML = `
      <div class="hero" style="${it.b ? `background-image:url('${IMG}w1280${it.b}')` : ""}"></div>
      <div class="dbody">
        <div class="pp">${it.p ? `<img src="${IMG}w500${it.p}" alt="">` : `<div class="noimg">${esc(it.t)}</div>`}</div>
        <div>
          <h2>${esc(it.t)}</h2>
          ${it.te || it.o ? `<p class="alt">${it.te ? `En España: <i>${esc(it.te)}</i>` : ""}${it.te && it.o ? " · " : ""}${it.o ? `Original: <i>${esc(it.o)}</i>` : ""}</p>` : ""}
          <p class="facts">${esc(facts)}${it.d?.length ? `<br>${it.k[0] === "m" ? "Dirección" : "Creación"}: ${esc(it.d.join(", "))}` : ""}${g ? `<br>${esc(g)}` : ""}${it.n >= 10 ? `<br>TMDB ${it.v}/10 (${it.n} votos)` : ""}</p>
          <p class="syn">${esc(SYN[it.k] || "")}</p>
          <div class="where">
            ${where || `<h4>En México</h4><div class="nomx">Según JustWatch, este título no está en ninguna plataforma mexicana ahora mismo.</div>`}
          </div>
          <div class="links">
            <a class="main" href="${tmdbWatch(it)}" target="_blank" rel="noopener">Dónde verlo en México ↗</a>
            <a href="https://www.justwatch.com/mx/buscar?q=${encodeURIComponent(it.t)}" target="_blank" rel="noopener">JustWatch MX</a>
            <a href="https://www.google.com/search?q=site%3Afilmin.es+%22${q}%22" target="_blank" rel="noopener">Ficha en Filmin ES</a>
            ${it.k[0] === "m" ? `<a href="https://letterboxd.com/tmdb/${tmdbId(it)}/" target="_blank" rel="noopener">Letterboxd</a>` : ""}
            ${it.imdb ? `<a href="https://www.imdb.com/title/${it.imdb}/" target="_blank" rel="noopener">IMDb</a>` : ""}
            <button id="dHeart">${myList.has(it.k) ? "♥ En mi lista" : "♡ Añadir a mi lista"}</button>
          </div>
        </div>
      </div>`;
    $("#dHeart").onclick = () => { toggleList(it.k); $("#dHeart").textContent = myList.has(it.k) ? "♥ En mi lista" : "♡ Añadir a mi lista"; };
    $("#modal").showModal();
    $("#modal").scrollTop = 0;
  }

  function toggleList(k) {
    myList.has(k) ? myList.delete(k) : myList.add(k);
    store.set("fmx.list", [...myList]);
    const h = $(`.card[data-k="${k}"] .heart`);
    if (h) { h.classList.toggle("on", myList.has(k)); h.textContent = myList.has(k) ? "♥" : "♡"; }
    updateListCount();
    if (view === "list") run();
  }
  const updateListCount = () => { $("#listCount").textContent = myList.size || ""; };

  // ---------- URL (para guardar búsquedas en favoritos) ----------
  function writeHash() {
    const p = new URLSearchParams();
    if (view !== "all") p.set("v", view);
    for (const k of ["q", "type", "avail", "genre", "country", "lang", "decade", "es"]) if (st[k]) p.set(k, st[k]);
    if (st.sort !== "pop") p.set("sort", st.sort);
    if (st.provs.size) p.set("provs", [...st.provs].join(","));
    history.replaceState(null, "", p.toString() ? "#" + p : location.pathname);
  }
  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    view = p.get("v") || "all";
    for (const k of ["q", "type", "avail", "genre", "country", "lang", "decade", "es"]) st[k] = p.get(k) || "";
    st.sort = p.get("sort") || "pop";
    st.provs = new Set((p.get("provs") || "").split(",").filter(Boolean));
  }
  function syncControls() {
    $("#q").value = st.q;
    $$("#fType button").forEach(b => b.classList.toggle("on", b.dataset.v === st.type));
    $("#fAvail").value = st.avail; $("#fGenre").value = st.genre; $("#fCountry").value = st.country;
    $("#fLang").value = st.lang; $("#fDecade").value = st.decade; $("#fSort").value = st.sort;
    $$("#fProv .chip").forEach(c => c.classList.toggle("on", st.provs.has(c.dataset.id)));
    $$("#tabs [data-view]").forEach(b => b.classList.toggle("on", b.dataset.view === view));
    $("#fEs").hidden = view !== "es";
    $$("#fEs button").forEach(b => b.classList.toggle("on", b.dataset.v === st.es));
  }

  // ---------- eventos ----------
  let t;
  $("#q").addEventListener("input", e => { clearTimeout(t); t = setTimeout(() => { st.q = norm(e.target.value.trim()); run(); }, 180); });
  $("#fEs").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; st.es = b.dataset.v; syncControls(); run(); });
  $("#fType").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; st.type = b.dataset.v; syncControls(); run(); });
  for (const [id, key] of [["fAvail", "avail"], ["fGenre", "genre"], ["fCountry", "country"], ["fLang", "lang"], ["fDecade", "decade"], ["fSort", "sort"]])
    $("#" + id).addEventListener("change", e => {
      st[key] = e.target.value;
      if (key === "avail" && st.avail === "mine" && !myProvs.size) $("#settings").showModal();
      run();
    });
  $("#fProv").addEventListener("click", e => {
    if (e.target.closest("#moreProv")) { const open = $("#fProv").classList.toggle("open"); $("#moreProv").textContent = open ? "− menos" : `+ ${$$("#fProv .extra").length} más`; return; }
    const c = e.target.closest(".chip"); if (!c) return;
    st.provs.has(c.dataset.id) ? st.provs.delete(c.dataset.id) : st.provs.add(c.dataset.id);
    c.classList.toggle("on"); run();
  });
  $("#reset").addEventListener("click", () => {
    Object.assign(st, { es: "", q: "", type: "", avail: "", genre: "", country: "", lang: "", decade: "", sort: "pop", provs: new Set() });
    syncControls(); run();
  });
  $("#tabs").addEventListener("click", e => {
    const b = e.target.closest("[data-view]"); if (!b) return;
    view = b.dataset.view; syncControls(); run(); window.scrollTo({ top: 0 });
  });
  $("#grid").addEventListener("click", e => {
    const c = e.target.closest(".card"); if (!c) return;
    if (e.target.closest(".heart")) { e.stopPropagation(); toggleList(c.dataset.k); return; }
    openDetail(c.dataset.k);
  });
  $("#closeModal").onclick = () => $("#modal").close();
  $("#modal").addEventListener("click", e => { if (e.target.id === "modal") $("#modal").close(); });
  $("#openSettings").onclick = () => $("#settings").showModal();
  $("#closeSettings").onclick = () => $("#settings").close();
  $("#settings").addEventListener("click", e => { if (e.target.id === "settings") $("#settings").close(); });
  $("#myProvs").addEventListener("change", e => {
    e.target.checked ? myProvs.add(e.target.value) : myProvs.delete(e.target.value);
    store.set("fmx.provs", [...myProvs]);
    run();
  });
})();
