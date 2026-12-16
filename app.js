/* Trips: a small personal trip planner that uses Gaode (AMap) maps.
   All data lives in this phone's browser storage (localStorage). Use Settings > Export to back up. */
(function () {
  'use strict';
  const STORE_KEY = 'trips.v1';
  const DAY_COLORS = ['#e4572e', '#2e86de', '#17a589', '#8e44ad', '#f39c12', '#d35400', '#16a085', '#c0392b', '#2c3e50', '#27ae60'];
  const IDEAS = 'ideas';

  // ---------- state ----------
  let state = load();
  let currentTripId = null;
  let currentTab = 'all';       // 'all' | 'ideas' | day id
  let map, tileLayer, overlayLayer, markersLayer, meMarker;
  const markerById = {};

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY));
      if (s && Array.isArray(s.trips)) { s.settings = Object.assign(defaultSettings(), s.settings); return s; }
    } catch (e) { /* fall through */ }
    return { trips: [], settings: defaultSettings() };
  }
  function defaultSettings() { return { amapKey: '', layer: 'zh' }; }
  function save() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const trip = () => state.trips.find((t) => t.id === currentTripId);

  // ---------- dates ----------
  function parseDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  function fmtDate(s, opts) { return s ? parseDate(s).toLocaleDateString(undefined, opts || { weekday: 'short', month: 'short', day: 'numeric' }) : ''; }
  function addDays(s, n) { const d = parseDate(s); d.setDate(d.getDate() + n); return ymd(d); }
  function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  // Rebuild the day list from start/end, keeping places on days that still exist.
  function syncDays(t) {
    const old = t.days || [];
    const days = [];
    if (t.start && t.end && t.end >= t.start) {
      const n = Math.min(60, Math.round((parseDate(t.end) - parseDate(t.start)) / 864e5) + 1);
      for (let i = 0; i < n; i++) {
        const date = addDays(t.start, i);
        days.push(old[i] ? Object.assign(old[i], { date }) : { id: uid(), date, places: [] });
      }
    }
    // Places on removed days go back to Ideas.
    old.slice(days.length).forEach((d) => { t.ideas.push(...d.places); });
    t.days = days;
  }

  function listFor(t, key) { return key === IDEAS ? t.ideas : (t.days.find((d) => d.id === key) || {}).places; }
  function findPlace(t, pid) {
    for (const key of [IDEAS, ...t.days.map((d) => d.id)]) {
      const arr = listFor(t, key); const i = arr.findIndex((p) => p.id === pid);
      if (i >= 0) return { arr, i, key, place: arr[i] };
    }
    return null;
  }
  function colorFor(t, key) { if (key === IDEAS) return '#7f8c8d'; const i = t.days.findIndex((d) => d.id === key); return DAY_COLORS[i % DAY_COLORS.length]; }
  function dayLabel(t, key) { if (key === IDEAS) return 'Ideas'; const i = t.days.findIndex((d) => d.id === key); return 'Day ' + (i + 1); }

  // ---------- screens ----------
  function show(id) { document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('hidden', s.id !== id)); }

  function renderTrips() {
    const el = $('#trip-list');
    if (!state.trips.length) {
      el.innerHTML = '<div class="empty">No trips yet.<br>Tap <b>＋ New trip</b> to start planning.</div>';
      return;
    }
    const trips = [...state.trips].sort((a, b) => (b.start || '').localeCompare(a.start || ''));
    el.innerHTML = trips.map((t) => {
      const count = t.ideas.length + t.days.reduce((n, d) => n + d.places.length, 0);
      return `<button class="trip-card" data-id="${t.id}">
        <div class="trip-name">${esc(t.name)}</div>
        <div class="muted">${t.start ? esc(fmtDate(t.start, { month: 'short', day: 'numeric', year: 'numeric' })) + ' – ' + esc(fmtDate(t.end, { month: 'short', day: 'numeric' })) + ' · ' : ''}${t.days.length} days · ${count} places</div>
      </button>`;
    }).join('');
  }

  function openTrip(id) {
    currentTripId = id; currentTab = 'all';
    show('screen-trip');
    initMap();
    setTimeout(() => { map.invalidateSize(); renderTrip(); fitAll(); }, 50);
  }

  function renderTrip() {
    const t = trip(); if (!t) return;
    $('#trip-title').textContent = t.name;
    $('#trip-dates').textContent = t.start ? fmtDate(t.start) + ' – ' + fmtDate(t.end) : 'No dates set';
    const tabs = [['all', 'All', '#333'], [IDEAS, 'Ideas (' + t.ideas.length + ')', colorFor(t, IDEAS)]]
      .concat(t.days.map((d, i) => [d.id, 'Day ' + (i + 1), DAY_COLORS[i % DAY_COLORS.length]]));
    $('#day-tabs').innerHTML = tabs.map(([k, label, c]) =>
      `<button class="tab ${k === currentTab ? 'on' : ''}" data-tab="${k}" style="--c:${c}">${esc(label)}</button>`).join('');
    renderItinerary();
    renderMarkers();
  }

  function sectionKeys(t) {
    if (currentTab === 'all') return [...t.days.map((d) => d.id), IDEAS];
    return [currentTab];
  }

  function renderItinerary() {
    const t = trip();
    const html = sectionKeys(t).map((key) => {
      const arr = listFor(t, key); const c = colorFor(t, key);
      const day = t.days.find((d) => d.id === key);
      const head = `<div class="sec-head" style="--c:${c}"><span class="dot"></span><b>${esc(dayLabel(t, key))}</b>
        <span class="muted">${day ? esc(fmtDate(day.date)) : 'Places to fit in somewhere'}</span></div>`;
      const rows = arr.map((p, i) => {
        const prev = i > 0 ? arr[i - 1] : null;
        return `<div class="place" data-pid="${p.id}">
          <div class="num" style="background:${c}">${key === IDEAS ? '•' : i + 1}</div>
          <div class="pbody" data-act="focus">
            <div class="pname">${p.time ? '<span class="ptime">' + esc(p.time) + '</span> ' : ''}${esc(p.name)}</div>
            ${p.addr ? `<div class="muted small">${esc(p.addr)}</div>` : ''}
            ${p.note ? `<div class="pnote">${esc(p.note)}</div>` : ''}
            <div class="plinks">
              <a href="${gaodeMarkerUrl(p)}" target="_blank" rel="noopener">Open in Gaode</a>
              ${prev ? `<a href="${gaodeRouteUrl(prev, p)}" target="_blank" rel="noopener">Directions from ${esc(trunc(prev.name, 14))}</a>` : ''}
            </div>
          </div>
          <div class="pact">
            <button data-act="up" aria-label="Move up">▲</button>
            <button data-act="down" aria-label="Move down">▼</button>
            <button data-act="edit" aria-label="Edit">⋯</button>
          </div>
        </div>`;
      }).join('');
      return head + (rows || '<div class="muted small pad">Nothing here yet. Search above, or press and hold on the map to drop a pin.</div>');
    }).join('');
    $('#itinerary').innerHTML = html;
  }
  const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  // ---------- Gaode links (coordinates are already GCJ-02) ----------
  function gaodeMarkerUrl(p) {
    return 'https://uri.amap.com/marker?position=' + p.lng + ',' + p.lat + '&name=' + encodeURIComponent(p.name) + '&coordinate=gaode&callnative=1';
  }
  function gaodeRouteUrl(a, b) {
    return 'https://uri.amap.com/navigation?from=' + a.lng + ',' + a.lat + ',' + encodeURIComponent(a.name) +
      '&to=' + b.lng + ',' + b.lat + ',' + encodeURIComponent(b.name) + '&mode=bus&policy=1&coordinate=gaode&callnative=1';
  }

  // ---------- map ----------
  const LAYERS = {
    zh: { label: 'Gaode · 中文', url: 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}', sub: '1234' },
    en: { label: 'Gaode · English', url: 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=en&size=1&scale=1&style=8&x={x}&y={y}&z={z}', sub: '1234' },
    sat: { label: 'Gaode · Satellite', url: 'https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}', sub: '1234',
      overlay: 'https://webst0{s}.is.autonavi.com/appmaptile?style=8&x={x}&y={y}&z={z}' },
    osm: { label: 'OpenStreetMap (outside China)', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', sub: 'abc' },
  };
  const LAYER_ORDER = ['zh', 'en', 'sat', 'osm'];

  function initMap() {
    if (map) return;
    map = L.map('map', { zoomControl: false, attributionControl: true, tap: true }).setView([31.2304, 121.4737], 11);
    map.attributionControl.setPrefix(false);
    markersLayer = L.layerGroup().addTo(map);
    setLayer(state.settings.layer);
    // Press and hold (or right click) to drop a pin.
    map.on('contextmenu', (e) => addPlaceDialog({ name: '', lat: round6(e.latlng.lat), lng: round6(e.latlng.lng), addr: '' }));
  }
  const round6 = (n) => Math.round(n * 1e6) / 1e6;

  function setLayer(key) {
    const def = LAYERS[key] || LAYERS.zh;
    if (tileLayer) map.removeLayer(tileLayer);
    if (overlayLayer) { map.removeLayer(overlayLayer); overlayLayer = null; }
    tileLayer = L.tileLayer(def.url, { subdomains: def.sub, maxZoom: 19, maxNativeZoom: 18, attribution: key === 'osm' ? '© OpenStreetMap' : '© 高德地图 AutoNavi' }).addTo(map);
    if (def.overlay) overlayLayer = L.tileLayer(def.overlay, { subdomains: def.sub, maxZoom: 19, maxNativeZoom: 18 }).addTo(map);
    state.settings.layer = key; save();
  }

  function numberIcon(n, color) {
    return L.divIcon({ className: 'pin-wrap', html: `<div class="pin" style="background:${color}"><span>${n}</span></div>`, iconSize: [28, 36], iconAnchor: [14, 34], popupAnchor: [0, -30] });
  }

  function renderMarkers() {
    const t = trip(); markersLayer.clearLayers();
    for (const k in markerById) delete markerById[k];
    sectionKeys(t).forEach((key) => {
      const arr = listFor(t, key); const c = colorFor(t, key);
      if (key !== IDEAS && arr.length > 1) {
        L.polyline(arr.map((p) => [p.lat, p.lng]), { color: c, weight: 3, opacity: 0.7, dashArray: '6 6' }).addTo(markersLayer);
      }
      arr.forEach((p, i) => {
        const m = L.marker([p.lat, p.lng], { icon: numberIcon(key === IDEAS ? '•' : i + 1, c) })
          .bindPopup(`<b>${esc(p.name)}</b><br><span class="muted">${esc(dayLabel(t, key))}</span>${p.note ? '<br>' + esc(p.note) : ''}<br><a href="${gaodeMarkerUrl(p)}" target="_blank" rel="noopener">Open in Gaode</a>`)
          .addTo(markersLayer);
        markerById[p.id] = m;
      });
    });
  }

  function fitAll() {
    const pts = []; markersLayer.eachLayer((l) => { if (l.getLatLng) pts.push(l.getLatLng()); });
    if (pts.length === 1) map.setView(pts[0], 15);
    else if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [40, 90], paddingBottomRight: [60, 40], maxZoom: 16 });
  }

  function locate() {
    if (!navigator.geolocation) return toast('Location not available');
    toast('Finding you…');
    navigator.geolocation.getCurrentPosition((pos) => {
      // GPS gives WGS-84; shift to GCJ-02 so it sits on the Gaode map correctly.
      const [lat, lng] = state.settings.layer === 'osm' ? [pos.coords.latitude, pos.coords.longitude] : Coords.wgsToGcj(pos.coords.latitude, pos.coords.longitude);
      if (meMarker) map.removeLayer(meMarker);
      meMarker = L.circleMarker([lat, lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#1e90ff', fillOpacity: 1 }).addTo(map);
      map.setView([lat, lng], 16);
    }, (err) => toast('Could not get location: ' + err.message), { enableHighAccuracy: true, timeout: 15000 });
  }

  // ---------- search ----------
  async function search(q) {
    const box = $('#search-results');
    box.classList.remove('hidden'); box.innerHTML = '<div class="sr muted">Searching…</div>';
    try {
      const results = state.settings.amapKey ? await searchAmap(q) : await searchOsm(q);
      if (!results.length) { box.innerHTML = '<div class="sr muted">No results. Try the Chinese name, or add a Gaode key in Settings for better results.</div>'; return; }
      box.innerHTML = results.map((r, i) => `<button class="sr" data-i="${i}"><b>${esc(r.name)}</b><div class="muted small">${esc(r.addr)}</div></button>`).join('') +
        `<div class="sr-foot muted small">${state.settings.amapKey ? 'Results from Gaode' : 'Results from OpenStreetMap · add a Gaode key in Settings for better China results'}</div>`;
      box._results = results;
    } catch (e) {
      box.innerHTML = '<div class="sr muted">Search failed: ' + esc(e.message) + '</div>';
    }
  }
  async function searchAmap(q) {
    const c = map.getCenter();
    const url = 'https://restapi.amap.com/v3/place/text?key=' + encodeURIComponent(state.settings.amapKey) +
      '&keywords=' + encodeURIComponent(q) + '&offset=15&page=1&extensions=base&location=' + c.lng.toFixed(6) + ',' + c.lat.toFixed(6);
    const res = await fetch(url); const j = await res.json();
    if (j.status !== '1') throw new Error(j.info || 'Gaode error');
    return (j.pois || []).filter((p) => p.location).map((p) => {
      const [lng, lat] = p.location.split(',').map(Number);
      const addr = [p.cityname, p.adname, typeof p.address === 'string' ? p.address : ''].filter(Boolean).join(' ');
      return { name: p.name, addr, lat, lng };
    });
  }
  async function searchOsm(q) {
    const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=10&accept-language=en,zh&q=' + encodeURIComponent(q);
    const res = await fetch(url); const j = await res.json();
    return j.map((r) => {
      const [lat, lng] = Coords.wgsToGcj(Number(r.lat), Number(r.lon));
      return { name: r.name || r.display_name.split(',')[0], addr: r.display_name, lat: round6(lat), lng: round6(lng) };
    });
  }

  // ---------- dialogs ----------
  function modal(html, onReady) {
    $('#modal-body').innerHTML = html; $('#modal').classList.remove('hidden');
    if (onReady) onReady($('#modal-body'));
  }
  function closeModal() { $('#modal').classList.add('hidden'); $('#modal-body').innerHTML = ''; }

  function dayOptions(t, selected) {
    return [[IDEAS, 'Ideas (unscheduled)']].concat(t.days.map((d, i) => [d.id, 'Day ' + (i + 1) + ' · ' + fmtDate(d.date)]))
      .map(([k, l]) => `<option value="${k}" ${k === selected ? 'selected' : ''}>${esc(l)}</option>`).join('');
  }

  function addPlaceDialog(r) {
    const t = trip();
    const target = currentTab === 'all' ? IDEAS : currentTab;
    modal(`<h3>Add place</h3>
      <label>Name<input id="f-name" value="${esc(r.name)}" placeholder="e.g. 外滩 The Bund"></label>
      ${r.addr ? `<div class="muted small">${esc(r.addr)}</div>` : ''}
      <label>Add to<select id="f-day">${dayOptions(t, target)}</select></label>
      <label>Time (optional)<input id="f-time" type="time"></label>
      <label>Notes<textarea id="f-note" rows="2" placeholder="Tickets, opening hours, what to eat…"></textarea></label>
      <div class="row"><button class="btn ghost" data-close>Cancel</button><button class="btn" id="f-ok">Add</button></div>`, (el) => {
      el.querySelector('#f-ok').onclick = () => {
        const name = el.querySelector('#f-name').value.trim() || 'Dropped pin';
        const key = el.querySelector('#f-day').value;
        const p = { id: uid(), name, addr: r.addr || '', lat: r.lat, lng: r.lng, time: el.querySelector('#f-time').value, note: el.querySelector('#f-note').value.trim() };
        listFor(t, key).push(p);
        if (key !== IDEAS) sortByTime(listFor(t, key));
        save(); closeModal(); renderTrip();
        map.setView([p.lat, p.lng], Math.max(map.getZoom(), 15));
        toast('Added to ' + dayLabel(t, key));
      };
    });
  }
  // Places with a time are kept in time order; untimed places keep their position.
  function sortByTime(arr) {
    const timed = arr.filter((p) => p.time).sort((a, b) => a.time.localeCompare(b.time));
    let j = 0; for (let i = 0; i < arr.length; i++) if (arr[i].time) arr[i] = timed[j++];
  }

  function editPlaceDialog(pid) {
    const t = trip(); const f = findPlace(t, pid); if (!f) return; const p = f.place;
    modal(`<h3>Edit place</h3>
      <label>Name<input id="f-name" value="${esc(p.name)}"></label>
      <label>Day<select id="f-day">${dayOptions(t, f.key)}</select></label>
      <label>Time (optional)<input id="f-time" type="time" value="${esc(p.time || '')}"></label>
      <label>Notes<textarea id="f-note" rows="3">${esc(p.note || '')}</textarea></label>
      <div class="row"><button class="btn danger" id="f-del">Delete</button><span style="flex:1"></span><button class="btn ghost" data-close>Cancel</button><button class="btn" id="f-ok">Save</button></div>`, (el) => {
      el.querySelector('#f-ok').onclick = () => {
        p.name = el.querySelector('#f-name').value.trim() || p.name;
        p.time = el.querySelector('#f-time').value; p.note = el.querySelector('#f-note').value.trim();
        const key = el.querySelector('#f-day').value;
        if (key !== f.key) { f.arr.splice(f.i, 1); listFor(t, key).push(p); }
        if (key !== IDEAS) sortByTime(listFor(t, key));
        save(); closeModal(); renderTrip();
      };
      el.querySelector('#f-del').onclick = () => { f.arr.splice(f.i, 1); save(); closeModal(); renderTrip(); };
    });
  }

  function tripDialog(existing) {
    const t = existing || {};
    const today = ymd(new Date());
    modal(`<h3>${existing ? 'Edit trip' : 'New trip'}</h3>
      <label>Trip name<input id="f-name" value="${esc(t.name || '')}" placeholder="e.g. Shanghai & Hangzhou"></label>
      <div class="row2"><label>Start<input id="f-start" type="date" value="${esc(t.start || today)}"></label>
      <label>End<input id="f-end" type="date" value="${esc(t.end || addDays(today, 3))}"></label></div>
      ${existing ? '<div class="muted small">If you shorten the trip, places on removed days move to Ideas.</div>' : ''}
      <div class="row">${existing ? '<button class="btn danger" id="f-del">Delete trip</button>' : ''}<span style="flex:1"></span>
      <button class="btn ghost" data-close>Cancel</button><button class="btn" id="f-ok">${existing ? 'Save' : 'Create'}</button></div>`, (el) => {
      el.querySelector('#f-ok').onclick = () => {
        const name = el.querySelector('#f-name').value.trim(); if (!name) return toast('Give the trip a name');
        let start = el.querySelector('#f-start').value, end = el.querySelector('#f-end').value;
        if (start && end && end < start) [start, end] = [end, start];
        const target = existing || { id: uid(), days: [], ideas: [] };
        Object.assign(target, { name, start, end }); syncDays(target);
        if (!existing) state.trips.push(target);
        save(); closeModal();
        if (existing) renderTrip(); else openTrip(target.id);
      };
      const del = el.querySelector('#f-del');
      if (del) del.onclick = () => {
        if (!del.dataset.sure) { del.dataset.sure = '1'; del.textContent = 'Tap again to delete'; return; }
        state.trips = state.trips.filter((x) => x.id !== t.id); save(); closeModal(); show('screen-trips'); renderTrips();
      };
    });
  }

  function settingsDialog() {
    modal(`<h3>Settings</h3>
      <label>Gaode Web Service key (optional)<input id="f-key" value="${esc(state.settings.amapKey)}" placeholder="Paste key from console.amap.com" autocapitalize="off" autocorrect="off"></label>
      <div class="muted small">Without a key, search uses OpenStreetMap. With a free Gaode “Web服务” key, search uses Gaode's own places, which are much better in mainland China.</div>
      <h4>Backup</h4>
      <div class="muted small">Your trips are stored only on this phone. Export a backup now and then.</div>
      <div class="row"><button class="btn ghost" id="f-export">Export backup</button><label class="btn ghost filebtn">Import backup<input id="f-import" type="file" accept="application/json,.json"></label></div>
      <div class="row"><span style="flex:1"></span><button class="btn ghost" data-close>Close</button><button class="btn" id="f-ok">Save</button></div>`, (el) => {
      el.querySelector('#f-ok').onclick = () => { state.settings.amapKey = el.querySelector('#f-key').value.trim(); save(); closeModal(); toast('Saved'); };
      el.querySelector('#f-export').onclick = exportData;
      el.querySelector('#f-import').onchange = (e) => importData(e.target.files[0]);
    });
  }

  async function exportData() {
    const json = JSON.stringify({ app: 'trips', version: 1, exported: new Date().toISOString(), trips: state.trips }, null, 2);
    const name = 'trips-backup-' + ymd(new Date()) + '.json';
    const file = new File([json], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
  }
  function importData(file) {
    if (!file) return;
    file.text().then((txt) => {
      const j = JSON.parse(txt); if (!Array.isArray(j.trips)) throw new Error('Not a trips backup');
      let added = 0;
      j.trips.forEach((t) => {
        const i = state.trips.findIndex((x) => x.id === t.id);
        if (i >= 0) state.trips[i] = t; else state.trips.push(t); added++;
      });
      save(); closeModal(); renderTrips(); toast('Imported ' + added + ' trip(s)');
    }).catch((e) => toast('Import failed: ' + e.message));
  }

  let toastTimer;
  function toast(msg) {
    const el = $('#toast'); el.textContent = msg; el.classList.remove('hidden');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add('hidden'), 2200);
  }

  // ---------- events ----------
  $('#btn-new-trip').onclick = () => tripDialog(null);
  $('#btn-settings').onclick = settingsDialog;
  $('#trip-list').onclick = (e) => { const b = e.target.closest('.trip-card'); if (b) openTrip(b.dataset.id); };
  $('#btn-back').onclick = () => { show('screen-trips'); renderTrips(); };
  $('#btn-edit-trip').onclick = () => tripDialog(trip());
  $('#btn-fit').onclick = fitAll;
  $('#btn-locate').onclick = locate;
  $('#btn-layer').onclick = () => {
    const next = LAYER_ORDER[(LAYER_ORDER.indexOf(state.settings.layer) + 1) % LAYER_ORDER.length];
    setLayer(next); toast(LAYERS[next].label);
  };
  $('#day-tabs').onclick = (e) => {
    const b = e.target.closest('.tab'); if (!b) return;
    currentTab = b.dataset.tab; renderTrip(); fitAll();
  };
  $('#itinerary').onclick = (e) => {
    if (e.target.closest('a')) return;
    const row = e.target.closest('.place'); if (!row) return;
    const actEl = e.target.closest('[data-act]'); const act = actEl && actEl.dataset.act;
    const t = trip(); const f = findPlace(t, row.dataset.pid); if (!f) return;
    if (act === 'up' && f.i > 0) { [f.arr[f.i - 1], f.arr[f.i]] = [f.arr[f.i], f.arr[f.i - 1]]; save(); renderTrip(); }
    else if (act === 'down' && f.i < f.arr.length - 1) { [f.arr[f.i + 1], f.arr[f.i]] = [f.arr[f.i], f.arr[f.i + 1]]; save(); renderTrip(); }
    else if (act === 'edit') editPlaceDialog(f.place.id);
    else if (act === 'focus') {
      map.setView([f.place.lat, f.place.lng], Math.max(map.getZoom(), 16));
      const m = markerById[f.place.id]; if (m) m.openPopup();
      $('#sheet').classList.remove('tall');
    }
  };
  $('#search').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const q = e.target.value.trim(); if (q) { search(q); e.target.blur(); } } });
  $('#search').addEventListener('input', (e) => { if (!e.target.value) $('#search-results').classList.add('hidden'); });
  $('#search-results').onclick = (e) => {
    const b = e.target.closest('.sr[data-i]'); if (!b) return;
    const r = $('#search-results')._results[Number(b.dataset.i)];
    $('#search-results').classList.add('hidden'); $('#search').value = '';
    map.setView([r.lat, r.lng], 16);
    addPlaceDialog(r);
  };
  $('#sheet-grab').onclick = () => { $('#sheet').classList.toggle('tall'); };
  $('#modal').onclick = (e) => { if (e.target.id === 'modal' || e.target.closest('[data-close]')) closeModal(); };

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

  // Repair trips saved by older versions.
  state.trips.forEach((t) => { t.ideas = t.ideas || []; t.days = t.days || []; });
  renderTrips();
})();
