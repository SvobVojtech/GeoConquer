// Small local server for the browser prototype. No npm packages required.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const {createArena} = require("./arena.js");
const root = path.resolve(__dirname, "../www");
const host = process.env.GEOCONQUER_HOST || "127.0.0.1";
const port = Number(process.env.GEOCONQUER_PORT || 8080);
const arena = createArena(process.env.GEOCONQUER_STATE_FILE || path.resolve(__dirname, "../.geoconquer/arena.json"));
const types = {".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp"};
http.createServer(function(request, response) {
    let pathname;
    try { pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname); }
    catch { response.writeHead(400).end(); return; }
    if (pathname.startsWith("/api/arena/")) {
        arena(request, response, pathname).catch(function(error) {
            console.error("Arena request failed:", error.message);
            if (!response.headersSent) {
                response.writeHead(503, {"Content-Type": "application/json", "Cache-Control": "no-store"});
                response.end(JSON.stringify({error: "Arena storage is temporarily unavailable."}));
            }
        });
        return;
    }
    const filename = path.resolve(root, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!filename.startsWith(root + path.sep)) { response.writeHead(403).end(); return; }
    fs.readFile(filename, function(error, data) {
        if (error) { response.writeHead(404).end("Not found"); return; }
        response.writeHead(200, {"Content-Type": (types[path.extname(filename)] || "application/octet-stream") + "; charset=utf-8"});
        response.end(data);
    });
}).listen(port, host, function() {
    console.log("GeoConquer: http://" + (host === "127.0.0.1" ? "localhost" : host) + ":" + port);
});
