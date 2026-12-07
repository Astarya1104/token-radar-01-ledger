import os
from playwright.sync_api import sync_playwright

D = os.path.join(os.getcwd(), "output", "dashboard", "index.html")
URL = "file:///" + D.replace(os.sep, "/")
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome")
    pg = b.new_page(viewport={"width": 1440, "height": 900})
    msgs = []
    pg.on("console", lambda m: msgs.append(m.type + ": " + m.text))
    pg.on("pageerror", lambda e: msgs.append("PAGEERROR: " + str(e)))
    pg.goto(URL)
    pg.wait_for_timeout(900)
    print("rows:", pg.eval_on_selector_all("#body tr", "n=>n.length"))
    print("tables:", pg.eval_on_selector_all("table", "n=>n.length"))
    print("count:", pg.inner_text("#count"))
    print("ledgerstrip len:", len(pg.inner_text("#ledgerstrip")))
    print("---console---")
    for m in msgs[:25]:
        print(m)
    b.close()
