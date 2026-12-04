import { CENTER, MAPBOX_TOKEN, STYLES, ZOOM } from "./config.js";
import { applyState, getRaw, loadAll, rankedRows } from "./data.js";
import { tuneBasemap } from "./layers/basemap.js";
import { addCollisionsLayer, updateCollisions } from "./layers/collisions.js";
import { addPointsLayer, setPointHover, setPointsTheme } from "./layers/points.js";
import { addSegmentsLayer, setHover, setSegmentsTheme, updateSegments } from "./layers/segments.js";
import { addWardsLayer, setWardsTheme, updateWards } from "./layers/wards.js";
import { initHelp } from "./ui/help.js";
import { initLegend, renderLegend } from "./ui/legend.js";
import { hideLoading, initLoading, showLoadError } from "./ui/loading.js";
import { clampPatchYears, highlightRow, initControls, initPanelToggle, renderTable, syncControls } from "./ui/panel.js";
import { attachPopup, popupFor } from "./ui/popup.js";
import { hideTooltip, showTooltip, tooltipHtml } from "./ui/tooltip.js";
import { deriveProps } from "./data.js";
import { getState, setState, subscribe } from "./state.js";
import { applyTheme, themeFor } from "./theme.js";
import { bearingAcrossScreen, lineBounds } from "./geo.js";
import { resetCameraOptions, segmentCameraOptions, wardCameraOptions } from "./motion.js";
import { setProgress } from "./ui/loading.js";

import { initTourPlayer } from "./ui/tour.js?v=staff-tour-1";
import { readHash, writeHash } from "./hash.js";
import { initSheet } from "./ui/sheet.js";
import { renderStatus } from "./ui/status.js";
import { nearestSegment } from "./geo.js";

initLoading();   // "Loading ..." card over the map until the layers are on it
const reduceMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
setState({ reducedMotion: reduceMotion });
applyTheme(themeFor(getState().basemap));

// The chrome theme and the map chrome (casings, ward lines, labels) move together.
function applyMapTheme(name) {
  setSegmentsTheme(map, name); setWardsTheme(map, name); setPointsTheme(map, name);
}

mapboxgl.accessToken = MAPBOX_TOKEN;
const map = new mapboxgl.Map({ container: "map", style: STYLES.light, center: CENTER, zoom: ZOOM });
map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-right");
map.addControl(new mapboxgl.FullscreenControl({ container: document.body }), "top-right");
// A councilmember standing on a street: locate, then select the nearest ranked segment within 300 m.
const geolocate = new mapboxgl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false, showUserHeading: false, fitBoundsOptions: { maxZoom: 15 } });
map.addControl(geolocate, "top-right");
geolocate.on("geolocate", (e) => {
  if (!dataReady || !e || !e.coords) return;
  const hit = nearestSegment([e.coords.longitude, e.coords.latitude], getRaw().segments.features, 300);
  if (hit) selectSegment(hit.feature.properties.loc_id, { fly: true, openPopup: true });
});

// The style and the data load in parallel. Whichever finishes last adds the
// layers. Registering the style listener before the data fetch matters: on a
// hosted copy the style usually wins, and a listener attached after the fact
// would never fire.
let styleReady = false;
let dataReady = false;

function addAllLayers() {
  if (!styleReady || !dataReady) return;
  if (map.getLayer("segments-line")) return;   // already added for this style
  const raw = getRaw(), state = getState();
  applyMapTheme(themeFor(state.basemap));
  tuneBasemap(map, themeFor(state.basemap));
  addWardsLayer(map, raw.wards, { reducedMotion: state.reducedMotion });
  map.addLayer({ id: "ward-pick", type: "fill", source: "wards", paint: { "fill-opacity": 0 } }, "wards-fill");
  addCollisionsLayer(map, raw.collisions, state);
  addSegmentsLayer(map, applyState(state), { reducedMotion: state.reducedMotion });
  addPointsLayer(map, raw.points);
  updateWards(map, state);
  updateSegments(map, state, applyState(state));
  updateCollisions(map, state);
  hideLoading();
}

map.on("style.load", () => { styleReady = true; addAllLayers(); });
// A style that never arrives (bad token, blocked host) would otherwise leave a blank map behind the loading card.
map.on("error", (e) => { if (!styleReady) showLoadError((e && e.error) || new Error("the map style did not load")); });

// Camera choreography. Mapbox skips animations on its own when the OS asks for reduced motion (that is the default
// when "essential" is left unset), and the option sets also drop their durations to 0 in that case.
function flyToSegment(locId, override = {}) {
  const f = getRaw().segments.features.find(x => x.properties.loc_id === locId);
  if (!f) return;
  const reduced = getState().reducedMotion;
  const opts = segmentCameraOptions(bearingAcrossScreen(f.geometry.coordinates), reduced);
  const [sw, ne] = lineBounds(f.geometry.coordinates);
  const cam = map.cameraForBounds([sw, ne], { padding: opts.padding, bearing: opts.bearing, maxZoom: opts.maxZoom });
  if (!cam) return;
  map.easeTo({ center: cam.center, zoom: override.zoom != null ? override.zoom : Math.min(cam.zoom, opts.maxZoom), pitch: override.pitch != null ? override.pitch : opts.pitch, bearing: opts.bearing, duration: opts.duration });
}

function fitWards(features, duration) {
  const bounds = new mapboxgl.LngLatBounds();
  for (const { geometry } of features) {
    const polygons = geometry.type === "MultiPolygon" ? geometry.coordinates : [geometry.coordinates];
    for (const polygon of polygons) for (const point of polygon[0]) bounds.extend(point);
  }
  if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: { top: 35, right: 42, bottom: innerWidth < 768 ? 160 : 45, left: 35 }, pitch: 0, bearing: 0, duration });
}

function flyToWard(ward) {
  const f = getRaw().wards.features.find(x => x.properties.Ward_num === ward);
  const reduced = getState().reducedMotion;
  fitWards(f ? [f] : getRaw().wards.features, reduced ? 0 : 550);
}

let popup = null;
let tour = null;          // the Present mode player
let panelToggle = null;   // setter from initPanelToggle

function setBasemap(next) {
  if (getState().basemap === next) return;
  setState({ basemap: next });
  styleReady = false;
  map.setStyle(STYLES[next]);   // layers are re-added on the next style.load
}

// Applies one tour step: state through setState (so every layer renders through the normal path), then the camera.
function applyTourStep(step) {
  if (step.guide) {
    queueMicrotask(() => {
      tour.dispatch({ type: "exit" });
      document.getElementById("annual-guide").showModal();
    });
    return;
  }
  if (popup) popup.remove();
  setBasemap(step.basemap || "light");
  setState({ ...step.state });
  const cam = step.camera || {};
  if (cam.segment) {
    flyToSegment(cam.segment, { zoom: cam.zoom, pitch: cam.pitch });
    if (step.popup && popup) { const open = () => popup.open(step.popup); if (getState().reducedMotion) open(); else map.once("moveend", () => { if (getState().selectedLocId === step.popup) open(); }); }
  } else if (cam.ward) flyToWard(cam.ward);
  else if (cam.center) map.easeTo({ center: cam.center, zoom: cam.zoom, pitch: cam.pitch || 0, bearing: cam.bearing || 0, duration: getState().reducedMotion ? 0 : 700 });
}

function selectSegment(locId, { fly = true, openPopup = true } = {}) {
  setState({ selectedLocId: locId });
  if (fly && getState().ward == null) flyToSegment(locId);
  if (openPopup && popup && (getState().ward == null || innerWidth < 768)) popup.open(locId);
}

function resetView() {
  setState({ ward: null, selectedLocId: null });
  if (popup) popup.remove();

}

// Status line: camera and counts, refreshed on every move (one write per frame at most) and every render.
let statusQueued = false;
function updateStatus() {
  if (statusQueued) return;
  statusQueued = true;
  const run = () => {
    statusQueued = false;
    const el = document.getElementById("status-line"); if (!el || !dataReady) return;
    const c = map.getCenter(), st = getState();
    const shown = document.querySelectorAll("#rank-table tbody tr:not(.leaving)").length, total = getRaw().segments.features.length;
    renderStatus(el, { zoom: map.getZoom(), lng: c.lng, lat: c.lat, pitch: map.getPitch(), bearing: map.getBearing() }, shown, total, st.ward != null ? `WARD ${st.ward}` : "");
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(run); else run();
}
map.on("move", updateStatus);

function render(state, patch) {
  const data = applyState(state);
  updateSegments(map, state, data);
  updateWards(map, state);
  updateCollisions(map, state);
  renderLegend(document.getElementById("legend"), state);
  renderTable(state, (locId) => selectSegment(locId), { onHover: (locId) => setHover(map, locId) });
  const inspector = document.getElementById("ward-road");
  const id = state.ward == null ? null : state.selectedLocId || rankedRows(state)[0]?.loc_id;
  const road = id && popupFor(id, state);
  if (road && innerWidth >= 768 && !tour?.getState().active) popup?.remove();
  inspector.hidden = !road;
  inspector.innerHTML = road ? road.html : "";
  syncControls(state);
  const wardLabel = document.getElementById("ward-current");
  if (wardLabel) wardLabel.textContent = state.ward == null ? "· All" : "· " + state.ward;
  document.getElementById("basemap-toggle").textContent = "Satellite layer";
  updateStatus();
  if (patch && "ward" in patch) flyToWard(state.ward);
  if (patch && "basemap" in patch) { applyTheme(themeFor(state.basemap)); applyMapTheme(themeFor(state.basemap)); }
  if (popup && popup.isOpen && popup.isOpen() && patch && !("selectedLocId" in patch)) popup.refresh();
  writeHash(state, tour && tour.getState().active ? tour.getState().index + 1 : null);
}

async function main() {
  await loadAll(setProgress);
  dataReady = true;
  initControls();
  document.getElementById("crash-overlay").addEventListener("change", e => setState({ crashOverlay: e.target.checked }));
  addAllLayers();
  popup = attachPopup(map, (locId) => setState({ selectedLocId: locId }));
  initHelp(getRaw().summary && getRaw().summary.qa);
  panelToggle = initPanelToggle();
  const sheet = initSheet({ panel: document.getElementById("panel"), handle: document.getElementById("sheet-handle"), header: document.getElementById("briefing"),
              peekEls: [document.getElementById("sheet-handle"), document.getElementById("briefing"), document.getElementById("stats")] });
  map.resize();   // the panel may have become a bottom sheet, which changes the map box
  // Read-only handles for the Playwright checks (tests/e2e); nothing in the UI depends on them.
  window.__dash = { map, getState, sheet, get tour() { return tour; } };
  initLegend(document.getElementById("legend"));
  // Present mode
  const defaults = { ...getState(), ward: null, selectedLocId: null, metric: "combined", los: "C" };
  const wardState = { ...defaults, ward: 2 };
  const firstRoad = rankedRows(wardState)[0];
  const steps = [
    { title: "Choose a council ward", caption: "Click inside a ward on the map, or use Wards in the upper left. Choose All to return to the citywide ranking.", state: defaults, camera: { center: CENTER, zoom: ZOOM } },
    { title: "Read the ward priorities", caption: "Here is Ward 2. Select a road in the ranked list or on the map to inspect its traffic volume, capacity and crash count.", state: { ...wardState, selectedLocId: firstRoad?.loc_id }, camera: { ward: 2 }, showPanel: true },
    { title: "Inspect a street from above", caption: "Satellite layer switches imagery on or off. Use it to check the road layout. Next, open the staff README to see how Norman can repeat the analysis for another year.", basemap: "satellite", state: wardState, camera: firstRoad ? { segment: firstRoad.loc_id, zoom: 15 } : { ward: 2 } },
    { title: "Annual update", caption: "City staff README", guide: true }
  ];
  tour = initTourPlayer({ steps, applyStep: applyTourStep,
    onExit: (saved) => { if (saved && saved.state) { setBasemap(saved.state.basemap); setState({ ...saved.state, basemap: getState().basemap }); map.easeTo({ ...saved.camera, duration: getState().reducedMotion ? 0 : 700 }); } writeHash(getState(), null); } });
  const snapshot = () => ({ state: getState(), camera: { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() } });
  document.getElementById("present-toggle").addEventListener("click", () => {
    if (tour.getState().active) tour.dispatch({ type: "exit" }); else tour.dispatch({ type: "enter", total: steps.length, saved: snapshot() });
  });
  subscribe(render);
  // Deep link: restore the UI state (and the tour step) from the URL hash once the data is here.
  const { patch: rawPatch, tour: tourStep } = readHash();
  const patch = clampPatchYears(rawPatch);
  if (patch.basemap) { const b = patch.basemap; delete patch.basemap; setBasemap(b); }
  if (Object.keys(patch).length) setState(patch); else render(getState(), {});
  if (patch.ward == null && !patch.selectedLocId && !tourStep) fitWards(getRaw().wards.features, 0);
  if (patch.selectedLocId) { flyToSegment(patch.selectedLocId); if (popup) popup.open(patch.selectedLocId); }
  if (tourStep) tour.dispatch({ type: "enter", total: steps.length, saved: snapshot(), index: tourStep - 1 });
  window.addEventListener("hashchange", () => {
    const { patch: p0, tour: t } = readHash();
    const p = clampPatchYears(p0);
    if (t && !tour.getState().active) tour.dispatch({ type: "enter", total: steps.length, saved: snapshot(), index: t - 1 });
    else if (t && tour.getState().active && tour.getState().index !== t - 1) tour.dispatch({ type: "goto", index: t - 1 });
    else if (!t && Object.keys(p).length && !tour.getState().active) { if (p.basemap) setBasemap(p.basemap); setState(p); }
  });
  document.getElementById("reset-view").addEventListener("click", resetView);
  document.getElementById("table-empty").addEventListener("click", (e) => {
    const btn = e.target.closest("button"); if (!btn) return;
    if (btn.dataset.action === "Include collectors") setState({ includeCollectors: true }); else resetView();
  });
  // Map hover -> table row, tooltip and pointer cursor
  const tip = document.getElementById("map-tooltip"), mapEl = document.getElementById("map");
  map.on("mousemove", "segments-line", (e) => {
    const id = e.features[0].properties.loc_id;
    setHover(map, id); highlightRow(id);
    map.getCanvas().style.cursor = "pointer";
    const f = getRaw().segments.features.find(x => x.properties.loc_id === id);
    if (f) showTooltip(tip, tooltipHtml({ ...f.properties, ...deriveProps(f.properties, getState()) }, getState()), e.point, { width: mapEl.clientWidth, height: mapEl.clientHeight });
  });
  map.on("mouseleave", "segments-line", () => { setHover(map, null); highlightRow(null); hideTooltip(tip); map.getCanvas().style.cursor = ""; });
  map.on("mouseenter", "count-points", (e) => { map.getCanvas().style.cursor = "pointer"; setPointHover(map, e.features[0].properties.loc_id); });
  map.on("mouseleave", "count-points", () => { map.getCanvas().style.cursor = ""; setPointHover(map, null); });
  map.on("click", (event) => {
    hideTooltip(tip);
    if (!map.getLayer("ward-pick") || tour.getState().active) return;
    const hits = map.queryRenderedFeatures(event.point, { layers: ["segments-line", "count-points", "ward-pick"] });
    if (hits.some(feature => feature.layer.id !== "ward-pick")) return;
    const ward = Number(hits[0]?.properties.Ward_num);
    if (ward && ward !== getState().ward) {
      popup?.remove();
      setState({ ward, selectedLocId: null });
    }
  });
  document.getElementById("basemap-toggle").addEventListener("click", () => setBasemap(getState().basemap === "light" ? "satellite" : "light"));
}

main().catch(err => {
  console.error(err);
  showLoadError(err);
  const line = document.getElementById("briefing-line");
  if (line) line.textContent = `Failed to load: ${err.message}`;
});
