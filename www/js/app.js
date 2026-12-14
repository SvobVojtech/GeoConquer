var map;
var watchID = null;
var tracking = false;
var trackingSession = 0; // Ignore callbacks left over from an earlier watch.
var requestingLocationPermission = false;
var locationPermissionDenied = false;
var point = {type: "Feature", geometry: {type: "Point", coordinates: []}, properties: {}};
var playerMarker = null;
var accuracyCircle = null;
var gridPolygons = [];
var claimedCells = {}; // One entry per stable column_row ID.
var claimedPolygons = {};
var xpPerCell = 10;
var xpPerLevel = 100;
var missionProgress = {claimed: 0, center: null, cells: []};
var missionVisible = false;
var missionPolygons = [];
var unlockedBadges = new Set();
var rewardQueue = [];
var rewardTimer = null;
var storageKey = "geoconquer-progress-v1";
var storageBlocked = false;
var appReady = false;
var playArea = [39.4699, -0.3763];
var lastPlayablePosition = null;
var waitingForPlayableFix = true;
var followPosition = true;
var geolocationOptions = {enableHighAccuracy: true, timeout: 10000, maximumAge: 0};
var gameScreens = ["explore", "missions", "badges", "arena"];

function onDeviceReady() {
    if (appReady) { return; }
    appReady = true;
    map = L.map("map", {maxZoom: 19, zoomControl: false});
    L.control.zoom({position: "topright"}).addTo(map);
    ["grid", "territory", "arena-territory", "mission", "arena-players", "position"].forEach(function(pane, index) {
        map.createPane(pane).style.zIndex = 410 + index * 10;
    });
    var osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    });
    osm.on("tileerror", function() { setMapWarning(true); });
    osm.on("tileload", function() { setMapWarning(false); });
    map.setView(playArea, 17); // Display only. Never a player position.
    osm.addTo(map);
    buildBadgeCollection();
    loadProgress();
    updateProgress();
    drawGrid();
    map.on("moveend", drawGrid);
    map.on("dragstart", function() { followPosition = false; });
    gameScreens.forEach(function(screen) {
        document.getElementById("nav-" + screen).addEventListener("click", function() { openScreen(screen); });
    });
    document.getElementById("start").addEventListener("click", startTracking);
    document.getElementById("stop").addEventListener("click", stopTracking);
    document.getElementById("center").addEventListener("click", centerMap);
    document.getElementById("grid-recover").addEventListener("click", recoverGrid);
    document.getElementById("mission-target").addEventListener("click", showMissionTarget);
    document.getElementById("hide-target").addEventListener("click", hideMissionTarget);
    document.getElementById("mission-explore").addEventListener("click", function() { openScreen("explore"); });
    document.getElementById("reward-close").addEventListener("click", dismissReward);
    Arena.init();
    // This prototype tracks only while visible, with an explicit restart.
    // Pause active watches when hidden. The Android permission prompt runs
    // before tracking begins and can temporarily hide the WebView.
    document.addEventListener("visibilitychange", function() {
        if (document.hidden) { pauseTracking(); }
    });
    window.addEventListener("pagehide", pauseTracking);
    updateButtons();
    showStatus(Arena.active() ? "Arena ready. Start a patrol to claim cells." : "Walk into new cells to expand your territory.");
}

function setMapWarning(unavailable) {
    var warning = document.getElementById("map-warning");
    warning.hidden = !unavailable;
    warning.textContent = unavailable ? "Street map tiles unavailable. You can still claim cells." : "";
}

function openScreen(screen) {
    var target = document.getElementById(screen + "-view");
    if (!target.hidden) { return; }
    gameScreens.forEach(function(name) {
        document.getElementById(name + "-view").hidden = name !== screen;
        var button = document.getElementById("nav-" + name);
        if (name === screen) { button.setAttribute("aria-current", "page"); }
        else { button.removeAttribute("aria-current"); }
    });
    window.scrollTo(0, 0);
    if (screen === "explore") {
        document.getElementById("nav-explore").focus({preventScroll: true});
        map.invalidateSize({pan: false});
        updateCamera();
        drawGrid();
    } else {
        document.getElementById(screen + "-title").focus({preventScroll: true});
    }
}

function updateButtons() {
    var start = document.getElementById("start");
    var stop = document.getElementById("stop");
    start.hidden = tracking;
    start.disabled = tracking || requestingLocationPermission;
    var startLabel = locationPermissionDenied ? "Try again" : "Start patrol";
    if (requestingLocationPermission) { startLabel = "Waiting for permission…"; }
    document.getElementById("start-label").textContent = startLabel;
    stop.hidden = stop.disabled = !tracking;
    document.getElementById("center").disabled = false;
    document.getElementById("center-label").textContent = lastPlayablePosition ? "Find me" : "Valencia";
    var indicator = document.getElementById("tracking-state");
    indicator.classList.toggle("active", tracking);
    indicator.textContent = tracking ? (waitingForPlayableFix ? "Finding GPS" : "On patrol") : "Off patrol";
}

function startTracking() {
    if (tracking || requestingLocationPermission) { return; }
    if (!navigator.geolocation) {
        showStatus("Geolocation is unavailable. Use HTTPS or localhost in a supported browser.");
        return;
    }
    if (!window.cordova || cordova.platformId !== "android") {
        startLocationWatch();
        return;
    }

    requestingLocationPermission = true;
    updateButtons();
    showStatus("Allow precise location to claim cells during a patrol.");
    // The pinned Cordova geolocation plugin uses this native action before a watch.
    cordova.exec(function() {
        requestingLocationPermission = false;
        locationPermissionDenied = false;
        if (document.hidden) {
            updateButtons();
            showStatus("Location allowed. Tap Start patrol to begin.");
            return;
        }
        startLocationWatch();
    }, function() {
        requestingLocationPermission = false;
        showLocationPermissionDenied();
    }, "Geolocation", "getPermission", [geolocationOptions.enableHighAccuracy]);
}

function startLocationWatch() {
    locationPermissionDenied = false;
    tracking = true;
    waitingForPlayableFix = true;
    followPosition = true;
    Arena.resetPatrol();
    hideMissionTarget();
    trackingSession++;
    var session = trackingSession;
    updateButtons();
    showStatus("Finding GPS…");
    try {
        watchID = navigator.geolocation.watchPosition(function(position) {
            if (tracking && session === trackingSession) { geolocationSuccess(position); }
        }, function(error) {
            if (tracking && session === trackingSession) { geolocationError(error); }
        }, geolocationOptions);
    } catch (error) {
        stopTracking();
        showStatus("Cannot start GPS. Check location permissions and use HTTPS or localhost.");
    }
}

function stopTracking() {
    tracking = false;
    trackingSession++;
    Arena.resetPatrol();
    if (watchID !== null) {
        navigator.geolocation.clearWatch(watchID); // Watch ID 0 is valid.
        watchID = null;
    }
    updateButtons();
    showStatus("Patrol ended. Your territory is still on the map.");
}

function pauseTracking() {
    if (tracking) {
        stopTracking();
        showStatus("Patrol paused. Tap Start patrol to continue.");
    }
}

function geolocationSuccess(position) {
    if (!tracking) { return; }
    var longitude = position.coords.longitude;
    var latitude = position.coords.latitude;
    var accuracy = position.coords.accuracy;
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude) ||
            Math.abs(longitude) > 180 || Math.abs(latitude) > 90 ||
            !Number.isFinite(accuracy) || accuracy < 0) {
        showStatus("Invalid GPS position received. Waiting for another fix.");
        return;
    }
    // New guard: never claim from an old cached position.
    if (!Number.isFinite(position.timestamp) || Date.now() - position.timestamp > 30000 ||
            position.timestamp > Date.now() + 5000) {
        showStatus("Old GPS position ignored. Waiting for a fresh fix.");
        return;
    }
    point.geometry.coordinates = [longitude, latitude];
    point.properties = {accuracy: accuracy, timestamp: position.timestamp};
    document.getElementById("coordinates-text").textContent = formatCoordinates();
    var latLng = [latitude, longitude];
    var cell = cellAtPosition(longitude, latitude);
    document.getElementById("current-cell").textContent = "Current cell: " + (cell ? cell.id : "outside play area");
    if (!cell) {
        showStatus("You’re outside the play area (UTM zone 30N). Tap Valencia or Find me to view your territory.");
        return;
    }
    if (playerMarker === null) {
        accuracyCircle = L.circle(latLng, {
            pane: "position", radius: accuracy, weight: 2, color: "#1278c3", fillOpacity: 0.10, interactive: false
        }).addTo(map);
        playerMarker = L.circleMarker(latLng, {
            pane: "position", radius: 7, weight: 3, color: "white", fillColor: "#087ac8", fillOpacity: 1,
            interactive: false
        }).addTo(map);
    } else {
        playerMarker.setLatLng(latLng);
        accuracyCircle.setLatLng(latLng).setRadius(accuracy);
    }
    if (accuracy > cellSize) {
        showStatus("Waiting for GPS accuracy of 50 m or better to claim this cell.");
    } else {
        lastPlayablePosition = latLng;
        updateCamera();
        updateButtons();
        if (Arena.active()) {
            Arena.claim(cell, position.timestamp);
            playerMarker.bringToFront();
            return;
        }
        var previousCount = Object.keys(claimedCells).length;
        var previousMissionCount = missionProgress.claimed;
        var previousBadges = unlockedBadges;
        if (claimCell(cell)) {
            showStatus("Cell claimed  ·  +" + xpPerCell + " XP");
            if (previousMissionCount < 5 && missionProgress.claimed === 5) {
                announceReward("Mission complete", "Neighbourhood Explorer", "flag");
            }
            for (var achievement of achievements) {
                if (unlockedBadges.has(achievement.id) && !previousBadges.has(achievement.id)) {
                    announceReward("Badge unlocked", achievement.name, achievement.icon);
                }
            }
            var level = Math.floor((previousCount + 1) * xpPerCell / xpPerLevel) + 1;
            if (level > Math.floor(previousCount * xpPerCell / xpPerLevel) + 1) {
                announceReward("Level up", "Level " + level, "strike");
            }
        } else {
            // Retry saving after a temporary storage failure, even in the same cell.
            saveProgress();
            showStatus("You own this cell. Walk into an unclaimed one.");
        }
    }
    playerMarker.bringToFront();
}

function geolocationError(error) {
    switch (error.code) {
        case 1:
            stopTracking();
            showLocationPermissionDenied();
            break;
        case 2:
            showStatus("Position unavailable. Enable device location and move outdoors. Still waiting for GPS.");
            break;
        case 3:
            showStatus("GPS timed out. Check location settings or end the patrol to retry.");
            break;
        default:
            showStatus("Location error. Check device location settings; tap Stop and Start to retry.");
    }
}

function showLocationPermissionDenied() {
    locationPermissionDenied = true;
    updateButtons();
    var steps = window.cordova && cordova.platformId === "android"
        ? "Tap Try again. If Android doesn’t ask, allow precise location in Settings → Apps → " + document.title + " → Permissions."
        : "Allow location in your browser’s site settings, then tap Try again.";
    showStatus("Location permission denied. " + steps, true);
}

function formatCoordinates() {
    return "Lat " + point.geometry.coordinates[1].toFixed(6) +
        " · Lon " + point.geometry.coordinates[0].toFixed(6) +
        " · Accuracy ±" + point.properties.accuracy.toFixed(0) + " m";
}

function centerMap() {
    followPosition = true;
    map.setView(lastPlayablePosition || playArea, 17, {animate: false});
}

function updateCamera() {
    if (!lastPlayablePosition || !followPosition || !tracking || document.getElementById("explore-view").hidden) { return; }
    if (waitingForPlayableFix) {
        waitingForPlayableFix = false;
        map.setView(lastPlayablePosition, 17, {animate: false});
    } else if (!map.getBounds().pad(-0.22).contains(lastPlayablePosition)) {
        map.panTo(lastPlayablePosition, {animate: false});
    }
}

function recoverGrid() {
    var center = map.getCenter();
    if (!isInGridRegion(center.lng, center.lat)) {
        centerMap();
    } else {
        map.setZoom(17, {animate: false});
    }
}

function showStatus(message, isError) {
    var status = document.getElementById("status");
    status.textContent = message;
    status.classList.toggle("status-error", Boolean(isError));
}

// New GeoConquer behaviour: cell IDs, claiming and statistics.
function claimCell(cell) {
    if (Object.prototype.hasOwnProperty.call(claimedCells, cell.id)) { return false; }
    claimedCells[cell.id] = true;
    drawClaimedCell(cell);
    updateProgress();
    saveProgress();
    return true;
}

function drawClaimedCell(cell) {
    // L.polygon() is demonstrated in example_12_entities / mobile.js.
    claimedPolygons[cell.id] = L.polygon(cellLatLngs(cell), {
        pane: "territory", color: "#14684e", weight: 2.5, fillColor: "#44e999", fillOpacity: 0.58,
        interactive: false
    }).addTo(map);
}

function updateProgress() {
    var count = Object.keys(claimedCells).length;
    document.getElementById("cell-count").textContent = count.toLocaleString("en-GB");
    document.getElementById("claimed-area").textContent = (count * cellSize * cellSize).toLocaleString("en-GB");
    // Derive XP from unique claims, so older saves work without a migration.
    var xp = count * xpPerCell;
    var level = Math.floor(xp / xpPerLevel) + 1;
    var levelXP = xp % xpPerLevel;
    document.getElementById("player-level").textContent = "Level " + level.toLocaleString("en-GB");
    document.getElementById("total-xp").textContent = xp.toLocaleString("en-GB");
    document.getElementById("level-progress").max = xpPerLevel;
    document.getElementById("level-progress").value = levelXP;
    document.getElementById("next-level").textContent = levelXP + " / " + xpPerLevel +
        " XP to level " + (level + 1).toLocaleString("en-GB");
    missionProgress = neighbourhoodMission(claimedCells);
    updateAchievements(rewardProgress(claimedCells, missionProgress));
    updateMission();
}

function updateMission() {
    var complete = missionProgress.claimed === 5;
    document.getElementById("mission-badge").textContent = complete ? "Complete!" : missionProgress.claimed + " / 5";
    document.getElementById("mission-progress").value = missionProgress.claimed;
    document.getElementById("mission-status").textContent = complete ?
        "Cross completed. Your Local Legend badge is in your collection." :
        (missionProgress.center ? missionProgress.claimed + " of 5 cells claimed" : "Claim any cell to start the mission.");
    document.getElementById("mission-target").disabled = missionProgress.center === null || Arena.active();
    if (missionVisible) { drawMissionTarget(); }
}

function drawMissionTarget() {
    for (var index = 0; index < missionPolygons.length; index++) {
        map.removeLayer(missionPolygons[index]);
    }
    missionPolygons = [];
    if (!missionVisible) { return; }
    for (var count = 0; count < missionProgress.cells.length; count++) {
        missionPolygons.push(L.polygon(cellLatLngs(missionProgress.cells[count]), {
            pane: "mission", color: "#a44b08", weight: 3, dashArray: "6 4", fillColor: "#ffc26b",
            fillOpacity: claimedCells[missionProgress.cells[count].id] ? 0 : 0.28, interactive: false
        }).addTo(map));
    }
    if (playerMarker) { playerMarker.bringToFront(); }
}

function showMissionTarget() {
    if (!missionProgress.center || Arena.active()) { return; }
    followPosition = false;
    openScreen("explore");
    missionVisible = true;
    document.getElementById("hide-target").hidden = false;
    drawMissionTarget();
    map.fitBounds(L.featureGroup(missionPolygons).getBounds(), {padding: [30, 58], maxZoom: 18, animate: false});
    drawGrid();
}

function hideMissionTarget() {
    if (!missionVisible) { return; }
    missionVisible = false;
    document.getElementById("hide-target").hidden = true;
    drawMissionTarget();
    drawGrid();
}

function buildBadgeCollection() {
    var collection = document.getElementById("achievements");
    for (var badge of achievements) {
        var card = document.createElement("article");
        card.className = "badge-card";
        card.id = "achievement-" + badge.id;
        // Icons are local symbols. The badge catalogue is defined in rewards.js.
        var icon = document.createElement("div");
        icon.className = "badge-icon";
        var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("class", "icon");
        svg.setAttribute("aria-hidden", "true");
        var symbol = document.createElementNS("http://www.w3.org/2000/svg", "use");
        symbol.setAttribute("href", "#icon-" + badge.icon);
        svg.appendChild(symbol);
        icon.appendChild(svg);
        var title = document.createElement("h3");
        title.textContent = badge.name;
        var description = document.createElement("p");
        description.textContent = badge.description;
        var status = document.createElement("span");
        status.className = "achievement-status";
        card.append(icon, title, description, status);
        collection.appendChild(card);
    }
}

function updateAchievements(progress) {
    unlockedBadges = new Set();
    var next = null;
    var nearest = -1;
    for (var achievement of achievements) {
        var value = progress[achievement.measure];
        var earned = value >= achievement.goal;
        var item = document.getElementById("achievement-" + achievement.id);
        item.classList.toggle("unlocked", earned);
        item.querySelector(".achievement-status").textContent = earned ? "Unlocked" : value + " / " + achievement.goal;
        if (earned) { unlockedBadges.add(achievement.id); }
        else if (value / achievement.goal > nearest) {
            next = achievement;
            nearest = value / achievement.goal;
        }
    }
    document.getElementById("achievement-summary").textContent = unlockedBadges.size +
        " / " + achievements.length + " badges unlocked";
    document.getElementById("next-badge").hidden = !next;
    if (next) {
        var meter = document.getElementById("next-badge-progress");
        meter.max = next.goal;
        meter.value = progress[next.measure];
        document.getElementById("next-badge-title").textContent =
            next.name + " · " + meter.value + " / " + next.goal;
    }
}

function announceReward(kind, title, icon) {
    rewardQueue.push({kind: kind, title: title, icon: icon});
    if (rewardTimer === null) { showNextReward(); }
}

function showNextReward() {
    var toast = document.getElementById("reward-toast");
    var reward = rewardQueue.shift();
    toast.hidden = !reward;
    if (!reward) { return; }
    document.getElementById("reward-symbol").setAttribute("href", "#icon-" + reward.icon);
    document.getElementById("reward-kind").textContent = reward.kind;
    document.getElementById("reward-title").textContent = reward.title;
    rewardTimer = window.setTimeout(dismissReward, 4500);
}

function dismissReward() {
    window.clearTimeout(rewardTimer);
    rewardTimer = null;
    showNextReward();
}

function gridMessage(message, action) {
    var note = document.getElementById("grid-note");
    var button = document.getElementById("grid-recover");
    note.textContent = message;
    note.hidden = !message;
    button.textContent = action || "Show grid";
    button.hidden = !action;
}

function drawGrid() {
    if (document.getElementById("explore-view").hidden) { return; }
    for (var count = 0; count < gridPolygons.length; count++) {
        map.removeLayer(gridPolygons[count]);
    }
    gridPolygons = [];
    gridMessage(missionVisible ? "Orange: mission target" : "");
    var bounds = map.getBounds();
    var west = Math.max(-6, bounds.getWest());
    var east = Math.min(-0.000000001, bounds.getEast());
    var south = Math.max(0, bounds.getSouth());
    var north = Math.min(84, bounds.getNorth());
    if (west > east || south > north) {
        gridMessage("You’re viewing outside the play area.", "Back to play area");
        return;
    }
    if (map.getZoom() < 16) {
        gridMessage("Zoom in to see the grid.", "Show grid");
        return;
    }
    var corners = [geoToUTM(west, south), geoToUTM(east, south), geoToUTM(east, north), geoToUTM(west, north)];
    var columns = corners.map(function(p) { return Math.floor(p[0] / cellSize); });
    var rows = corners.map(function(p) { return Math.floor(p[1] / cellSize); });
    var minColumn = Math.min.apply(null, columns);
    var maxColumn = Math.max.apply(null, columns);
    var minRow = Math.min.apply(null, rows);
    var maxRow = Math.max.apply(null, rows);
    // Keep panning responsive on phones. This only limits drawing, never claims.
    if ((maxColumn - minColumn + 1) * (maxRow - minRow + 1) > 800) {
        gridMessage("Zoom in to see the grid.", "Show grid");
        return;
    }
    for (var column = minColumn; column <= maxColumn; column++) {
        for (var row = minRow; row <= maxRow; row++) {
            var cell = {id: column + "_" + row, column: column, row: row};
            if (Arena.active() ? Arena.hasCell(cell.id) : claimedCells[cell.id]) { continue; }
            var polygon = L.polygon(cellLatLngs(cell), {
                pane: "grid", color: "#243f3a", weight: 1.5, opacity: 0.76, fillColor: "#e9f9ea",
                fillOpacity: 0.1, interactive: false
            }).addTo(map);
            gridPolygons.push(polygon);
        }
    }
}

// New persistence method. JSON.parse/stringify are used in the class examples;
// localStorage itself is an addition for automatic browser + Android saving.
function storageMessage(message, warning) {
    var element = document.getElementById("storage-status");
    element.textContent = message;
    var alert = document.getElementById("storage-warning");
    alert.textContent = warning ? message : "";
    alert.hidden = !warning;
}

// Wait for Cordova on the installed app. The local browser starts immediately.
if (window.location.protocol === "file:" ||
        (window.location.hostname === "localhost" && window.location.port === "")) {
    document.addEventListener("deviceready", onDeviceReady, false);
    var cordovaScript = document.createElement("script");
    cordovaScript.src = "cordova.js";
    cordovaScript.onerror = function() {
        showStatus("Launch the browser version with npm start at http://localhost:8080.");
    };
    document.head.appendChild(cordovaScript);
} else {
    onDeviceReady();
}

function saveProgress() {
    if (storageBlocked) { return; }
    try {
        window.localStorage.setItem(storageKey, JSON.stringify({
            version: 1, crs: gridCRS, cellSize: cellSize, cells: Object.keys(claimedCells)
        }));
        storageMessage("Progress saved on this device.", false);
    } catch (error) {
        storageMessage("Progress could not be saved. New claims are only in memory until saving succeeds.", true);
    }
}

function loadProgress() {
    try {
        var saved = window.localStorage.getItem(storageKey);
        if (saved === null) { return; }
        var data = JSON.parse(saved);
        if (!data || data.version !== 1 || data.crs !== gridCRS || data.cellSize !== cellSize ||
                !Array.isArray(data.cells) || !data.cells.every(function(id) { return cellFromId(id) !== null; })) {
            throw new Error("Invalid saved grid");
        }
        for (var count = 0; count < data.cells.length; count++) {
            var cell = cellFromId(data.cells[count]);
            if (!claimedCells[cell.id]) {
                claimedCells[cell.id] = true;
                drawClaimedCell(cell);
            }
        }
        storageMessage("Saved progress restored on this device.", false);
    } catch (error) {
        storageBlocked = true; // Preserve unreadable data rather than overwrite it.
        storageMessage("Saved progress could not be read. It has been left untouched; new claims will not be saved. See README recovery steps.", true);
    }
}
