var cellSize = 50; // UTM metres, not Web Mercator display metres.
var gridCRS = "EPSG:25830";
if (typeof module === "object" && module.exports) {
    var proj4 = require("./proj4.js");
    module.exports = {cellFromId: cellFromId};
}
proj4.defs(gridCRS, "+proj=utm +zone=30 +ellps=GRS80 +units=m +no_defs");
proj4.defs("EPSG:4326", "+proj=longlat +ellps=WGS84 +datum=WGS84 +no_defs");

function isInGridRegion(longitude, latitude) {
    // Fixed zone: do not change the grid origin or projection between fixes.
    return Number.isFinite(longitude) && Number.isFinite(latitude) &&
        longitude >= -6 && longitude < 0 && latitude >= 0 && latitude <= 84;
}

function geoToUTM(longitude, latitude) {
    return proj4("EPSG:4326", gridCRS, [longitude, latitude]);
}

function utmToGeo(x, y) {
    return proj4(gridCRS, "EPSG:4326", [x, y]);
}

function cellFromUTM(x, y) {
    var column = Math.floor(x / cellSize);
    var row = Math.floor(y / cellSize);
    return {id: column + "_" + row, column: column, row: row};
}

function cellAtPosition(longitude, latitude) {
    if (!isInGridRegion(longitude, latitude)) {
        return null;
    }
    var projected = geoToUTM(longitude, latitude);
    return cellFromUTM(projected[0], projected[1]);
}

function cellFromId(id) {
    if (typeof id !== "string" || !/^(0|[1-9][0-9]*)_(0|[1-9][0-9]*)$/.test(id)) {
        return null;
    }
    var parts = id.split("_");
    var column = Number(parts[0]);
    var row = Number(parts[1]);
    // Reject impossible / excessively large values from damaged storage.
    if (column >= 20000 || row >= 200000) {
        return null;
    }
    return {id: id, column: column, row: row};
}

function cellFeature(cell) {
    var x = cell.column * cellSize;
    var y = cell.row * cellSize;
    var ring = [
        utmToGeo(x, y), utmToGeo(x + cellSize, y),
        utmToGeo(x + cellSize, y + cellSize), utmToGeo(x, y + cellSize),
        utmToGeo(x, y)
    ];
    // GeoJSON uses [longitude, latitude].
    return {
        type: "Feature",
        properties: {id: cell.id, area: cellSize * cellSize},
        geometry: {type: "Polygon", coordinates: [ring]}
    };
}

function cellLatLngs(cell) {
    var ring = cellFeature(cell).geometry.coordinates[0];
    var latLngs = [];
    for (var count = 0; count < ring.length; count++) {
        // Leaflet uses [latitude, longitude].
        latLngs.push([ring[count][1], ring[count][0]]);
    }
    return latLngs;
}

function crossCells(center) {
    return [[0, 0], [0, 1], [1, 0], [0, -1], [-1, 0]].map(function(offset) {
        var column = center.column + offset[0];
        var row = center.row + offset[1];
        return {id: column + "_" + row, column: column, row: row};
    });
}

function neighbourhoodMission(claims) {
    var best = {claimed: 0, center: null, cells: []};
    var ids = Object.keys(claims);
    for (var index = 0; index < ids.length; index++) {
        var center = cellFromId(ids[index]);
        if (!center || claims[center.id] !== true) { continue; }
        var cells = crossCells(center);
        var count = cells.filter(function(cell) {
            return Object.prototype.hasOwnProperty.call(claims, cell.id) && claims[cell.id] === true;
        }).length;
        // Stable tie-breaking makes the same saved territory choose the same target.
        if (count > best.claimed || (count === best.claimed &&
                (center.column < best.center.column ||
                (center.column === best.center.column && center.row < best.center.row)))) {
            best = {claimed: count, center: center, cells: cells};
        }
    }
    return best;
}
