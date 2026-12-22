// The world map. MapLibre draws it, and OpenFreeMap serves OpenStreetMap data with
// no key. Places to eat come from the map tiles themselves, so there's nothing
// else to request. This file knows nothing about visits or menus.
import { distance } from "./core.js";

const LIBRARY = "https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.0/dist/maplibre-gl";
const HASHES = {
  js: "sha256-RamwepGJzlYFTGIKlHzPQeKR5YyV6bYVM7dAqqZe5cs=",
  css: "sha256-qx5w1Z7EBGW65+cDDaLzzPKBM/1QLmK9WY7vut/XpzI=",
};
const KINDS = {
  restaurant: "Restaurant", fast_food: "Fast Food", food_court: "Food Court", cafe: "Cafe", bar: "Bar", pub: "Pub", biergarten: "Beer Garden",
  ice_cream: "Ice Cream", bakery: "Bakery", supermarket: "Supermarket", convenience: "Convenience Store", grocery: "Grocery", greengrocer: "Greengrocer",
  deli: "Deli", butcher: "Butcher", seafood: "Seafood", confectionery: "Sweets", chocolate: "Chocolate", coffee: "Coffee", tea: "Tea", beverages: "Drinks", marketplace: "Market",
};
/** Shops sell packaged food; everything else serves it. */
export const isShop = (kind) => ["Supermarket", "Convenience Store", "Grocery", "Greengrocer", "Butcher"].includes(kind);

let library;
function loadLibrary() {
  const add = (tag, props) => new Promise((resolve, reject) => {
    const el = Object.assign(document.createElement(tag), { crossOrigin: "anonymous", onload: resolve, onerror: () => reject(new Error("The map didn't load.")) }, props);
    document.head.append(el);
  });
  library ||= Promise.all([
    add("link", { rel: "stylesheet", integrity: HASHES.css, href: `${LIBRARY}.css` }),
    add("script", { integrity: HASHES.js, src: `${LIBRARY}.js` }),
  ]).then(() => window.maplibregl);
  library.catch(() => (library = null));
  return library;
}

const points = (spots) => ({
  type: "FeatureCollection",
  features: spots.map((s) => ({ type: "Feature", properties: { name: s.name || "" }, geometry: { type: "Point", coordinates: [s.lon, s.lat] } })),
});

function toSpot(feature) {
  const { name, subclass, class: group } = feature.properties;
  const kind = KINDS[subclass] || KINDS[group];
  if (!name || !kind) return null;
  const [lon, lat] = feature.geometry.coordinates;
  const id = feature.id ? `osm-${feature.id}` : `${name}@${lat.toFixed(3)},${lon.toFixed(3)}`;
  return { id, name, kind, lat, lon };
}

/** Put a map in `container`. Calls onpick(spot), and onmove(spots, zoom) when it settles. */
export async function createMap(container, { colors, dark, center, zoom, onpick, onmove }) {
  const maplibre = await loadLibrary();
  const map = new maplibre.Map({
    container, center: [center.lon, center.lat], zoom, dragRotate: false, pitchWithRotate: false, attributionControl: { compact: true },
    style: `https://tiles.openfreemap.org/styles/${dark ? "dark" : "positron"}`,
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibre.NavigationControl({ showCompass: false }), "top-right");
  await new Promise((resolve, reject) => {
    map.once("load", resolve);
    map.once("error", (e) => map.isStyleLoaded() || reject(e.error));
  });

  const text = { "text-font": ["Noto Sans Regular"], "text-field": ["get", "name"], "text-size": 12, "text-offset": [0, 0.9], "text-anchor": "top", "text-max-width": 8, "text-optional": true };
  const ink = { "text-color": colors.ink, "text-halo-color": colors.bg, "text-halo-width": 1.5 };
  const kinds = ["any", ["in", ["get", "subclass"], ["literal", Object.keys(KINDS)]], ["in", ["get", "class"], ["literal", Object.keys(KINDS)]]];
  const poi = { source: "openmaptiles", "source-layer": "poi", minzoom: 13, filter: ["all", ["has", "name"], kinds] };
  map.addLayer({ ...poi, id: "spots", type: "circle", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 3, 17, 8], "circle-color": colors.primary, "circle-stroke-color": colors.bg, "circle-stroke-width": 1.5 } });
  map.addLayer({ ...poi, id: "spot-names", type: "symbol", minzoom: 15, layout: text, paint: ink });
  map.addSource("visited", { type: "geojson", data: points([]) });
  map.addLayer({ id: "visited", type: "circle", source: "visited", paint: { "circle-radius": 8, "circle-color": colors.ink, "circle-stroke-color": colors.primary, "circle-stroke-width": 4 } });
  map.addLayer({ id: "visited-names", type: "symbol", source: "visited", minzoom: 9, layout: text, paint: ink });
  map.addSource("me", { type: "geojson", data: points([]) });
  map.addLayer({ id: "me", type: "circle", source: "me", paint: { "circle-radius": 8, "circle-color": "#1a73e8", "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 } });

  function spots() {
    const bounds = map.getBounds();
    const found = new Map();
    for (const feature of map.querySourceFeatures("openmaptiles", { sourceLayer: "poi", filter: poi.filter })) {
      const spot = toSpot(feature);
      if (spot && bounds.contains([spot.lon, spot.lat])) found.set(spot.id, spot);
    }
    return [...found.values()];
  }
  const around = ({ x, y }) => [[x - 10, y - 10], [x + 10, y + 10]]; // a finger is wider than a dot
  let visited = [];
  map.on("click", (e) => {
    const here = { lat: e.lngLat.lat, lon: e.lngLat.lng };
    const nearest = (list) => list.filter(Boolean).sort((a, b) => distance(a, here) - distance(b, here))[0];
    const been = map.queryRenderedFeatures(around(e.point), { layers: ["visited"] }).length ? nearest(visited) : null;
    const spot = been || nearest(map.queryRenderedFeatures(around(e.point), { layers: ["spots"] }).map(toSpot));
    if (spot) onpick(spot);
  });
  for (const layer of ["spots", "visited"]) {
    map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
  }
  const settled = () => onmove(spots(), map.getZoom());
  map.on("idle", settled);
  settled();

  return {
    center: () => ({ lat: map.getCenter().lat, lon: map.getCenter().lng }),
    zoom: () => map.getZoom(),
    go: ({ lat, lon }, to = 16) => map.flyTo({ center: [lon, lat], zoom: to, maxDuration: 2500 }),
    fit: ([west, south, east, north]) => map.fitBounds([[west, south], [east, north]], { maxDuration: 2500 }),
    showVisited(list) { visited = list; map.getSource("visited").setData(points(list)); },
    showMe: (at) => map.getSource("me").setData(points([at])),
    resize: () => map.resize(),
    remove: () => map.remove(),
  };
}

/** Find a city, address or business anywhere. Photon also runs on OpenStreetMap data. */
export async function findPlace(text) {
  const r = await fetch(`https://photon.komoot.io/api/?${new URLSearchParams({ q: text, limit: 5 })}`);
  if (!r.ok) throw new Error("Place search isn't answering. Try again in a minute.");
  return (await r.json()).features.map(({ properties: p, geometry }) => ({
    label: [...new Set([p.name, p.street, p.city, p.state, p.country].filter(Boolean))].join(", "),
    lon: geometry.coordinates[0], lat: geometry.coordinates[1],
    // Photon gives west, north, east, south.
    box: p.extent ? [p.extent[0], p.extent[3], p.extent[2], p.extent[1]] : null,
  }));
}
