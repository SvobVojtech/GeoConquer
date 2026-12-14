/* Private room play uses the same grid and GPS watch as Explore. */
var Arena = (function() {
    var storage = "geoconquer-arena-v1";
    var session = null;
    var snapshot = null;
    var playing = false;
    var overlays = new Map();
    var syncTimer = null;
    var requestPending = false;
    var lastCell = null;
    var pendingCell = null;
    var activeClaim = null;
    var shareLive = false;
    var liveFix = null;
    var liveCellSent = null;
    var liveSentAt = 0;
    var liveRequest = Promise.resolve();
    var livePlayers = {};
    var liveMarkers = new Map();
    var loss = null;
    var byId = function(id) { return document.getElementById(id); };

    async function request(suffix, body, member, keepalive) {
        var headers = {};
        if (body) { headers["Content-Type"] = "application/json"; }
        if (member) { headers.Authorization = "Bearer " + member.token; }
        var response = await fetch("/api/arena/rooms" + suffix, {
            method: body ? "POST" : "GET", headers: headers,
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(7000), keepalive: Boolean(keepalive)
        });
        if (response.headers.get("Content-Type")?.includes("application/json")) {
            var result = await response.json();
            if (response.ok) { return result; }
            var error = new Error(result.error);
            error.status = response.status;
            throw error;
        }
        throw new Error("Arena needs the GeoConquer game server.");
    }

    function store() {
        try {
            if (session) {
                localStorage.setItem(storage, JSON.stringify({session: session, playing: playing, shareLive: shareLive}));
            }
            else { localStorage.removeItem(storage); }
        } catch {
            return false;
        }
        return true;
    }

    function render() {
        byId("arena-lobby").hidden = !session;
        byId("arena-form").hidden = !!session;
        byId("arena-solo").hidden = !playing;
        byId("arena-stats").hidden = !playing;
        byId("solo-stats").hidden = playing;
        byId("arena-indicator").hidden = !playing;
        byId("player-level").hidden = playing;
        byId("rival-legend").hidden = !playing;
        byId("arena-ranking").hidden = !playing;
        byId("arena-share-live").checked = shareLive;
        byId("mission-target").disabled = playing || missionProgress.center === null;
        byId("arena-map").textContent = playing ? "Return to arena map" : "Play in this arena";
        map.getPane("territory").hidden = playing;
        if (session) { byId("arena-code-display").textContent = session.code; }
        var state = playing ? snapshot : null;
        for (var [id, layer] of overlays) {
            if (state?.cells[id] === layer.owner) { continue; }
            map.removeLayer(layer.polygon);
            overlays.delete(id);
        }
        if (state) {
            for (var [cellId, owner] of Object.entries(state.cells)) {
                if (overlays.has(cellId)) { continue; }
                var cell = cellFromId(cellId);
                if (!cell) { continue; }
                var yours = owner === state.me;
                var polygon = L.polygon(cellLatLngs(cell), {
                    pane: "arena-territory", color: yours ? "#14684e" : "#92391e", weight: 2.5,
                    fillColor: yours ? "#44e999" : "#fa815f", fillOpacity: 0.66, interactive: false
                }).addTo(map);
                overlays.set(cellId, {polygon: polygon, owner: owner});
            }
        }
        var list = byId("arena-standings");
        list.replaceChildren();
        var you = snapshot?.players.find(function(player) { return player.id === snapshot.me; });
        var rank = snapshot ? snapshot.players.indexOf(you) + 1 : 0;
        byId("arena-ranking").disabled = !rank;
        byId("arena-ranking").textContent = rank ? "#" + rank + " · " + you.points + " pts" : "Standings";
        byId("arena-owned").textContent = you?.cells || 0;
        byId("arena-captures").textContent = you?.captures || 0;
        byId("arena-badge-progress").textContent = you?.captures >= 1 ?
            "Turn the Tide unlocked" : "Turn the Tide · Take one cell from a rival";
        for (var player of snapshot?.players || []) {
            var row = document.createElement("li");
            var name = document.createElement("strong");
            var score = document.createElement("span");
            name.textContent = player.name + (player.id === snapshot.me ? " (you)" : "");
            score.textContent = player.points + " pts · " + player.cells + (player.cells === 1 ? " cell" : " cells") +
                " · " + player.captures + (player.captures === 1 ? " capture" : " captures");
            row.append(name, score);
            list.appendChild(row);
        }
        byId("arena-loss").hidden = !playing || !loss;
        byId("arena-loss-text").textContent = loss ? loss.name + " took one of your cells." : "";
        drawGrid();
    }

    function applyState(state) {
        if (snapshot && state.revision <= snapshot.revision) { return; }
        if (playing && snapshot) {
            var lost = Object.keys(snapshot.cells).find(function(id) {
                return snapshot.cells[id] === snapshot.me && state.cells[id] && state.cells[id] !== state.me;
            });
            if (lost) {
                var rival = state.players.find(function(player) { return player.id === state.cells[lost]; });
                loss = {cell: lost, name: rival?.name || "A rival"};
            } else if (loss && state.cells[loss.cell] === state.me) {
                loss = null;
            }
        }
        snapshot = state;
        render();
    }

    function status(message) { byId("arena-status").textContent = message; }

    function cellCentre(cell) {
        var position = utmToGeo((cell.column + 0.5) * cellSize, (cell.row + 0.5) * cellSize);
        return [position[1], position[0]];
    }

    function renderLive() {
        var visible = new Set();
        if (playing && snapshot) {
            for (var player of snapshot.players) {
                if (player.id === snapshot.me) { continue; }
                var cell = cellFromId(livePlayers[player.id]);
                if (!cell) { continue; }
                visible.add(player.id);
                var current = liveMarkers.get(player.id);
                if (current?.cell === cell.id) { continue; }
                if (current) {
                    current.marker.setLatLng(cellCentre(cell));
                    current.cell = cell.id;
                    continue;
                }
                var name = document.createElement("span");
                name.textContent = player.name;
                var marker = L.circleMarker(cellCentre(cell), {
                    pane: "arena-players", radius: 7, color: "white", weight: 2,
                    fillColor: "#ac3bf2", fillOpacity: 1, interactive: false
                }).bindTooltip(name, {
                    permanent: true, direction: "top", offset: [0, -9], className: "arena-player-name"
                }).addTo(map);
                liveMarkers.set(player.id, {cell: cell.id, marker: marker});
            }
        }
        for (var [id, live] of liveMarkers) {
            if (visible.has(id)) { continue; }
            map.removeLayer(live.marker);
            liveMarkers.delete(id);
        }
    }

    function sendLiveCell(cell) {
        var member = session;
        var sentAt = Date.now();
        liveCellSent = cell;
        liveSentAt = sentAt;
        // A stop/opt-out goes after any in-flight report. Queued old fixes
        // are skipped if a newer one arrived or the patrol already stopped.
        liveRequest = liveRequest.then(function() {
            if (cell !== null && (session !== member || !shareLive || !playing || !tracking ||
                    liveFix?.cell !== cell || Date.now() - liveFix.time > 30000)) { return; }
            return request("/" + member.code + "/presence", {cell: cell}, member, cell === null);
        }).catch(function() {
            if (session === member && liveSentAt === sentAt) { liveSentAt = 0; }
        });
    }

    function refreshLive() {
        if (!session || !shareLive || !playing || !tracking) { return; }
        if (!liveFix || Date.now() - liveFix.time > 30000) {
            if (liveCellSent !== null) { sendLiveCell(null); }
            return;
        }
        if (liveFix.cell !== liveCellSent || Date.now() - liveSentAt >= 4000) {
            sendLiveCell(liveFix.cell);
        }
    }

    function stopSharing() {
        liveFix = null;
        if (session && liveCellSent !== null) { sendLiveCell(null); }
    }

    function resetPatrol() {
        lastCell = null;
        pendingCell = null;
        stopSharing();
    }

    function setPlaying(enabled) {
        if (playing !== enabled) {
            if (tracking) { stopTracking(); }
            else { resetPatrol(); }
            playing = enabled;
            if (!enabled) { loss = null; }
            hideMissionTarget();
        }
        store();
        render();
        renderLive();
    }

    function clearRoom(message) {
        window.clearTimeout(syncTimer);
        stopSharing();
        session = null;
        snapshot = null;
        shareLive = false;
        livePlayers = {};
        setPlaying(false);
        status(message);
    }

    async function sync() {
        var member = session;
        if (!member) { return; }
        refreshLive();
        try {
            var result = await request("/" + member.code, null, member);
            if (member !== session) { return; }
            applyState(result.state);
            livePlayers = result.state.live || {};
            renderLive();
            status("Room connected.");
        } catch (error) {
            if (member !== session) { return; }
            if (error.status === 401 || error.status === 404) {
                clearRoom("The saved room is unavailable. Create or join a room.");
            } else {
                livePlayers = {};
                renderLive();
                status("Connection interrupted. Retrying…");
            }
        } finally {
            if (member === session) { syncTimer = window.setTimeout(sync, 2200); }
        }
    }

    async function join(event) {
        event.preventDefault();
        if (session || requestPending) { return; }
        var code = byId("arena-code").value.trim().toUpperCase();
        var joining = event.submitter?.value === "join";
        if (joining && !/^[A-F0-9]{10}$/.test(code)) {
            status("Enter the 10-character room code.");
            return;
        }
        requestPending = true;
        byId("arena-form").querySelectorAll("button").forEach(function(button) { button.disabled = true; });
        try {
            var result = await request(joining ? "/" + code + "/join" : "", {name: byId("arena-name").value.trim()});
            session = result.session;
            snapshot = result.state;
            livePlayers = result.state.live || {};
            setPlaying(true);
            status(store() ? "Room connected." : "Room connected for this visit. Browser storage is unavailable.");
            openScreen("explore");
            showStatus("Arena ready. Start a patrol to claim cells.");
            syncTimer = window.setTimeout(sync, 2200);
        } catch (error) {
            status(error.message || "Cannot reach the Arena server.");
        } finally {
            requestPending = false;
            byId("arena-form").querySelectorAll("button").forEach(function(button) { button.disabled = false; });
        }
    }

    async function claimPending() {
        if (!pendingCell || activeClaim || !playing || !tracking || !session) { return; }
        var member = session;
        var cell = pendingCell;
        var watch = trackingSession;
        var claim = {};
        pendingCell = null;
        activeClaim = claim;
        try {
            var result = await request("/" + member.code + "/claim", {cell: cell}, member);
            if (member !== session) { return; }
            applyState(result.state);
            if (!playing || !tracking || trackingSession !== watch) { return; }
            if (result.result === "captured") {
                showStatus("Rival territory captured!");
                var you = result.state.players.find(function(player) { return player.id === result.state.me; });
                if (you.captures === 1) { announceReward("Arena badge unlocked", "Turn the Tide", "flag"); }
            } else {
                showStatus({
                    claimed: "Arena cell claimed.",
                    locked: "Rival cell is protected for 30 seconds. Come back to capture it.",
                    owned: "You own this cell. Walk into another one."
                }[result.result]);
            }
        } catch {
            if (member === session && playing && tracking && trackingSession === watch) {
                if (lastCell === cell) { lastCell = null; }
                showStatus("Arena claim paused. Waiting for a connection.");
            }
        } finally {
            if (activeClaim === claim) {
                activeClaim = null;
                claimPending();
            }
        }
    }

    function init() {
        if (window.cordova) { byId("nav-arena").hidden = true; return; }
        byId("arena-form").addEventListener("submit", join);
        byId("arena-map").addEventListener("click", function() { setPlaying(true); openScreen("explore"); });
        byId("arena-solo").addEventListener("click", function() { setPlaying(false); openScreen("explore"); });
        byId("arena-leave").addEventListener("click", function() { clearRoom("Create or join a room to play."); });
        byId("arena-ranking").addEventListener("click", function() { openScreen("arena"); });
        byId("arena-share-live").addEventListener("change", function(event) {
            shareLive = event.target.checked;
            if (!shareLive) { stopSharing(); }
            store();
        });
        byId("arena-show-loss").addEventListener("click", function() {
            var cell = cellFromId(loss?.cell);
            if (!cell) { return; }
            followPosition = false;
            map.setView(cellCentre(cell), 18, {animate: false});
            loss = null;
            byId("arena-loss").hidden = true;
        });
        byId("arena-dismiss-loss").addEventListener("click", function() {
            loss = null;
            byId("arena-loss").hidden = true;
        });
        try {
            var saved = JSON.parse(localStorage.getItem(storage) || "null");
            if (saved && /^[A-F0-9]{10}$/.test(saved.session?.code) && /^[a-f0-9]{48}$/.test(saved.session?.token)) {
                session = saved.session;
                playing = saved.playing === true;
                shareLive = saved.shareLive === true;
                render();
                sync();
            }
        } catch {
            status("Browser room storage is unavailable.");
        }
    }

    return {
        init: init,
        active: function() { return playing; },
        hasCell: function(id) { return Boolean(snapshot?.cells[id]); },
        resetPatrol: resetPatrol,
        claim: function(cell, timestamp) {
            if (shareLive) {
                liveFix = {cell: cell.id, time: timestamp};
                refreshLive();
            }
            if (lastCell === cell.id) { return; }
            lastCell = pendingCell = cell.id;
            claimPending();
        }
    };
})();
