# Scan format, version 1

What the iPhone app records, what the builder makes from it, and how the two are stored. Distances are meters and angles are radians unless a field says otherwise. Numbers in binary files are little-endian.

## Axes

ARKit's: `y` is up, and the origin is wherever the phone was when the scan began. A camera looks along its own `-z`. Pictures are stored the way the sensor sees them, which is sideways when the phone is upright, so a camera's `+x` points down the phone.

## The scan

`scan.json`:

| Field | Meaning |
| --- | --- |
| `version` | `1` |
| `name` | What the person called the home |
| `device`, `createdAt` | Phone model, and an ISO 8601 date |
| `depth` | `{ "w": 256, "h": 192 }` |
| `frames` | One entry for each picture, oldest first |
| `spots` | `{ "name", "at": [x, y, z] }` for each room or spot that was named, where the phone was at the time |

Each frame:

| Field | Meaning |
| --- | --- |
| `t` | Seconds since the scan began |
| `image`, `depth` | `frames/00000.jpg` and `depth/00000.bin` |
| `w`, `h`, `fx`, `fy`, `cx`, `cy` | Picture size and lens, in pixels |
| `pose` | 16 numbers, column by column: from the camera's axes to the scan's |
| `alt` | Height from the phone's barometer, relative to the start. Absent if there was none |

Pictures are JPEGs of 1440 x 1080. Depth is 256 x 192 whole millimeters (`uint16`), 0 where the phone wasn't sure. Each value is stored as its difference from the one before it, wrapping at 65536, and the result is compressed as raw DEFLATE.

A scan needs at least 20 frames and can have 6000. It is uploaded as `scan.json` and up to 60 plain `ustar` archives called `part-000.tar`, `part-001.tar` and so on, of at most 100 MB each, holding only `frames/` and `depth/`.

## What the builder makes

| File | What it is |
| --- | --- |
| `home.json` | Floors, stairs, rooms, things and named spots, in words and positions |
| `house.spz` | The Gaussian splat, [SPZ](https://github.com/nianticlabs/spz) version 2 with first-degree color |
| `walk.bin` | Where a person can stand |
| `solid.bin` | What light and labels can't pass through |
| `place.wmap` | Distinctive spots, for working out where a phone is |

The scan itself is deleted from storage as soon as these are saved.

### `walk.bin`

A 16-byte header (the tag `WALK`, the version and the number of places as `uint32`, and the grid's cell size as `float32`), then 10 bytes for each place to stand:

| Bytes | Type | Meaning |
| --- | --- | --- |
| 0 to 3 | two `int16` | Grid column and row, along `x` and `z` |
| 4 to 5 | `int16` | Height x 250 |
| 6 | `uint8` | Room to spare around it, in units of 2 cm |
| 7 | `uint8` | Floor number, plus 128 on stairs |
| 8 | `uint8` | Room number |
| 9 | `uint8` | Which neighbors can be walked to, one bit each: `(1,0) (-1,0) (0,1) (0,-1) (1,1) (1,-1) (-1,1) (-1,-1)` |

### `place.wmap`

A 32-byte header (the tag `WMAP`, then the version, the number of spots and the length of a fingerprint as `uint32`, then the origin and the step between whole numbers as four `float32`), then the positions of all spots (three `int16` each), how many pictures saw each (`uint8`), and a 64-number fingerprint for each (`int8`).

### `solid.bin`

A 36-byte header (the tag `SOLD`, then the version and the number of cells along `x`, `y` and `z` as `uint32`, then the cell size and the origin as four `float32`), then one bit for each cell, 1 where it is solid. `z` changes fastest.

These are written by [`builder/wander_builder/space.py`](../builder/wander_builder/space.py) and [`landmarks.py`](../builder/wander_builder/landmarks.py), and are read by [`src/walk/ground.ts`](../src/walk/ground.ts) and [`ios/WanderKit`](../ios/WanderKit/Sources/WanderKit).
