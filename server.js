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
if (!fs.existsSync(file)) save({ pois: [] });
function read() { return JSON.parse(fs.readFileSync(file, "utf8")); }
function coordinates(lat, lng) {
  return typeof lat === "number" && typeof lng === "number" &&
    Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}
function validate(body) {
  if (!body || !coordinates(body.lat, body.lng)) return null;
  const result = { lat: body.lat, lng: body.lng };
  for (const [key, max] of Object.entries({ title: 150, description: 2000, address: 500, author: 150 })) {
    if (typeof body[key] !== "string" || body[key].length > max) return null;
    result[key] = body[key].trim();
    if (!result[key] && key !== "description") return null;
  }
  return result;
}
app.get("/", (req, res) => res.render("index", { title: "Stuttgart | StadtApp" }));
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
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: "Anfrage konnte nicht verarbeitet werden." });
});
app.listen(3000, "0.0.0.0", () => console.log("Server läuft auf Port 3000"));
