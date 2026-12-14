const express = require("express");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const app = express();
app.set("view engine", "ejs");
app.use(express.json({ limit: "32kb" }));
const dir = process.env.DATA_DIR || path.join(__dirname, "data");
const file = path.join(dir, "app.json");
fs.mkdirSync(dir, { recursive: true });
function save(data) {
  const temp = file + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(data, null, 2));
  fs.renameSync(temp, file);
}
const defaults = [
  {
    "id": "sight",
    "name": "Sehenswürdigkeit",
    "color": "#2563eb",
    "icon": "🏛️"
  },
  {
    "id": "park",
    "name": "Park & Natur",
    "color": "#16a34a",
    "icon": "🌳"
  },
  {
    "id": "restaurant",
    "name": "Restaurant",
    "color": "#ea580c",
    "icon": "🍴"
  },
  {
    "id": "cafe",
    "name": "Café",
    "color": "#92400e",
    "icon": "☕"
  },
  {
    "id": "culture",
    "name": "Kultur",
    "color": "#9333ea",
    "icon": "🎭"
  },
  {
    "id": "education",
    "name": "Bildung",
    "color": "#0891b2",
    "icon": "🎓"
  },
  {
    "id": "shopping",
    "name": "Shopping",
    "color": "#db2777",
    "icon": "🛍️"
  },
  {
    "id": "sport",
    "name": "Sport & Freizeit",
    "color": "#ca8a04",
    "icon": "⚽"
  },
  {
    "id": "other",
    "name": "Sonstiges",
    "color": "#64748b",
    "icon": "📍"
  }
];
if (!fs.existsSync(file)) save({ pois: [], categories: defaults });
function read() { return JSON.parse(fs.readFileSync(file, "utf8")); }
// Migrate existing data without discarding other application fields.
const initial = read();
let migrated = false;
if (!Array.isArray(initial.tours)) { initial.tours = []; migrated = true; }
if (!Array.isArray(initial.categories)) { initial.categories = defaults; migrated = true; }
const categories = initial.categories;
const categoryIds = new Set(categories.map(c => c.id));
for (const poi of initial.pois) {
  if (!categoryIds.has(poi.categoryId)) { poi.categoryId = "other"; migrated = true; }
}
if (migrated) save(initial);
function coordinates(lat, lng) {
  return typeof lat === "number" && typeof lng === "number" &&
    Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}
function validate(body) {
  if (!body || !coordinates(body.lat, body.lng)) return null;
  if (!categoryIds.has(body.categoryId)) return null;
  const result = { lat: body.lat, lng: body.lng, categoryId: body.categoryId };
  for (const [key, max] of Object.entries({ title: 150, description: 2000, address: 500, author: 150 })) {
    if (typeof body[key] !== "string" || body[key].length > max) return null;
    result[key] = body[key].trim();
    if (!result[key] && key !== "description") return null;
  }
  return result;
}
app.get("/", (req, res) => res.render("index", { title: "Stuttgart | StadtApp" }));
app.get("/api/categories", (req, res) => res.json(categories));
app.get("/api/pois", (req, res) => res.json(read().pois));
app.post("/api/pois", (req, res) => {
  const value = validate(req.body);
  if (!value) return res.status(400).json({ error: "Bitte gültige POI-Daten eingeben." });
  const data = read();
  const poi = { id: randomUUID(), ...value };
  data.pois.push(poi);
  save(data);
  res.status(201).json(poi);
});
app.put("/api/pois/:id", (req, res) => {
  const value = validate(req.body);
  if (!value) return res.status(400).json({ error: "Bitte gültige POI-Daten eingeben." });
  const data = read();
  const index = data.pois.findIndex(p => p.id === req.params.id);
  if (index < 0) return res.status(404).json({ error: "POI nicht gefunden." });
  const poi = { ...data.pois[index], ...value };
  data.pois[index] = poi;
  save(data);
  res.json(poi);
});
app.delete("/api/pois/:id", (req, res) => {
  const data = read();
  const index = data.pois.findIndex(p => p.id === req.params.id);
  if (index < 0) return res.status(404).json({ error: "POI nicht gefunden." });
  data.pois.splice(index, 1);
  data.tours = data.tours.map(t => ({...t, poiIds: t.poiIds.filter(id => id !== req.params.id)})).filter(t => t.poiIds.length >= 2);
  save(data);
  res.status(204).end();
});
const cache = new Map();
let lastLookup = 0;
let lookupBusy = false;
app.get("/api/address", async (req, res) => {
  const lat = Number(req.query.lat), lng = Number(req.query.lng);
  if (!req.query.lat || !req.query.lng || !coordinates(lat, lng)) return res.status(400).json({ error: "Ungültige Koordinaten." });
  const key = lat.toFixed(5) + "," + lng.toFixed(5);
  if (cache.has(key)) return res.json({ address: cache.get(key) });
  if (lookupBusy || Date.now() - lastLookup < 1100) return res.status(429).json({ error: "Bitte Adresse manuell eingeben oder später erneut versuchen." });
  lookupBusy = true;
  lastLookup = Date.now();
  try {
    const url = new URL("https://nominatim.openstreetmap.org/reverse");
    url.search = new URLSearchParams({ format: "jsonv2", lat: String(lat), lon: String(lng), "accept-language": "de" });
    const response = await fetch(url, { headers: { "User-Agent": "Stuttgart-StadtApp/1.0 (https://github.com/kit-esis/vibe-coding-internal-2)", Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error("Geocoding unavailable");
    const result = await response.json();
    const address = result.display_name || "";
    if (cache.size >= 1000) cache.delete(cache.keys().next().value);
    cache.set(key, address);
    res.json({ address });
  } catch {
    res.status(502).json({ error: "Adresse konnte nicht ermittelt werden." });
  } finally { lookupBusy = false; }
});
const searchCache = new Map();
app.get("/api/search", async (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (q.length < 2 || q.length > 200) return res.status(400).json({ error: "Bitte 2 bis 200 Zeichen eingeben." });
  const key = q.toLocaleLowerCase("de");
  if (searchCache.has(key)) return res.json(searchCache.get(key));
  if (lookupBusy || Date.now() - lastLookup < 1100) return res.status(429).json({ error: "Bitte kurz warten und erneut suchen." });
  lookupBusy = true;
  lastLookup = Date.now();
  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.search = new URLSearchParams({ q, format: "jsonv2", countrycodes: "de", viewbox: "9.03,48.87,9.33,48.68", bounded: "1", limit: "8", "accept-language": "de" });
    const response = await fetch(url, { headers: { "User-Agent": "Stuttgart-StadtApp/1.0 (https://github.com/kit-esis/vibe-coding-internal-2)", Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error("Geocoding unavailable");
    const results = (await response.json()).map(p => ({ title: p.name || p.display_name, address: p.display_name, lat: Number(p.lat), lng: Number(p.lon) })).filter(p => coordinates(p.lat, p.lng));
    if (searchCache.size >= 1000) searchCache.delete(searchCache.keys().next().value);
    searchCache.set(key, results);
    res.json(results);
  } catch {
    res.status(502).json({ error: "Adresssuche derzeit nicht verfügbar." });
  } finally { lookupBusy = false; }
});
const routeProfiles = new Map([["foot","routed-foot"],["bike","routed-bike"],["car","routed-car"]]);
function validateTour(body, data) {
  if (!body || typeof body.name !== "string" || !body.name.trim() || body.name.length > 150 || !routeProfiles.has(body.mode) || !Array.isArray(body.poiIds) || body.poiIds.length < 2 || body.poiIds.length > 50 || new Set(body.poiIds).size !== body.poiIds.length || !body.poiIds.every(id => data.pois.some(p => p.id === id))) return null;
  return {name:body.name.trim(),mode:body.mode,poiIds:body.poiIds};
}
app.get("/api/tours", (req,res) => res.json(read().tours));
app.post("/api/tours", (req,res) => {
  const data = read(), value = validateTour(req.body,data);
  if (!value) return res.status(400).json({error:"Bitte Name, Fortbewegungsart und 2 bis 50 verschiedene POIs auswählen."});
  const tour = {id:randomUUID(),...value}; data.tours.push(tour); save(data); res.status(201).json(tour);
});
app.put("/api/tours/:id", (req,res) => {
  const data = read(), index = data.tours.findIndex(t => t.id === req.params.id);
  if (index < 0) return res.status(404).json({error:"Tour nicht gefunden."});
  const value = validateTour(req.body,data);
  if (!value) return res.status(400).json({error:"Ungültige Tour."});
  const tour = {id:req.params.id,...value}; data.tours[index] = tour; save(data); res.json(tour);
});
app.delete("/api/tours/:id", (req,res) => {
  const data = read(), index = data.tours.findIndex(t => t.id === req.params.id);
  if (index < 0) return res.status(404).json({error:"Tour nicht gefunden."});
  data.tours.splice(index,1); save(data); res.status(204).end();
});
app.post("/api/route", async (req, res) => {
  const { mode, start, end, tourId } = req.body || {};
  let stops = [start,end];
  if (tourId !== undefined) {
    const data = read(), tour = data.tours.find(t => t.id === tourId);
    if (!tour) return res.status(404).json({error:"Tour nicht gefunden."});
    stops = tour.poiIds.map(id => data.pois.find(p => p.id === id));
  }
  res.set("Cache-Control", "no-store");
  if (!routeProfiles.has(mode) || stops.length < 2 || stops.length > 50 || !stops.every(p => p && coordinates(p.lat,p.lng)))
    return res.status(400).json({ error: "Ungültige Routendaten." });
  try {
    const url = new URL("https://routing.openstreetmap.de/" + routeProfiles.get(mode) + "/route/v1/driving/" + stops.map(p => p.lng + "," + p.lat).join(";"));
    url.search = new URLSearchParams({ overview: "full", geometries: "geojson", steps: "false" });
    const response = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { "User-Agent": "Stuttgart-StadtApp/1.0 (https://github.com/kit-esis/vibe-coding-internal-2)" } });
    const data = await response.json();
    if (data.code === "NoRoute" || data.code === "NoSegment") return res.status(404).json({ error: "Für diese Fortbewegungsart wurde keine Route gefunden." });
    const route = data.routes?.[0];
    if (!response.ok || data.code !== "Ok" || !route || !Number.isFinite(route.distance) || !Number.isFinite(route.duration) || route.geometry?.type !== "LineString" || !Array.isArray(route.geometry.coordinates) || route.geometry.coordinates.length < 2) throw new Error("Routing unavailable");
    res.json({ distance: route.distance, duration: route.duration, geometry: route.geometry });
  } catch {
    res.status(502).json({ error: "Der Routingdienst ist momentan nicht erreichbar. Bitte versuche es erneut." });
  }
});
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: "Anfrage konnte nicht verarbeitet werden." });
});
app.listen(3000, "0.0.0.0", () => console.log("Server läuft auf Port 3000"));
