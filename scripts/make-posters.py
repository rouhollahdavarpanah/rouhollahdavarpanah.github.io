# Renders the intro posters (assets/images/poster-d.webp and poster-m.webp) from the live 3D scene.
# Usage: python -m http.server 8765 (in the repo folder), then: pip install playwright && playwright install chromium && python scripts/make-posters.py
# then convert poster-d.png / poster-m.png to WebP (quality about 80) into assets/images/.
import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(args=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
        for name,w,h,tier in [("d",1600,1000,"medium"),("m",824,1830,"low")]:
            pg=await b.new_page(viewport={"width":w,"height":h},reduced_motion="reduce"); pg.set_default_timeout(400000)
            errs=[]; pg.on("pageerror",lambda e: errs.append(str(e)))
            pg.on("console",lambda m: errs.append(m.text) if m.type=="error" else None)
            await pg.route("https://fonts.**",lambda r: r.abort())
            await pg.goto(f"http://localhost:8765/index.html?tier={tier}",timeout=400000)
            await pg.wait_for_function("window.__basinReady",timeout=400000)
            await pg.evaluate("window.__basinReady")
            await pg.add_style_tag(content="header,.chs,.dots,.tags,.stage::after,.stage::before{display:none!important} #scene{opacity:1!important;transition:none!important}")
            await pg.evaluate("window.__basinPoke && window.__basinPoke()"); await pg.wait_for_timeout(6000)
            await pg.screenshot(path=f"/home/claude/poster-{name}.png")
            print(name, await pg.evaluate("JSON.stringify(window.__basinDebug())"), errs[:4])
            await pg.close()
        await b.close()
asyncio.run(main())
