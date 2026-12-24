# Wander

**Walk through a home or an indoor route once. After that, your phone talks you through it.**

GPS stops at the door. For someone who is blind or has low vision, getting around a new house, or from a lobby to a particular room, usually means learning the way with a sighted person, then remembering every turn. Wander does the remembering.

Live at [wander.veermshah.com](https://wander.veermshah.com). A practice house and a practice hallway run in the browser, with no camera and nothing to set up.

![A white stippled figure with a cane walks an amber point-cloud hallway, following five parallel lines on the floor.](public/still.jpg)

> Wander is a memory aid for places someone has already walked through. It doesn't replace a cane, a guide dog or mobility training, and it can miss things. **It cannot see a drop.** It knows about stairs only where someone marked them while mapping. It has been tested in simulation, not yet with blind travelers in real buildings.

## What it does

- **Map a home.** Walk through every room, name each one, and tap a button at the start and end of any stairs. Wander joins the rooms into one map, floor by floor. After that, start anywhere, pick a room, and it works out where you are, which way you're facing and how to get there.
- **Record a route.** For one walk in a bigger building. Someone who knows the way walks it with you, holding the phone at chest height. Name spots as you pass them: elevator, water fountain, restroom.
- **Walk it on your own.** Wander recognizes where you are and tells you what's next: steps to the turn, when to turn, stairs before you reach them and how many, landmarks as you pass them, and when you've arrived. If it loses its place it tells you to stop instead of guessing.
- **Hear what's in the way.** It warns about anything close in your path, at foot height or head height, says which side is clear, and names common objects such as chairs and benches.
- **Ask.** "Where am I?", "What's ahead?" and "Repeat" are large buttons, and you can say them out loud in browsers that support speech recognition.
- **Share it.** A home or a route is one small file. Send it to someone else who needs it.
- **Look ahead.** Obstacle warnings on their own, with no map.

It's built for people like someone staying in a relative's house or moving into a new apartment, a student learning a new building before the semester starts, a patient with a recurring appointment, or an orientation and mobility instructor who wants a client to be able to practice between sessions.

## Private by design

There is no server, account or building scan. The camera picture is processed on the phone and never leaves it. A saved home or route holds place fingerprints and a sparse point cloud, not photos or video. After the first load it works without a signal.

One exception: if you use your voice to ask something, some browsers send that audio to their own speech service. The buttons do the same things without it.

## How it works

```
camera ──► depth + place features ──► floor as ruler ──► distance, obstacles, open side
                    │
steps, heading ─────┴──► particle filter on the map or route ──► guide ──► voice
```

1. **Depth and place from one model.** [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2) (small, metric indoor) runs in the browser on WebGPU, or WebAssembly where that's missing. Its depth map shows what's in the way. Its internal features, pooled, become a fingerprint of the place.
2. **The floor is the ruler.** Depth from a single camera is good at shape and poor at scale. Wander knows roughly how high you hold the phone and which way is down, so the floor in each picture corrects the scale.
3. **Recording** stores a fingerprint, heading and distance about every half meter, plus a thin point cloud for the map.
4. **Mapping a home** adds up steps and turns, then corrects them. Phone sensors drift, so the main compass is the walls: most rooms meet at right angles, and each look at a wall says how far the heading has slipped. The phone's own compass is a weak extra vote, because steel and wiring bend it indoors.
5. **Joining places** happens when you finish. If you came back to somewhere you had been, the map is pulled straight so that both visits land on the same spot. Looking alike is not enough: two similar bedrooms or hallways are merged only when the floor, position, heading and walls agree too, or when you said "I'm back in the kitchen".
6. **Following** compares what the camera sees with the map or recording. 700 guesses about where you are move with your steps and are weighted by how well each place matches. That copes with a different walking pace, different lighting and hallways that look alike.
7. **Stairs come from the map.** A single camera can't reliably see a step down: in tests it caught 1 to 11% of them. So the warning comes from where the stairs were marked, early, and asks for a cane or foot to find the edge. No turns are called while someone is on the stairs.
8. **One voice.** Every line has a rank. Warnings interrupt. A turn that comes due during a warning is held and spoken next, unless it's no longer true by then.

The point cloud on screen is the live depth the guide is using, not a decoration.

### Accuracy so far

All of this is measured in simulated buildings, with sensor noise, different lighting and obstacles added. Real ones will be harder.

| | |
| --- | --- |
| Route: position along it | 0.06 to 0.09 m median |
| Two-floor house: rooms and walls on the finished map, against the true plan | 0.4 to 0.7 m median, about 1 m at worst |
| Two-floor house: heading on the finished map | 1° median, under 3° for 95% of views |
| Finding yourself in that map from any room | 0.1 to 0.2 m median, 1° heading, within about half a second |
| Where a staircase starts and ends | within about 0.6 m, or one step |

Turning the compass off made no measurable difference to the house map. Glass walls, open-plan rooms, spiral stairs, crowds, darkness and refurbished corridors are known weak spots, and it still gives some false "in the way" warnings at corners and doorways.

## Run it

Needs Node 22 or newer.

```bash
npm install
npm run dev      # http://localhost:4310
npm test         # unit tests
npm run lint
npm run build
```

Phones only allow camera and motion access over HTTPS, so test on a real phone with a deployed or tunneled URL. Practice mode works anywhere.

| Folder | What's there |
| --- | --- |
| `src/engine` | Vision worker, floor scaling, wall headings, house mapping and merging, finding your place, planning, guide, voice, storage |
| `src/scene` | Everything drawn in dots: walker, hallway, live view, route and home maps |
| `src/world` | The practice building and house, rendered as if through a phone camera |
| `src/app` | Landing page and the app: your places, map, record, walk, look, home and route details |
| `public/models` | Vision models, converted to half precision and 8-bit |

## Where it came from

Wander began at Hack the North 2026, built by four people in one weekend: [Caleb Bae](https://github.com/balebbae), [Alan Roybal](https://github.com/AlanRoybal), [Veer Shah](https://github.com/veermshah) and [Ayro Escobar](https://github.com/AyroEscobar). That version used an iPhone app, a building scan and Niantic's positioning service. Its full history is in this repository, and the original is at [veermshah/hackthenorth](https://github.com/veermshah/hackthenorth).

This version is a rewrite. It needs no scan and no positioning service, so Niantic's SDK, the iPhone app, the phone-to-phone haptics and the cloud backend are gone.

## Credits

- [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2) Small, Apache-2.0: depth and place features
- [D-FINE](https://github.com/Peterande/D-FINE) Small, Apache-2.0: naming objects
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime), MIT: running both in the browser
- [three.js](https://github.com/mrdoob/three.js), MIT: drawing
- [Cesium Man](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CesiumMan) by Cesium, CC BY 4.0: the walking figure, resampled as dots
- [Atkinson Hyperlegible Next](https://www.brailleinstitute.org/freefont/) by the Braille Institute, SIL OFL: the typeface

Licensed under [Apache-2.0](LICENSE).
