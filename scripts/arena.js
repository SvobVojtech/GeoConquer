const fs = require("node:fs");
const path = require("node:path");
const {randomBytes} = require("node:crypto");
const {cellFromId} = require("../www/js/grid.js");

const CAPTURE_DELAY = 30000;
const LIVE_TTL = 12000;
const ROOM_LIMIT = 100;
const PLAYER_LIMIT = 8;
const CELL_LIMIT = 3000;

function reply(response, status, payload) {
    response.writeHead(status, {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"});
    response.end(JSON.stringify(payload));
}

async function readBody(request) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.length;
        if (size > 2048) {
            // Finish draining the request so the client can receive the error.
            chunks.length = 0;
        } else {
            chunks.push(chunk);
        }
    }
    if (size > 2048) { return null; }
    try {
        const body = JSON.parse(Buffer.concat(chunks).toString());
        return body && typeof body === "object" && !Array.isArray(body) ? body : null;
    } catch {
        return null;
    }
}

function createArena(file, now = Date.now) {
    const rooms = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
    const livePositions = new Map();

    function save(code, room) {
        const next = {...rooms, [code]: room};
        fs.mkdirSync(path.dirname(file), {recursive: true});
        fs.writeFileSync(file + ".tmp", JSON.stringify(next), {mode: 0o600});
        fs.renameSync(file + ".tmp", file);
        rooms[code] = room;
    }

    function snapshot(room, player) {
        const cells = {};
        const counts = {};
        const points = {};
        for (const [id, {owner, captured}] of Object.entries(room.cells)) {
            cells[id] = owner;
            counts[owner] = (counts[owner] || 0) + 1;
            points[owner] = (points[owner] || 0) + (captured === true ? 15 : 10);
        }
        const players = room.players.map(({id, name, captures}) => ({
            id, name, captures, cells: counts[id] || 0, points: points[id] || 0
        }));
        players.sort((a, b) => b.points - a.points || b.cells - a.cells || b.captures - a.captures ||
            a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
        const live = {};
        const time = now();
        for (const {id} of players) {
            const position = livePositions.get(id);
            if (!position) { continue; }
            if (position.expiresAt <= time) { livePositions.delete(id); }
            else { live[id] = position.cell; }
        }
        return {revision: room.revision, me: player.id, cells, players, live};
    }

    return async function handleArena(request, response, pathname) {
        const route = /^\/api\/arena\/rooms(?:\/([A-F0-9]{10})(?:\/(join|claim|presence))?)?$/.exec(pathname);
        if (!route) { return reply(response, 404, {error: "Arena route not found."}); }
        const [, code, action] = route;
        const post = request.method === "POST";
        const create = post && !code;
        const join = post && action === "join";
        const claim = post && action === "claim";
        const presence = post && action === "presence";
        const poll = request.method === "GET" && code && !action;
        if (!create && !join && !claim && !presence && !poll) {
            return reply(response, 405, {error: "Unsupported Arena request."});
        }
        const body = post ? await readBody(request) : null;
        if (post && !body) { return reply(response, 400, {error: "Invalid Arena request."}); }
        // Read and mutate the latest room after the last await. Simultaneous
        // claims therefore commit one at a time against the same owner state.
        const room = rooms[code];
        if (code && !room) { return reply(response, 404, {error: "Room not found. Check the code."}); }

        if (create || join) {
            const name = typeof body.name === "string" ? body.name.trim() : "";
            if (!name || name.length > 24 || /[\x00-\x1f\x7f]/.test(name)) {
                return reply(response, 400, {error: "Enter a name between 1 and 24 characters."});
            }
            if (create && Object.keys(rooms).length >= ROOM_LIMIT) {
                return reply(response, 409, {error: "This server has reached its room limit."});
            }
            if (join && room.players.length >= PLAYER_LIMIT) {
                return reply(response, 409, {error: "This room is full."});
            }
            let roomCode = code;
            if (create) {
                do { roomCode = randomBytes(5).toString("hex").toUpperCase(); } while (rooms[roomCode]);
            }
            const player = {id: randomBytes(8).toString("hex"), token: randomBytes(24).toString("hex"), name, captures: 0};
            const next = room ? {...room, revision: room.revision + 1, players: [...room.players, player]} :
                {revision: 1, players: [player], cells: {}};
            save(roomCode, next);
            return reply(response, 201, {session: {code: roomCode, token: player.token}, state: snapshot(next, player)});
        }

        const player = room.players.find(member => request.headers.authorization === "Bearer " + member.token);
        if (!player) { return reply(response, 401, {error: "Join this room to play."}); }
        if (poll) { return reply(response, 200, {state: snapshot(room, player)}); }

        if (presence && body.cell === null) {
            livePositions.delete(player.id);
            return reply(response, 200, {ok: true});
        }
        const cell = cellFromId(body.cell);
        if (!cell) { return reply(response, 400, {error: "Invalid grid cell."}); }
        if (presence) {
            livePositions.set(player.id, {cell: cell.id, expiresAt: now() + LIVE_TTL});
            return reply(response, 200, {ok: true});
        }
        const previous = room.cells[cell.id];
        if (previous && previous.owner === player.id) {
            return reply(response, 200, {result: "owned", state: snapshot(room, player)});
        }
        const time = now();
        if (previous && previous.capturedAt + CAPTURE_DELAY > time) {
            return reply(response, 200, {result: "locked", state: snapshot(room, player)});
        }
        if (!previous && Object.keys(room.cells).length >= CELL_LIMIT) {
            return reply(response, 409, {error: "This room has reached its territory limit."});
        }
        const next = {
            revision: room.revision + 1,
            players: previous ? room.players.map(member => member.id === player.id ?
                {...member, captures: member.captures + 1} : member) : room.players,
            cells: {...room.cells, [cell.id]: {owner: player.id, capturedAt: time, captured: Boolean(previous)}}
        };
        save(code, next);
        return reply(response, 200, {result: previous ? "captured" : "claimed", state: snapshot(next, player)});
    };
}

module.exports = {createArena, CAPTURE_DELAY, LIVE_TTL};
