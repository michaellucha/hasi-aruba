/** The drawn pieces of the coast: boat, lighthouse, bird and wavelets. Used by the home map and the page bands. */
function CoastShapes() {
  return (
    <>
    <g id="boat">
      <path
        d="M-48 9q45 9 89-2M-47 17h48m8 0h17"
        fill="none"
        stroke="#93efed"
        strokeWidth="3"
        opacity=".7"
        strokeLinecap="round"
      />
      <path d="M-35 -5l70 -2 -12 11h-47Z" fill="#fff" />
      <path d="M-3 -14v-59q-28 34-30 59" fill="#fdf9e6" />
      <path d="M3 -14v-46l26 46" fill="#ffb51b" />
      <path d="M0 -80v73" stroke="white" strokeWidth="2" />
    </g>
    <g id="beacon">
      <ellipse cx="9" cy="1" rx="40" ry="10" fill="#075771" opacity=".25" />
      <path d="M-21 0l11-79h22L22 0z" fill="#fffdf0" />
      <path d="M4 -79h8L22 0H6z" fill="#dba768" />
      <path d="M-19 -82h38l-6 10h-26zM-13 -101h26v19h-26z" fill="#103e59" />
      <path d="M-7 -97H6v12H-7z" fill="#ffc448" />
      <path d="M-20 -101L0 -116l20 15z" fill="#f07f4b" />
      <path
        d="M0 -115v-9M-1 -58v6m0 15v6m0 19v10"
        stroke="#0a3652"
        strokeWidth="5"
        strokeLinecap="round"
      />
    </g>
    <g id="bird" fill="none" stroke="#b3ebe5" strokeWidth="4" strokeLinecap="round">
      <path d="M-19 -7Q-5 -9 0 0Q4 -12 18 -15" />
    </g>
    <g id="wavelets" fill="none" opacity=".46" stroke="#69d4d7" strokeWidth="3.4" strokeLinecap="round">
      <path d="M0 0h33m8 0h15M-19 13h30m10 0h59M19 26h21" />
    </g>
    </>
  );
}

/** A small corner of the coast for the navy band on inner pages: lighthouse, boat, birds. */
export function BandCoast() {
  return (
    <svg className="band-art" viewBox="0 0 440 220" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <CoastShapes />
      </defs>
      <use href="#wavelets" x="28" y="168" />
      <use href="#wavelets" x="214" y="52" />
      <ellipse cx="330" cy="190" rx="112" ry="19" fill="#0e6f8f" opacity=".5" />
      <path d="M238 190Q268 164 322 166Q392 163 424 190Q330 203 238 190Z" fill="#f5dfa6" />
      <path d="M262 187Q292 172 330 173" fill="none" stroke="#fff6d6" strokeWidth="3" strokeLinecap="round" opacity=".8" />
      <use href="#beacon" transform="translate(342 181)" />
      <use href="#boat" transform="translate(112 166) rotate(-5) scale(.82)" />
      <use href="#bird" x="176" y="62" />
      <use href="#bird" transform="translate(222 38) scale(.68)" />
      <use href="#bird" transform="translate(236 78) scale(.51)" />
    </svg>
  );
}

// Illustrated overlay on the OpenStreetMap-derived relief. Coordinates are in the same viewBox as the pins.
export function Coast({ guide }: { guide: string }) {
  return (
    <svg className="chart" viewBox="0 0 1260 1020" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <CoastShapes />
      </defs>

      <g opacity=".9">
        <use href="#wavelets" x="56" y="360" />
        <use href="#wavelets" x="480" y="895" />
        <use href="#wavelets" x="1090" y="461" />
        <use href="#wavelets" x="1190" y="733" />
        <use href="#wavelets" x="437" y="89" />
      </g>
      <g fill="none" stroke="#fff9cd" strokeLinejoin="round" strokeLinecap="round">
        <path
          d="M183 149 Q285 209 271 313T203 445 Q202 499 301 528 L344 574 Q419 574 463 644T599 731 Q658 783 743 814 L887 864 Q991 858 1080 925L1129 930"
          strokeWidth="6"
          opacity=".88"
        />
        <path
          d="M271 313L304 323 359 401 455 454 562 501 624 605 650 606 690 658 771 728 887 864M301 528L353 465 455 454 422 414 392 401 373 365M344 574L450 556 540 603 624 605 599 731M743 814L771 728M455 454L450 556M245 394L359 401 353 465M526 521L493 554 463 644"
          opacity=".7"
          strokeWidth="3.8"
        />
      </g>
      <use href="#beacon" transform="translate(193 160) scale(.92)" />
      <use href="#boat" transform="translate(145 720) rotate(-8) scale(.9)" />
      <use href="#boat" transform="translate(969 447) rotate(8) scale(.72)" />
      <use href="#bird" x="403" y="194" />
      <use href="#bird" transform="translate(455 165) scale(.68)" />
      <use href="#bird" transform="translate(468 210) scale(.51)" />
      <g className="compass" transform="translate(1213 111)" stroke="#a0dadf" fill="none" strokeWidth="2">
        <circle r="30" opacity=".55" />
        <path d="M-44 0H44M0 44v-88" opacity=".6" />
        <path d="M0 -40L-10 8 0 0 10 8Z" fill="#f8f9e9" />
        <path d="M0 40L-10 -8 0 0 10 -8Z" fill="#9cd2d6" />
        <text y="-55" textAnchor="middle" fill="#c2e8f1" stroke="none" fontSize="23" fontWeight="700">
          N
        </text>
      </g>
      <g className="places">
        <text x="202" y="301" textAnchor="end">
          Noord
        </text>
        <text x="260" y="584" textAnchor="end">
          Oranjestad
        </text>
        <text x="765" y="550">
          Santa Cruz
        </text>
        <text x="884" y="938" textAnchor="end">
          San Nicolas
        </text>
      </g>
      <circle cx="319" cy="551" r="10" fill="white" stroke="#0a4264" strokeWidth="5" />
      <path
        id="guide"
        d={guide}
        fill="none"
        stroke="#b2f4eb"
        strokeWidth="3.5"
        strokeDasharray="7 11"
        strokeLinecap="round"
      />
    </svg>
  );
}
