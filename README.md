# matthewcodergamer.github.io

Public launcher and guide site for **Minecraft Java Edition v26.3** in the
browser.

The launcher keeps the Play button, news feed, and Google AdSense integration.
The game shell, WebAssembly client, and resource archive are served from the
canonical Hugging Face Space because the production Wasm module is larger than
the GitHub repository file limit.

Canonical build: https://matthewcodergamer-minecraft-browser.static.hf.space/

The launcher currently embeds build **26.3-20261127c** from
`/game.html?v=26.3-20261127c&host=pages2`. The launcher page itself scrolls
normally on iOS (`html{height:100%}`, `html,body{min-height:100%}`, body
`overflow-x:clip`). While the game is open, both `html` and `body` are locked
with `overflow:clip`, `100dvh`, and `touch-action:none`, and `body` becomes
`position:fixed`, so mobile browsers cannot scroll or rubber-band the page
behind the canvas. Touch clients start at render distance 4.

## RAR unpacker (`/rar/`)

https://matthewcodergamer.github.io/rar/ opens `.rar` files in the browser and
downloads what is inside, one file at a time or all together as a ZIP. It runs
entirely on the visitor's device and uploads nothing. RAR4 and RAR5, passwords,
and split sets (`.part1.rar`, `.r00`) are supported.

`worker.js` does the unpacking with UnRAR compiled to WebAssembly (`unrar.js`,
`unrar.wasm`), `app.js` is the page, and `volumes.js` matches up split parts.
After changing any of these, raise the `?v=` number in `index.html` and at the
top of `app.js` so browsers fetch the new copy.
