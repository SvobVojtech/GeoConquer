const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const proj4 = require("../www/js/proj4.js");
const grid = vm.createContext({proj4});
vm.runInContext(fs.readFileSync("www/js/grid.js", "utf8"), grid);
vm.runInContext(fs.readFileSync("www/js/rewards.js", "utf8"), grid);

test("Valencia reference point converts and round-trips", function() {
    const geographic = grid.utmToGeo(726403.928, 4372169.203);
    assert.ok(Math.abs(geographic[0] - (-0.364)) < 0.01);
    assert.ok(Math.abs(geographic[1] - 39.466) < 0.01);
    const projected = grid.geoToUTM(geographic[0], geographic[1]);
    assert.ok(Math.abs(projected[0] - 726403.928) < 0.001);
    assert.ok(Math.abs(projected[1] - 4372169.203) < 0.001);
});

test("fixed grid has half-open 50 m cells on both axes", function() {
    assert.equal(grid.cellFromUTM(725000, 4372000).id, "14500_87440");
    assert.equal(grid.cellFromUTM(725049.999, 4372049.999).id, "14500_87440");
    assert.equal(grid.cellFromUTM(725050, 4372000).id, "14501_87440");
    assert.equal(grid.cellFromUTM(725000, 4372050).id, "14500_87441");
    assert.equal(grid.cellFromUTM(724999.999, 4371999.999).id, "14499_87439");
});

test("cell polygon is closed GeoJSON and has 50 m projected sides", function() {
    const cell = grid.cellAtPosition(-0.3763, 39.4699);
    const feature = grid.cellFeature(cell);
    const ring = feature.geometry.coordinates[0];
    assert.equal(feature.geometry.type, "Polygon");
    assert.equal(feature.properties.area, 2500);
    assert.deepEqual(ring[0], ring[4]);
    const projected = ring.map(function(p) { return grid.geoToUTM(p[0], p[1]); });
    for (let n = 0; n < 4; n++) {
        const length = Math.hypot(projected[n+1][0] - projected[n][0], projected[n+1][1] - projected[n][1]);
        assert.ok(Math.abs(length - 50) < 0.001);
    }
    const middle = grid.utmToGeo((cell.column + 0.5) * 50, (cell.row + 0.5) * 50);
    assert.equal(grid.cellAtPosition(middle[0], middle[1]).id, cell.id);
    const neighbour = grid.utmToGeo((cell.column + 1.5) * 50, (cell.row + 0.5) * 50);
    assert.notEqual(grid.cellAtPosition(neighbour[0], neighbour[1]).id, cell.id);
    const leaflet = grid.cellLatLngs(cell);
    assert.equal(leaflet[0][0], ring[0][1]);
    assert.equal(leaflet[0][1], ring[0][0]);
});

test("unsupported coordinates cannot produce claims in the Valencia grid", function() {
    for (const p of [[NaN,39], [Infinity,39], [16,50], [-0.3,-35], [0,39], [-7,39], [-3,85]]) {
        assert.equal(grid.cellAtPosition(p[0],p[1]), null);
    }
});

test("saved IDs must be canonical and bounded", function() {
    assert.equal(grid.cellFromId("14500_87440").id, "14500_87440");
    for (const id of [null, 123, "__proto__", "-1_1", "1.5_1", "01_1", "1_2_3", "20000_0", "1_200000"]) {
        assert.equal(grid.cellFromId(id), null);
    }
});

test("neighbourhood mission starts empty and ignores invalid claim entries", function() {
    assert.equal(grid.neighbourhoodMission({}).claimed, 0);
    assert.equal(grid.neighbourhoodMission({}).center, null);
    const result = grid.neighbourhoodMission({"bad-id": true, "100_100": false, "101_100": true});
    assert.equal(result.claimed, 1);
    assert.equal(result.center.id, "101_100");
});

test("diagonal cells, a straight line and separate groups cannot complete a cross", function() {
    const diagonals = {"100_100": true, "99_99": true, "99_101": true, "101_99": true, "101_101": true};
    assert.equal(grid.neighbourhoodMission(diagonals).claimed, 1);
    const line = {"100_100": true, "101_100": true, "102_100": true, "103_100": true, "104_100": true};
    assert.equal(grid.neighbourhoodMission(line).claimed, 3);
    const separate = {"100_100": true, "101_100": true, "200_200": true, "201_200": true};
    assert.equal(grid.neighbourhoodMission(separate).claimed, 2);
});

test("four arms need a claimed centre and the fifth cell completes the mission", function() {
    const claims = {"100_101": true, "101_100": true, "100_99": true, "99_100": true};
    assert.equal(grid.neighbourhoodMission(claims).claimed, 1);
    claims["100_100"] = true;
    const result = grid.neighbourhoodMission(claims);
    assert.equal(result.claimed, 5);
    assert.equal(result.center.id, "100_100");
    assert.equal(result.cells.length, 5);
    assert.equal(new Set(Array.from(result.cells, cell => cell.id)).size, 5);
});

test("mission target is deterministic across save ordering and resolves ties by column then row", function() {
    const ids = ["200_200", "201_200", "100_101", "101_101", "100_100", "99_100"];
    const forward = Object.fromEntries(ids.map(id => [id, true]));
    const reverse = Object.fromEntries(ids.slice().reverse().map(id => [id, true]));
    assert.equal(grid.neighbourhoodMission(forward).center.id, "100_100");
    assert.equal(grid.neighbourhoodMission(reverse).center.id, "100_100");
    assert.equal(grid.neighbourhoodMission(forward).claimed, 3);
});

test("shape badges require contiguous straight lines and complete blocks", function() {
    const claims = {"99_100": true, "101_100": true, "102_101": true, "103_102": true};
    const progress = () => grid.rewardProgress(claims, grid.neighbourhoodMission(claims));
    assert.equal(progress().line, 1);
    claims["100_100"] = true;
    assert.equal(progress().line, 3);
    assert.equal(progress().square, 2);

    const block = {};
    for (let column = 100; column < 103; column++) {
        for (let row = 100; row < 103; row++) {
            if (column !== 101 || row !== 101) block[column + "_" + row] = true;
        }
    }
    assert.equal(grid.rewardProgress(block, grid.neighbourhoodMission(block)).district, 8);
    assert.equal(grid.rewardProgress(block, grid.neighbourhoodMission(block)).square, 3);
    block["101_101"] = true;
    const complete = grid.rewardProgress(block, grid.neighbourhoodMission(block));
    assert.equal(complete.district, 9);
    assert.equal(complete.square, 4);
});

test("advanced badges distinguish diagonals, side-connected cells and a ring", function() {
    const diagonal = Object.fromEntries(Array.from({length: 4}, (_, i) => [`${100+i}_${100-i}`, true]));
    let progress = grid.rewardProgress(diagonal, grid.neighbourhoodMission(diagonal));
    assert.equal(progress.diagonal, 4);
    assert.equal(progress.line, 1);
    assert.equal(progress.connected, 1);
    const path = Object.fromEntries(Array.from({length: 20}, (_, i) => [`${100+i}_100`, true]));
    progress = grid.rewardProgress(path, grid.neighbourhoodMission(path));
    assert.equal(progress.line, 12);
    assert.equal(progress.connected, 20);
    const ring = {};
    for (let x = 99; x <= 101; x++) {
        for (let y = 99; y <= 101; y++) {
            if (x !== 100 || y !== 100) { ring[`${x}_${y}`] = true; }
        }
    }
    progress = grid.rewardProgress(ring, grid.neighbourhoodMission(ring));
    assert.equal(progress.ring, 8);
    assert.equal(progress.district, 8);
    assert.equal(progress.connected, 8);
});
