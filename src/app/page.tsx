import Image from "next/image";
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
              <p>Wander is an indoor guide for people who are blind or have low vision. Walk through a home or a route once, and from then on your phone talks you through it.</p>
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
              <h2>Map a whole home, stairs and all.</h2>
              <p>Walk through every room and name it. Wander notices the stairs by itself and joins the rooms into one map, floor by floor. After that, start anywhere, ask for a room, and it works out where you are and how to get there.</p>
              <Said>Slow down. Turn left, then stairs going down, about 15.</Said>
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
              <p>Being guided runs on the phone. Pictures leave it only if you sign in and scan a home into your own account.</p>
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
              <h3>Map or record</h3>
              <p>For a home, walk through every room with the phone at chest height and name each one. For one walk in a bigger building, record just that route. Stairs are noticed for you.</p>
            </li>
            <li>
              <h3>Share</h3>
              <p>A route or a home is one small file. Send it by message or AirDrop, or hand over the phone. It needs no account, and nothing is uploaded.</p>
            </li>
            <li>
              <h3>Follow</h3>
              <p>Hang the phone on a lanyard or hold it with the camera facing ahead. Wander counts down to each turn in your own steps. Ask it “where am I?” or “what’s ahead?” at any point.</p>
            </li>
          </ol>
        </section>

        <section id="scan" className="block scan">
          <div>
            <h2>Scan it with an iPhone. Walk around it on a laptop.</h2>
            <p>The iPhone app maps a home in 3D as you walk through it, using the depth sensor in Pro iPhones. Sign in on a laptop with the same account and the house is there to walk around, with W, A, S and D to move and the mouse to look.</p>
            <p>It suits a relative or a mobility teacher who wants to learn a place before describing it. The same scan lets the phone work out where it is from what it sees, which in simulated tests was about ten times closer than with a map made in the browser.</p>
            <p>The app isn’t in the App Store yet. For now you <a href={`${REPO}#the-iphone-app`}>build it from the code</a>, with a Mac to turn scans into walkthroughs.</p>
          </div>
          <figure>
            <Image src="/walkthrough.jpg" width={1440} height={860} sizes="(max-width: 60rem) 100vw, 58vw" alt="A hallway seen at eye level, with a map of the floor, a list of rooms, and labels on the door, a picture and a box." />
            <figcaption>The practice house, scanned and rebuilt.</figcaption>
          </figure>
        </section>

        <section className="block who">
          <h2>Where it earns its place</h2>
          <dl>
            <div>
              <dt>A new job or school</dt>
              <dd>Elevator to desk, desk to restroom, classroom to classroom. The routes you need every day, learned on the first one.</dd>
            </div>
            <div>
              <dt>Somewhere to stay</dt>
              <dd>A relative’s house, a vacation rental or a new apartment. Map it on the first day, then get from the bedroom to the kitchen without asking.</dd>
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
            <li>It can miss a drop. In the browser it can’t see one at all, and knows about stairs only from the map. The iPhone app does look for them, but sees stairs going down from only about five feet away. Always find the edge with your cane or foot. Both miss curbs, wet floors and clear glass.</li>
            <li>It only knows places that someone has walked through. In a mapped home it can find a way between any two rooms, but not through a door nobody went through.</li>
            <li>So far it has been tested in simulated buildings, not with travelers in real ones. Try any new route with someone beside you first.</li>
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
