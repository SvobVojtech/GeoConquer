"""Two browser profiles against a local GeoConquer server. Run with py tests/arena_browser_test.py."""
from playwright.sync_api import expect, sync_playwright
from browser_test import SHIM, URL


def walk(page, offset=0, accuracy=5):
    page.evaluate("""([offset, accuracy]) => {
        const origin = cellAtPosition(-0.3763, 39.4699);
        const pos = utmToGeo((origin.column + offset + 0.5) * 50, (origin.row + 0.5) * 50);
        testGPS.fix(pos[0], pos[1], accuracy);
    }""", [offset, accuracy])


def run():
    with sync_playwright() as p:
        browser = p.chromium.launch()
        contexts = [browser.new_context(viewport={"width": 390, "height": 844}) for _ in range(2)]
        errors = []
        for context in contexts:
            context.add_init_script(SHIM)
        host, guest = [context.new_page() for context in contexts]
        for page in (host, guest):
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(URL)
            expect(page.locator("#start")).to_be_enabled()

        host.click("#start")
        walk(host)
        expect(host.locator("#total-xp")).to_have_text("10")
        host.click("#stop")
        host.click("#reward-close")

        host.click("#nav-arena")
        host.fill("#arena-name", "Scout")
        host.get_by_role("button", name="Create room").click()
        expect(host.locator("#arena-indicator")).to_be_visible()
        host.click("#nav-arena")
        code = host.locator("#arena-code-display").inner_text()
        assert len(code) == 10

        guest.click("#nav-arena")
        guest.fill("#arena-name", "Rival")
        guest.fill("#arena-code", code.lower())
        guest.get_by_role("button", name="Join room").click()
        expect(guest.locator("#arena-indicator")).to_be_visible()
        expect(host.locator("#arena-standings")).to_contain_text("Rival", timeout=6500)
        guest.click("#nav-arena")
        expect(guest.locator("#arena-share-live")).not_to_be_checked()
        guest.check("#arena-share-live")
        guest.click("#arena-map")
        host.click("#arena-map")
        host.click("#start")
        walk(host, accuracy=98)
        expect(host.locator("#arena-owned")).to_have_text("0")
        walk(host)
        expect(host.locator("#arena-owned")).to_have_text("1")
        expect(host.locator("#arena-ranking")).to_have_text("#1 · 10 pts")
        expect(guest.locator(".leaflet-arena-territory-pane path")).to_have_count(1, timeout=6500)
        expect(guest.locator(".arena-player-name")).to_have_count(0)

        guest.click("#start")
        walk(guest)
        expect(guest.locator("#status")).to_contain_text("protected for 30 seconds")
        expect(guest.locator("#arena-owned")).to_have_text("0")
        expect(host.locator(".arena-player-name")).to_have_text("Rival", timeout=6500)
        guest.click("#stop")
        expect(host.locator(".arena-player-name")).to_have_count(0, timeout=6500)
        guest.wait_for_timeout(30_050)
        guest.click("#start")
        walk(guest, 1)
        expect(guest.locator("#arena-owned")).to_have_text("1")
        expect(host.locator(".arena-player-name")).to_have_text("Rival", timeout=6500)
        before_move = host.locator(".leaflet-arena-players-pane path").get_attribute("d")
        walk(guest)
        expect(guest.locator("#arena-owned")).to_have_text("2")
        expect(guest.locator("#arena-captures")).to_have_text("1")
        expect(guest.locator("#arena-ranking")).to_have_text("#1 · 25 pts")
        expect(guest.locator("#reward-title")).to_have_text("Turn the Tide")
        expect(host.locator("#arena-owned")).to_have_text("0", timeout=6500)
        expect(host.locator(".leaflet-arena-players-pane path")).not_to_have_attribute("d", before_move, timeout=6500)
        expect(host.locator("#arena-ranking")).to_have_text("#2 · 0 pts")
        expect(host.locator("#arena-loss-text")).to_have_text("Rival took one of your cells.")
        host.click("#arena-show-loss")
        expect(host.locator("#arena-loss")).to_be_hidden()
        assert host.evaluate("""() => {
            const center = map.getCenter();
            return map.getZoom() === 18 && cellAtPosition(center.lng, center.lat).id === cellAtPosition(-0.3763,39.4699).id;
        }""")
        expect(host.locator(".leaflet-arena-territory-pane path")).to_have_count(2)
        assert host.locator(".leaflet-arena-territory-pane path").first.get_attribute("fill") == "#fa815f"

        guest.reload()
        expect(guest.locator("#arena-owned")).to_have_text("2")
        expect(guest.locator("#arena-captures")).to_have_text("1")
        expect(guest.locator("#reward-toast")).to_be_hidden()
        expect(host.locator(".arena-player-name")).to_have_count(0, timeout=6500)
        host.click("#arena-ranking")
        expect(host.locator("#arena-standings").locator("li").first).to_contain_text("Rival")
        expect(host.locator("#arena-standings").locator("li").first).to_contain_text("25 pts")
        host.click("#arena-solo")
        expect(host.locator("#solo-stats")).to_be_visible()
        expect(host.locator("#cell-count")).to_have_text("1")
        expect(host.locator("#total-xp")).to_have_text("10")
        assert errors == [], errors
        browser.close()
        print("PASS two players sync ownership, score, live location opt-in and movement, patrol stop, loss alert and solo progress")


if __name__ == "__main__":
    run()
