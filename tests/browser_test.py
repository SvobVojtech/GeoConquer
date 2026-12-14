"""Optional browser checks: py -m pip install playwright; py tests/browser_test.py.
All artificial location fixes live here, outside the shipped www application.
Start npm start in another terminal first. Uses the installed Chromium browser.
"""
from pathlib import Path
import json
import os
from playwright.sync_api import sync_playwright, expect

URL = os.environ.get("GEOCONQUER_TEST_URL", "http://localhost:8080")
ARTIFACTS = Path(".verification")
ARTIFACTS.mkdir(exist_ok=True)
SHIM = """(() => {
    var watches = {}, nextId = 0;
    window.testGPS = {
        cleared: [], options: null,
        fix: function(lon, lat, accuracy, timestamp, id) {
            var entry = watches[id === undefined ? nextId - 1 : id];
            entry.success({coords: {longitude: lon, latitude: lat, accuracy: accuracy},
                timestamp: timestamp === undefined ? Date.now() : timestamp});
        },
        error: function(code) { watches[nextId - 1].error({code: code}); }
    };
    Object.defineProperty(navigator, 'geolocation', {configurable: true, value: {
        watchPosition: function(success, error, options) {
            window.testGPS.options = options;
            watches[nextId] = {success: success, error: error};
            return nextId++;
        },
        clearWatch: function(id) { window.testGPS.cleared.push(id); }
    }});
})();"""

def check_android_permission_retry(browser):
    with browser.new_context(viewport={"width": 390, "height": 844}) as context:
        context.add_init_script(SHIM)
        context.add_init_script("""(() => {
            let reply, hidden = false;
            Object.defineProperty(document, 'hidden', {get: () => hidden});
            window.testPermission = {
                requests: 0,
                setHidden(value) {
                    hidden = value;
                    document.dispatchEvent(new Event('visibilitychange'));
                },
                deny() { if (reply) reply.deny(); else testGPS.error(1); },
                allow() { reply.allow(); }
            };
            window.cordova = {
                platformId: 'android',
                exec(allow, deny, service, action, options) {
                    if (service !== 'Geolocation' || action !== 'getPermission' || options[0] !== true) {
                        throw new Error('Expected a precise location request');
                    }
                    testPermission.requests++;
                    reply = {allow, deny};
                }
            };
        })();""")
        page = context.new_page()
        page.route("https://tile.openstreetmap.org/**", lambda route: route.abort())
        page.goto(URL, wait_until="domcontentloaded")
        start = page.locator("#start")
        status = page.locator("#status")
        start.click()
        page.evaluate("testPermission.setHidden(true); testPermission.deny(); testPermission.setHidden(false)")
        expect(status).to_contain_text("Location permission denied")
        expect(status).to_have_class("status-error")
        expect(start).to_have_text("Try again")
        expect(start).to_be_enabled()
        assert page.evaluate("testGPS.options") is None

        start.click()
        assert page.evaluate("testPermission.requests") == 2
        page.evaluate("testPermission.deny()")
        expect(status).to_contain_text("Settings")
        expect(start).to_be_enabled()
        expect(page.locator("#cell-count")).to_have_text("0")

        start.click()
        page.evaluate("testPermission.setHidden(true); testPermission.allow(); testPermission.setHidden(false)")
        expect(status).to_contain_text("Location allowed")
        assert page.evaluate("testGPS.options") is None

        start.click()
        page.evaluate("testPermission.allow(); testGPS.fix(-0.3763, 39.4699, 5)")
        expect(page.locator("#cell-count")).to_have_text("1")
        expect(page.locator("#stop")).to_be_enabled()
        page.evaluate("testPermission.setHidden(true)")
        expect(status).to_contain_text("Patrol paused")
        print("PASS Android permission-denial recovery around a hidden WebView, retry and foreground-only patrol")


def run():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 390, "height": 844})
        context.add_init_script(SHIM)
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(URL)
        expect(page.locator("#start")).to_be_enabled()
        expect(page.locator("#cell-count")).to_have_text("0")
        expect(page.locator("#player-level")).to_have_text("Level 1")
        expect(page.locator("#total-xp")).to_have_text("0")
        expect(page.locator("#level-progress")).to_have_js_property("value", 0)
        expect(page.locator("#mission-badge")).to_have_text("0 / 5")
        expect(page.locator("#mission-target")).to_be_disabled()
        expect(page.locator("#achievement-summary")).to_have_text("0 / 19 badges unlocked")
        expect(page.locator("#badges-view")).to_be_hidden()
        page.locator("#nav-badges").focus()
        page.keyboard.press("Enter")
        expect(page.locator("#badges-view")).to_be_visible()
        expect(page.locator(".badge-card")).to_have_count(19)
        expect(page.locator("#achievement-first-cell .achievement-status")).to_have_text("0 / 1")
        expect(page.locator("#achievement-explorer .achievement-status")).to_have_text("0 / 10")
        expect(page.locator("#achievement-territory-builder .achievement-status")).to_have_text("0 / 25")
        page.click("#nav-explore")
        assert page.evaluate("point.geometry.coordinates.length") == 0
        assert page.evaluate("map.getBounds().contains([39.4699,-0.3763])")
        assert page.evaluate("gridPolygons.length") > 0
        assert page.evaluate("playerMarker") is None
        assert page.locator("#map").bounding_box()["height"] > 844 * 0.57
        page.screenshot(path=str(ARTIFACTS / "explore.png"))
        print("PASS initial Valencia map, visible grid, no position and no automatic claims")

        # These synthetic GPS calls test the browser integration only.
        page.click("#start")
        assert page.evaluate("testGPS.options") == {"enableHighAccuracy": True, "timeout": 10000, "maximumAge": 0}
        # The emulator can report Mountain View before the first Valencia fix.
        page.evaluate("testGPS.fix(-122.084,37.422,5)")
        expect(page.locator("#cell-count")).to_have_text("0")
        assert page.evaluate("map.getBounds().contains([39.4699,-0.3763])")
        assert page.evaluate("gridPolygons.length") > 0
        page.evaluate("testGPS.fix(-0.3763,39.4699,5)")
        assert page.evaluate("map.getBounds().contains([39.4699,-0.3763]) && gridPolygons.length > 0")
        print("PASS initial out-of-area GPS cannot move the camera away from the playable grid")
        expect(page.locator("#cell-count")).to_have_text("1")
        expect(page.locator("#claimed-area")).to_have_text("2,500")
        expect(page.locator("#total-xp")).to_have_text("10")
        expect(page.locator("#status")).to_contain_text("+10 XP")
        expect(page.locator("#reward-toast")).to_be_visible()
        expect(page.locator("#reward-title")).to_have_text("First Steps")
        expect(page.locator("#reward-kind")).to_have_text("Badge unlocked")
        page.screenshot(path=str(ARTIFACTS / "unlock.png"), animations="disabled")
        page.click("#reward-close")
        expect(page.locator("#achievement-summary")).to_have_text("1 / 19 badges unlocked")
        original_id = page.evaluate("Object.keys(claimedCells)[0]")
        assert page.evaluate("claimedPolygons[Object.keys(claimedCells)[0]].options.fillColor") == "#44e999"
        page.evaluate("testGPS.fix(-0.3763,39.4699,5)")
        expect(page.locator("#cell-count")).to_have_text("1")
        expect(page.locator("#total-xp")).to_have_text("10")
        expect(page.locator("#reward-toast")).to_be_hidden()
        neighbour = page.evaluate("""() => {
            var cell = cellAtPosition(-0.3763,39.4699);
            return utmToGeo((cell.column+1.5)*50,(cell.row+0.5)*50);
        }""")
        page.evaluate("p => testGPS.fix(p[0],p[1],5)", neighbour)
        expect(page.locator("#cell-count")).to_have_text("2")
        expect(page.locator("#claimed-area")).to_have_text("5,000")
        expect(page.locator("#total-xp")).to_have_text("20")
        assert page.evaluate("point.geometry.coordinates") == neighbour
        page.click("#center")
        for _ in range(30):
            if abs(page.evaluate("map.getCenter().lng") - neighbour[0]) < 0.00001:
                break
            page.wait_for_timeout(50)
        assert abs(page.evaluate("map.getCenter().lng") - neighbour[0]) < 0.00001
        page.screenshot(path=str(ARTIFACTS / "territory.png"))
        print("PASS fresh fixes move marker, claim new cells, colour polygons, deduplicate and update area")

        page.click("#stop")
        assert page.evaluate("testGPS.cleared") == [0]
        page.evaluate("testGPS.fix(-0.38,39.47,5,Date.now(),0)")
        expect(page.locator("#cell-count")).to_have_text("2")
        page.click("#start")
        page.evaluate("testGPS.fix(-0.38,39.47,5,Date.now(),0)")
        expect(page.locator("#cell-count")).to_have_text("2")
        print("PASS stopping clears watch ID 0; callbacks after stop and from an old session are ignored")

        page.evaluate("testGPS.fix(-0.38,39.47,100)")
        expect(page.locator("#status")).to_contain_text("accuracy of 50 m")
        page.evaluate("testGPS.fix(-0.38,39.47,5,Date.now()-60000)")
        expect(page.locator("#status")).to_contain_text("Old GPS")
        page.evaluate("testGPS.fix(NaN,39.47,5)")
        expect(page.locator("#status")).to_contain_text("Invalid GPS")
        page.evaluate("testGPS.fix(16,50,5)")
        expect(page.locator("#status")).to_contain_text("zone 30N")
        expect(page.locator("#cell-count")).to_have_text("2")
        print("PASS poor accuracy, stale fixes, invalid coordinates and unsupported region cannot claim")
        expect(page.locator("#achievement-summary")).to_have_text("1 / 19 badges unlocked")

        for code, message in [(2,"Position unavailable"),(3,"GPS timed out"),(999,"Location error")]:
            page.evaluate("code => testGPS.error(code)", code)
            expect(page.locator("#status")).to_contain_text(message)
            expect(page.locator("#stop")).to_be_enabled()
        page.evaluate("document.dispatchEvent(new Event('pause'))")
        expect(page.locator("#stop")).to_be_enabled()
        print("PASS a native permission-dialog pause does not cancel a visible page's GPS watch")
        page.evaluate("testGPS.error(1)")
        expect(page.locator("#status")).to_contain_text("permission denied")
        expect(page.locator("#start")).to_be_enabled()
        page.click("#start")
        page.evaluate("testGPS.fix(-0.3763,39.4699,5)")
        expect(page.locator("#cell-count")).to_have_text("2")
        print("PASS unavailable, timeout, unknown and permission-denied errors; retry after denial")

        page.evaluate("""() => {
            Object.defineProperty(document, 'hidden', {configurable: true, value: true});
            document.dispatchEvent(new Event('visibilitychange'));
        }""")
        expect(page.locator("#status")).to_contain_text("paused")
        page.reload()
        expect(page.locator("#cell-count")).to_have_text("2")
        expect(page.locator("#claimed-area")).to_have_text("5,000")
        expect(page.locator("#total-xp")).to_have_text("20")
        expect(page.locator("#level-progress")).to_have_js_property("value", 20)
        assert page.evaluate("point.geometry.coordinates.length") == 0
        assert page.evaluate("tracking") is False
        assert original_id in page.evaluate("Object.keys(claimedCells)")
        print("PASS pause stops tracking; reload restores cells without resuming GPS or creating claims")

        page.evaluate("map.setZoom(10)")
        expect(page.locator("#grid-note")).to_contain_text("Zoom in")
        assert page.evaluate("Object.keys(claimedPolygons).length") == 2
        page.click("#grid-recover")
        assert page.evaluate("gridPolygons.length") > 0
        page.evaluate("map.setView([37.422, -122.084], 17, {animate:false})")
        expect(page.locator("#grid-recover")).to_have_text("Back to play area")
        page.click("#grid-recover")
        assert page.evaluate("map.getBounds().contains([39.4699,-0.3763]) && gridPolygons.length > 0")
        for width, height in [(320,640),(844,390),(1365,900)]:
            page.set_viewport_size({"width":width,"height":height})
            page.evaluate("map.invalidateSize()")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            assert page.locator(".leaflet-control-attribution").is_visible()
            page.click("#nav-badges")
            expect(page.locator("#achievement-explorer .achievement-status")).to_have_text("2 / 10")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            page.click("#nav-explore")
        print("PASS zoom/pan grid limit, retained claimed layers, mobile/landscape/desktop widths and attribution")

        # Preserve corrupted saves rather than silently discarding the user's data.
        page.evaluate("localStorage.setItem(storageKey, '{broken')")
        page.reload()
        expect(page.locator("#storage-warning")).to_contain_text("left untouched")
        page.click("#start")
        page.evaluate("testGPS.fix(-0.3763,39.4699,5)")
        assert page.evaluate("localStorage.getItem(storageKey)") == "{broken"
        page.evaluate("localStorage.removeItem(storageKey)")
        page.reload()
        page.evaluate("""() => {
            window.realSetItem = Storage.prototype.setItem;
            Storage.prototype.setItem = function() { throw new Error('Quota exceeded'); };
        }""")
        page.click("#start")
        page.evaluate("testGPS.fix(-0.3763,39.4699,5)")
        expect(page.locator("#cell-count")).to_have_text("1")
        expect(page.locator("#storage-warning")).to_contain_text("could not be saved")
        page.evaluate("() => { Storage.prototype.setItem = window.realSetItem; }")
        page.evaluate("testGPS.fix(-0.3763,39.4699,5)")
        expect(page.locator("#storage-status")).to_have_text("Progress saved on this device.")
        assert len(json.loads(page.evaluate("localStorage.getItem(storageKey)"))["cells"]) == 1
        print("PASS corrupted saves preserved; failed writes warn, retain claims and retry successfully")
        assert errors == [], errors
        context.close()

        # Use Chromium's native Geolocation API (browser-emulated fix, no JS shim).
        native = browser.new_context(geolocation={"latitude":39.4699,"longitude":-0.3763,"accuracy":5}, permissions=["geolocation"])
        page = native.new_page()
        page.goto(URL)
        page.click("#start")
        expect(page.locator("#cell-count")).to_have_text("1")
        page.click("#stop")
        native.close()
        print("PASS native browser watchPosition with browser-controlled location emulation")

        # Fresh browser context with saved origin state, including duplicate IDs.
        store = browser.new_context(storage_state={"cookies":[],"origins":[{"origin":URL,"localStorage":[{
            "name":"geoconquer-progress-v1", "value":json.dumps({"version":1,"crs":"EPSG:25830","cellSize":50,"cells":[original_id,original_id]})
        }]}]})
        page = store.new_page()
        page.goto(URL)
        expect(page.locator("#cell-count")).to_have_text("1")
        expect(page.locator("#total-xp")).to_have_text("10")
        expect(page.locator("#achievement-summary")).to_have_text("1 / 19 badges unlocked")
        assert page.evaluate("Object.keys(claimedPolygons).length") == 1
        store.close()
        print("PASS saved origin state restores unique cells in a new browser context")

        # Load a legacy save just before a level boundary, then walk
        # into two new cells. No independent XP state should be required.
        levels = browser.new_context(viewport={"width": 390, "height": 844})
        levels.add_init_script(SHIM)
        page = levels.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(URL)
        page.evaluate("""() => {
            var cell = cellAtPosition(-0.3763, 39.4699);
            var ids = [];
            for (var i = 0; i < 9; i++) {
                ids.push((cell.column + i) + '_' + cell.row);
            }
            localStorage.setItem(storageKey, JSON.stringify({
                version: 1, crs: gridCRS, cellSize: cellSize, cells: ids
            }));
        }""")
        page.reload()
        expect(page.locator("#player-level")).to_have_text("Level 1")
        expect(page.locator("#total-xp")).to_have_text("90")
        expect(page.locator("#level-progress")).to_have_js_property("value", 90)
        expect(page.locator("#achievement-summary")).to_have_text("4 / 19 badges unlocked")
        expect(page.locator("#reward-toast")).to_be_hidden()
        page.click("#start")
        for offset, xp in [(9, 100), (10, 110)]:
            page.evaluate("""offset => {
                var cell = cellAtPosition(-0.3763, 39.4699);
                var pos = utmToGeo((cell.column + offset + 0.5) * 50, (cell.row + 0.5) * 50);
                testGPS.fix(pos[0], pos[1], 5);
            }""", offset)
            if offset == 9:
                expect(page.locator("#reward-title")).to_have_text("Explorer")
                page.click("#reward-close")
                expect(page.locator("#reward-kind")).to_have_text("Level up")
                expect(page.locator("#reward-title")).to_have_text("Level 2")
                page.click("#reward-close")
                expect(page.locator("#achievement-summary")).to_have_text("5 / 19 badges unlocked")
            page.evaluate("testGPS.fix(point.geometry.coordinates[0], point.geometry.coordinates[1], 5)")
            expect(page.locator("#reward-toast")).to_be_hidden()
            expect(page.locator("#player-level")).to_have_text("Level 2")
            expect(page.locator("#total-xp")).to_have_text(f"{xp}")
            expect(page.locator("#level-progress")).to_have_js_property("value", xp - 100)
            expect(page.locator("#next-level")).to_have_text(f"{xp - 100} / 100 XP to level 3")
        page.reload()
        expect(page.locator("#player-level")).to_have_text("Level 2")
        expect(page.locator("#total-xp")).to_have_text("110")
        expect(page.locator("#level-progress")).to_have_js_property("value", 10)
        expect(page.locator("#achievement-summary")).to_have_text("5 / 19 badges unlocked")

        # Approach the final badge, reject an inaccurate fix on the
        # threshold cell, then unlock once and restore from the same save.
        page.click("#start")
        page.evaluate("""() => {
            var cell = cellAtPosition(-0.3763, 39.4699);
            for (var i = 11; i < 24; i++) {
                var pos = utmToGeo((cell.column + i + 0.5) * 50, (cell.row + 0.5) * 50);
                testGPS.fix(pos[0], pos[1], 5);
            }
        }""")
        page.click("#nav-badges")
        expect(page.locator("#achievement-territory-builder .achievement-status")).to_have_text("24 / 25")
        expect(page.locator("#achievement-long-stride .achievement-status")).to_have_text("Unlocked")
        expect(page.locator("#achievement-four-corners .achievement-status")).to_have_text("2 / 4")
        page.click("#nav-explore")
        while page.locator("#reward-toast").is_visible():
            page.click("#reward-close")
        threshold = page.evaluate("""() => {
            var cell = cellAtPosition(-0.3763, 39.4699);
            return utmToGeo((cell.column + 24.5) * 50, (cell.row + 0.5) * 50);
        }""")
        page.evaluate("p => testGPS.fix(p[0], p[1], 100)", threshold)
        expect(page.locator("#achievement-summary")).to_have_text("7 / 19 badges unlocked")
        expect(page.locator("#cell-count")).to_have_text("24")
        page.evaluate("p => testGPS.fix(p[0], p[1], 5)", threshold)
        expect(page.locator("#reward-title")).to_have_text("Territory Builder")
        page.click("#reward-close")
        page.click("#nav-badges")
        expect(page.locator("#achievement-summary")).to_have_text("8 / 19 badges unlocked")
        expect(page.locator("#achievement-territory-builder .achievement-status")).to_have_text("Unlocked")
        page.screenshot(path=str(ARTIFACTS / "badges.png"), full_page=True)
        page.evaluate("p => testGPS.fix(p[0], p[1], 5)", threshold)
        expect(page.locator("#reward-toast")).to_be_hidden()
        expect(page.locator("#total-xp")).to_have_text("250")
        page.reload()
        expect(page.locator("#achievement-summary")).to_have_text("8 / 19 badges unlocked")
        expect(page.locator("#player-level")).to_have_text("Level 3")
        expect(page.locator("#total-xp")).to_have_text("250")
        assert errors == [], errors
        levels.close()
        print("PASS legacy saves earn XP, new cells level up at 100 XP, revisits give no XP and reload retains level")
        print("PASS achievements unlock at 1/10/25 unique cells, reject inaccurate fixes, restore older saves and announce only new unlocks")

        # Restore an older save with one missing side neighbour. The
        # mission must use geometry, preserve old XP and need no new save fields.
        mission = browser.new_context(viewport={"width": 390, "height": 844})
        mission.add_init_script(SHIM)
        page = mission.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(URL)
        page.evaluate("""() => {
            var cell = cellAtPosition(-0.3763, 39.4699);
            var ids = [cell.id, cell.column + '_' + (cell.row + 1),
                (cell.column + 1) + '_' + cell.row, cell.column + '_' + (cell.row - 1)];
            localStorage.setItem(storageKey, JSON.stringify({
                version: 1, crs: gridCRS, cellSize: cellSize, cells: ids.concat(ids[0])
            }));
        }""")
        page.reload()
        expect(page.locator("#cell-count")).to_have_text("4")
        expect(page.locator("#total-xp")).to_have_text("40")
        expect(page.locator("#mission-badge")).to_have_text("4 / 5")
        assert page.evaluate("tracking") is False
        page.click("#nav-missions")
        expect(page.locator("#missions-view")).to_be_visible()
        page.screenshot(path=str(ARTIFACTS / "missions.png"))
        expect(page.locator("#mission-progress")).to_have_js_property("value", 4)
        page.click("#mission-target")
        assert page.evaluate("missionPolygons.length") == 5
        expect(page.locator("#grid-note")).to_contain_text("Orange: mission target")
        page.wait_for_function("map.getBounds().contains(cellLatLngs(missionProgress.center)[0])")
        expect(page.locator("#cell-count")).to_have_text("4")
        assert page.evaluate("point.geometry.coordinates.length") == 0
        page.screenshot(path=str(ARTIFACTS / "target.png"), full_page=True)
        page.click("#hide-target")
        assert page.evaluate("missionPolygons.length") == 0
        expect(page.locator("#grid-note")).not_to_contain_text("Orange")
        missing = page.evaluate("""() => {
            var cell = cellAtPosition(-0.3763, 39.4699);
            return utmToGeo((cell.column - 0.5) * 50, (cell.row + 0.5) * 50);
        }""")
        page.click("#start")
        page.evaluate("p => testGPS.fix(p[0], p[1], 100)", missing)
        expect(page.locator("#mission-progress")).to_have_js_property("value", 4)
        expect(page.locator("#cell-count")).to_have_text("4")
        page.evaluate("p => testGPS.fix(p[0], p[1], 5)", missing)
        expect(page.locator("#mission-badge")).to_have_text("Complete!")
        expect(page.locator("#mission-progress")).to_have_js_property("value", 5)
        expect(page.locator("#reward-kind")).to_have_text("Mission complete")
        expect(page.locator("#reward-title")).to_have_text("Neighbourhood Explorer")
        page.click("#reward-close")
        expect(page.locator("#reward-title")).to_have_text("Block Scout")
        page.click("#reward-close")
        expect(page.locator("#reward-title")).to_have_text("Local Legend")
        page.click("#reward-close")
        expect(page.locator("#total-xp")).to_have_text("50")
        page.evaluate("p => testGPS.fix(p[0], p[1], 5)", missing)
        expect(page.locator("#reward-toast")).to_be_hidden()
        expect(page.locator("#total-xp")).to_have_text("50")
        for width, height in [(320, 640), (844, 390), (1365, 900)]:
            page.set_viewport_size({"width": width, "height": height})
            page.evaluate("map.invalidateSize()")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.reload()
        expect(page.locator("#mission-badge")).to_have_text("Complete!")
        expect(page.locator("#total-xp")).to_have_text("50")
        assert page.evaluate("missionPolygons.length") == 0
        assert page.evaluate("tracking") is False
        assert errors == [], errors
        mission.close()
        print("PASS neighbourhood mission restores old saves, shows a target without claiming, rejects poor GPS, completes once and persists")

        offline = browser.new_context()
        offline.route("https://tile.openstreetmap.org/**", lambda route: route.abort())
        page = offline.new_page()
        page.goto(URL)
        expect(page.locator("#map-warning")).to_contain_text("Street map tiles unavailable")
        expect(page.locator("#start")).to_be_enabled()
        assert page.evaluate("gridPolygons.length") > 0
        offline.close()
        print("PASS tile failure shows a warning without disabling local grid or GPS controls")

        unsupported = browser.new_context()
        unsupported.add_init_script("Object.defineProperty(navigator, 'geolocation', {value:undefined})")
        page = unsupported.new_page()
        page.goto(URL)
        page.click("#start")
        expect(page.locator("#status")).to_contain_text("Geolocation is unavailable")
        expect(page.locator("#cell-count")).to_have_text("0")
        unsupported.close()
        print("PASS unsupported geolocation shows an error without creating a position or claim")
        check_android_permission_retry(browser)
        browser.close()

        profile = str(ARTIFACTS / "browser-profile")
        disk = p.chromium.launch_persistent_context(profile, headless=True)
        disk.add_init_script(SHIM)
        page = disk.new_page()
        page.goto(URL)
        page.evaluate("localStorage.removeItem(storageKey)")
        page.reload()
        page.click("#start")
        page.evaluate("testGPS.fix(-0.3763,39.4699,5)")
        page.click("#stop")
        disk.close()
        disk = p.chromium.launch_persistent_context(profile, headless=True)
        page = disk.new_page()
        page.goto(URL)
        expect(page.locator("#cell-count")).to_have_text("1")
        expect(page.locator("#claimed-area")).to_have_text("2,500")
        expect(page.locator("#total-xp")).to_have_text("10")
        expect(page.locator("#achievement-summary")).to_have_text("1 / 19 badges unlocked")
        expect(page.locator("#mission-badge")).to_have_text("1 / 5")
        assert page.evaluate("tracking") is False
        disk.close()
        print("PASS actual Chromium process restart restores progress from on-disk localStorage")

if __name__ == "__main__":
    run()
