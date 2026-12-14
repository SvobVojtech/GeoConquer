const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const {createArena, CAPTURE_DELAY, LIVE_TTL} = require("../scripts/arena.js");

test("private rooms transfer cells once, isolate players and survive a restart", async function(t) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "geoconquer-test-"));
    t.after(() => fs.rmSync(folder, {recursive: true, force: true}));
    const stateFile = path.join(folder, "arena.json");
    let time = 1000;
    let arena = createArena(stateFile, () => time);
    const server = http.createServer((req, res) => arena(req, res, req.url));
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = "http://127.0.0.1:" + server.address().port + "/api/arena/rooms";

    async function request(suffix, body, token) {
        const headers = body ? {"Content-Type": "application/json"} : {};
        if (token) { headers.Authorization = "Bearer " + token; }
        const response = await fetch(base + suffix, {method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body)});
        return {status: response.status, ...(await response.json())};
    }

    const host = await request("", {name: "A"});
    assert.equal(host.status, 201);
    const room = "/" + host.session.code;
    assert.equal((await request(room, undefined)).status, 401);
    assert.equal((await request(room + "/claim", {cell: "14500_87440"}, "bad-token")).status, 401);
    const guest = await request(room + "/join", {name: "B"});
    const outsider = await request("", {name: "C"});
    assert.equal(guest.status, 201);
    assert.equal((await request(room, undefined, outsider.session.token)).status, 401);
    assert.equal((await request(room + "/claim", {cell: "__proto__"}, host.session.token)).status, 400);
    assert.equal(guest.state.players.length, 2);
    assert.ok(guest.state.players.every(player => !Object.hasOwn(player, "token")));

    const cell = "14500_87440";
    const claim = token => request(room + "/claim", {cell}, token);
    const first = await claim(host.session.token);
    assert.equal(first.result, "claimed");
    assert.equal(first.state.players[0].points, 10);
    assert.equal((await claim(host.session.token)).result, "owned");
    time += CAPTURE_DELAY - 1;
    assert.equal((await claim(guest.session.token)).result, "locked");
    time++;
    const results = await Promise.all([claim(guest.session.token), claim(guest.session.token)]);
    assert.deepEqual(results.map(result => result.result).sort(), ["captured", "owned"]);
    const owners = results[0].state.players;
    assert.deepEqual(owners.map(({name, cells, captures, points}) => [name, cells, captures, points]),
        [["B", 1, 1, 15], ["A", 0, 0, 0]]);
    assert.equal((await request("/" + outsider.session.code, undefined, outsider.session.token)).state.cells[cell], undefined);

    const liveCell = "14501_87440";
    const live = member => request(room + "/presence", member, host.session.token);
    const poll = () => request(room, undefined, guest.session.token);
    assert.equal((await request(room + "/presence", {cell: liveCell}, outsider.session.token)).status, 401);
    assert.equal((await live({cell: "invalid"})).status, 400);
    assert.deepEqual((await poll()).state.live, {});
    assert.equal((await live({cell: liveCell})).status, 200);
    const liveResponse = (await poll()).state;
    assert.deepEqual(liveResponse.live, {[host.state.me]: liveCell});
    assert.equal(liveResponse.revision, results[0].state.revision);
    assert.equal(liveResponse.cells[liveCell], undefined);
    assert.ok(!fs.readFileSync(stateFile, "utf8").includes(liveCell));
    assert.deepEqual((await request("/" + outsider.session.code, undefined, outsider.session.token)).state.live, {});
    time += LIVE_TTL;
    assert.deepEqual((await poll()).state.live, {});
    await live({cell: liveCell});
    await live({cell: null});
    assert.deepEqual((await poll()).state.live, {});
    await live({cell: liveCell});

    arena = createArena(stateFile, () => time);
    assert.deepEqual((await poll()).state.live, {});
    assert.equal((await request(room, undefined, host.session.token)).state.cells[cell], guest.state.me);
    time += CAPTURE_DELAY;
    const recapture = await claim(host.session.token);
    assert.equal(recapture.result, "captured");
    assert.deepEqual(recapture.state.players.map(p => p.points), [15, 0]);
    assert.equal((await request(room, undefined, guest.session.token)).state.cells[cell], host.state.me);
});
