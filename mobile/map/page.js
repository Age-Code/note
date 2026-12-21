/* 휴대폰 일기 지도 페이지 (WebView/iframe 안). 앱이 핀을 보내면 그리고, 핀을 누르면 앱에 그 일기를 열라고 알린다. */
(function () {
  var map = L.map('map', { zoomControl: true, worldCopyJump: true, attributionControl: true }).setView([36.3, 127.8], 7);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap',
  }).addTo(map);
  var layer = L.layerGroup().addTo(map);
  var markers = {};
  var fitted = '';
  function send(m) {
    var s = JSON.stringify(m);
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s);
    else if (window.parent !== window) window.parent.postMessage({ __map: s }, '*');
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function draw(m) {
    var open = null;
    Object.keys(markers).forEach(function (g) { if (markers[g].isPopupOpen()) open = g; });
    layer.clearLayers();
    markers = {};
    var pts = [];
    (m.tracks || []).forEach(function (t) {
      if (t.length > 1) L.polyline(t, { color: '#2FA4B8', weight: 3, opacity: 0.55 }).addTo(layer);
    });
    (m.pins || []).forEach(function (p) {
      var icon = L.divIcon({ className: 'pin', html: '<span></span>', iconSize: [26, 26], iconAnchor: [13, 13], popupAnchor: [0, -12] });
      var mk = L.marker([p.lat, p.lng], { icon: icon, title: p.title }).addTo(layer);
      var box = document.createElement('div');
      box.className = 'pop';
      box.innerHTML = '<div class="t">' + esc(p.title) + '</div><div class="d">' + esc(p.date) + '</div>';
      var b = document.createElement('button');
      b.textContent = '열기';
      b.onclick = function () { send({ type: 'open', guid: p.guid }); };
      box.appendChild(b);
      mk.bindPopup(box, { minWidth: 160 });
      markers[p.guid] = mk;
      pts.push([p.lat, p.lng]);
    });
    var sig = JSON.stringify(pts);
    if (sig !== fitted) {
      fitted = sig;
      if (pts.length === 1) map.setView(pts[0], 13);
      else if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 14 });
    }
    if (open && markers[open]) {
      var pop = markers[open].getPopup();
      pop.options.autoPan = false;
      markers[open].openPopup();
      pop.options.autoPan = true;
    }
  }
  function receive(raw) {
    var m;
    try { m = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (m.type === 'pins') draw(m);
    if (m.type === 'theme') document.body.className = m.dark ? 'dark' : '';
  }
  window.__map = { receive: receive };
  window.addEventListener('message', function (e) {
    if (e.source === window.parent && e.data && typeof e.data.__mapIn === 'string') receive(e.data.__mapIn);
  });
  send({ type: 'ready' });
})();
