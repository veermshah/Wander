import { describe, expect, it } from "vitest";
import { alike, understand } from "@/engine/commands";
import { packRoute, unpackRoute } from "@/engine/store";
import { makeRoute } from "./helpers";

describe("sharing", () => {
  it("survives a round trip through a file", async () => {
    const route = makeRoute();
    const back = await unpackRoute(await packRoute(route));
    expect(back.name).toBe("Room 3B");
    expect(back.id).not.toBe(route.id);
    expect(back.places).toEqual(route.places);
    expect(back.s).toEqual(route.s);
    expect(back.cloud).toEqual(route.cloud);
    expect(back.landmarks[0]).toMatchObject({ s: 8.8, name: "Water fountain", side: "right" });
  });
  it("rejects files that aren't routes or have been tampered with", async () => {
    await expect(unpackRoute(new Blob(["hello"]))).rejects.toThrow("isn't a Wander route");
    const route = makeRoute();
    await expect(unpackRoute(await packRoute({ ...route, places: route.places.slice(0, 100) }))).rejects.toThrow("isn't a Wander route");
    await expect(unpackRoute(await packRoute({ ...route, length: 1e9 }))).rejects.toThrow("isn't a Wander route");
    const odd = await unpackRoute(await packRoute({ ...route, landmarks: [{ id: "x", s: 9999, name: "nowhere", side: "left" }] }));
    expect(odd.landmarks).toEqual([]);
  });
});

describe("voice commands", () => {
  const routes = [{ ...makeRoute(), name: "Room 3B" }, { ...makeRoute(), name: "Front desk" }];
  it("matches names the way speech recognition hears them", () => {
    expect(alike("room three b", "Room 3B")).toBe(1);
    expect(understand("take me to room three bee", routes)).toMatchObject({ kind: "go", route: { name: "Room 3B" } });
    expect(understand("Front desk", routes)).toMatchObject({ kind: "go", route: { name: "Front desk" } });
  });
  it("understands questions and commands", () => {
    expect(understand("where am I").kind).toBe("where");
    expect(understand("what's ahead of me").kind).toBe("ahead");
    expect(understand("stop").kind).toBe("stop");
    expect(understand("say that again").kind).toBe("repeat");
    expect(understand("this is the elevator")).toEqual({ kind: "mark", name: "elevator" });
    expect(understand("purple monkey", routes).kind).toBe("unknown");
  });
});
