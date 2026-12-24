# Wander

**Walk an indoor route once with someone. After that, your phone talks you through it.**

GPS stops at the door. For someone who is blind or has low vision, getting from a lobby to a particular room usually means learning the route with a sighted person, then remembering every turn. Wander does the remembering.

Live at [wander.veermshah.com](https://wander.veermshah.com). The practice hallway runs in the browser, with no camera and nothing to set up.

![A white stippled figure with a cane walks an amber point-cloud hallway, following five parallel lines on the floor.](public/still.jpg)

> Wander is a memory aid for a route you have already walked. It doesn't replace a cane, a guide dog or mobility training, and it can miss things. It has been tested in simulation, not yet with blind travelers in real buildings.

## What it does

- **Record a route.** Someone who knows the way walks it with you, holding the phone at chest height. Name spots as you pass them: elevator, water fountain, restroom.
- **Walk it on your own.** Wander recognizes where you are along the route and tells you what's next: steps to the turn, when to turn, landmarks as you pass them, and when you've arrived. If it loses its place it tells you to stop instead of guessing.
- **Hear what's in the way.** It warns about anything close in your path, at foot height or head height, says which side is clear, and names common objects such as chairs and benches.
- **Ask.** "Where am I?", "What's ahead?" and "Repeat" are large buttons, and you can say them out loud in browsers that support speech recognition.
- **Share a route.** A route is one small file. Send it to someone else who needs the same walk.
- **Look ahead.** Obstacle warnings on their own, with no route.

It's built for people like a student learning a new building before the semester starts, a patient with a recurring appointment, or an orientation and mobility instructor who wants a client to be able to practice between sessions.

## Private by design

There is no server, account or building scan. The camera picture is processed on the phone and never leaves it. A saved route holds place fingerprints and a sparse point cloud, not photos or video. After the first load it works without a signal.

One exception: if you use your voice to ask something, some browsers send that audio to their own speech service. The buttons do the same things without it.

## How it works

```
camera ──► depth + place features ──► floor as ruler ──► distance, obstacles, open side
                    │
steps, heading ─────┴──► particle filter along the recorded route ──► guide ──► voice
```

1. **Depth and place from one model.** [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2) (small, metric indoor) runs in the browser on WebGPU, or WebAssembly where that's missing. Its depth map shows what's in the way. Its internal features, pooled, become a fingerprint of the place.
2. **The floor is the ruler.** Depth from a single camera is good at shape and poor at scale. Wander knows roughly how high you hold the phone and which way is down, so the floor in each picture corrects the scale.
3. **Recording** stores a fingerprint, heading and distance about every half meter, plus a thin point cloud for the map.
4. **Following** compares what the camera sees with the recording. 700 guesses about where you are move with your steps and are weighted by how well each place matches. That copes with a different walking pace, different lighting and hallways that look alike.
5. **One voice.** Every line has a rank. Warnings interrupt; a turn that comes due during a warning is held and spoken next, never dropped.

The point cloud on screen is the live depth the guide is using, not a decoration.

### Accuracy so far

Measured in the simulated practice building, with sensor noise, different lighting and obstacles added: median position error along the route of 0.06 to 0.09 m, and every scored walk arrived. Real hallways will be harder. Glass walls, crowds, darkness and refurbished corridors are known weak spots.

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
| `src/engine` | Vision worker, floor scaling, place matching, particle filter, guide, voice, storage |
| `src/scene` | Everything drawn in dots: walker, hallway, live view, route map |
| `src/world` | The practice building, rendered as if through a phone camera |
| `src/app` | Landing page and the app: routes, record, walk, look, route details |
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
