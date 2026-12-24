import Link from "next/link";
import { Mark } from "@/components/Mark";
import { Said } from "@/components/Said";
import { Stage } from "@/components/Stage";
import "./home.css";

const REPO = "https://github.com/veermshah/Wander";

export default function Home() {
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="top">
        <Link href="/" className="wordmark">
          <Mark />
          Wander
        </Link>
        <nav aria-label="Main">
          <a href="#use">How to use it</a>
          <a href="#limits">Limits</a>
          <Link href="/app" className="open">
            Open Wander
          </Link>
        </nav>
      </header>

      <main id="main">
        <Stage>
          <section data-chapter className="chapter first">
            <div>
              <h1>Walk it once together. Then walk it on your own.</h1>
              <p>Wander is an indoor guide for people who are blind or have low vision. Someone walks a route with you once. From then on, your phone talks you through it.</p>
              <div className="actions">
                <Link className="button" href="/app/walk?practice=1">
                  Try a practice walk
                </Link>
                <Link className="button quiet" href="/app">
                  Open Wander
                </Link>
              </div>
            </div>
          </section>
          <section data-chapter className="chapter">
            <div>
              <h2>Your cane reads the next step. Wander reads the hallway.</h2>
              <p>A cane finds what is about three feet away. Wander measures the next fifteen with the phone’s camera, so you hear about the corner before you reach it.</p>
              <Said>In 7 steps, turn left.</Said>
            </div>
          </section>
          <section data-chapter className="chapter">
            <div>
              <h2>One walk is the whole setup.</h2>
              <p>Press record and walk. Wander remembers how each part of the route looks and how many steps it took. There are no beacons to install and no floor plan to upload.</p>
              <Said>Water fountain, on your right.</Said>
            </div>
          </section>
          <section data-chapter className="chapter">
            <div>
              <h2>It speaks up when something is in the way.</h2>
              <p>Chairs get moved and cabinet doors get left open. Wander warns you about things on the floor, and about things at head height that a cane passes under.</p>
              <Said>Chair, 3 steps ahead. Clear on the right.</Said>
              <Said>Watch your head, 3 steps ahead.</Said>
            </div>
          </section>
          <section data-chapter className="chapter">
            <div>
              <h2>When it isn’t sure, it says stop.</h2>
              <p>A wrong direction is worse than none. If the view stops matching the route, Wander tells you to stop, looks for something it knows, and carries on once it has found it.</p>
              <Said>Stop. I’ve lost my place. Turn slowly while I look.</Said>
            </div>
          </section>
          <section data-chapter className="chapter last">
            <div>
              <h2>Then you’re there, and nobody had to take you.</h2>
              <p>It all runs on the phone. Camera pictures are never saved and never leave it.</p>
              <Said>You’ve arrived. Room 3B.</Said>
              <div className="actions">
                <Link className="button" href="/app/walk?practice=1">
                  Try a practice walk
                </Link>
                <Link className="button quiet" href="/app/record">
                  Record a route
                </Link>
              </div>
            </div>
          </section>
        </Stage>

        <section id="use" className="block use">
          <h2>How to use it</h2>
          <ol>
            <li>
              <h3>Record</h3>
              <p>Someone who knows the way holds the phone at chest height and walks it at a normal pace. Say or tap a name when you pass something worth knowing, like a fountain or an elevator.</p>
            </li>
            <li>
              <h3>Share</h3>
              <p>The route is one small file. Send it by message or AirDrop, or hand over the phone. There is no account and nothing is uploaded.</p>
            </li>
            <li>
              <h3>Follow</h3>
              <p>Hang the phone on a lanyard or hold it with the camera facing ahead. Wander counts down to each turn in your own steps. Ask it “where am I?” or “what’s ahead?” at any point.</p>
            </li>
          </ol>
        </section>

        <section className="block who">
          <h2>Where it earns its place</h2>
          <dl>
            <div>
              <dt>A new job or school</dt>
              <dd>Elevator to desk, desk to restroom, classroom to classroom. The routes you need every day, learned on the first one.</dd>
            </div>
            <div>
              <dt>Mobility lessons</dt>
              <dd>Teachers record the lesson route, and students repeat it between visits with a voice that says the same landmarks.</dd>
            </div>
            <div>
              <dt>Appointments</dt>
              <dd>Reception walks the route to the clinic once and shares it with everyone who needs it after that.</dd>
            </div>
          </dl>
        </section>

        <section id="limits" className="block limits">
          <h2>What it can’t do</h2>
          <ul>
            <li>It does not replace a cane, a guide dog or your own judgment. Use it alongside them.</li>
            <li>It cannot see stairs going down, curbs, wet floors or clear glass. A cane can find most of these. Wander can’t.</li>
            <li>It only knows routes that someone has walked and recorded. It can’t plan a new one.</li>
            <li>So far it has been tested in a simulated building, not with travellers in real ones. Try any new route with someone beside you first.</li>
          </ul>
        </section>
      </main>

      <footer className="bottom">
        <Link href="/" className="wordmark">
          <Mark />
          Wander
        </Link>
        <p>
          Free and open source. <a href={REPO}>Read the code on GitHub</a>.
        </p>
        <p>
          Grew out of a Hack the North 2026 project by <a href="https://github.com/balebbae">Caleb Bae</a>, <a href="https://github.com/AlanRoybal">Alan Roybal</a>, <a href="https://github.com/veermshah">Veer Shah</a> and{" "}
          <a href="https://github.com/AyroEscobar">Ayro Escobar</a>.
        </p>
        <p>
          The walking figure is adapted from <a href="https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CesiumMan">Cesium Man</a> by Cesium, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.
        </p>
      </footer>
    </>
  );
}
