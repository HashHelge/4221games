// Das grüne Crash-Pferd (eigene, einfache Zeichnung) – Blick nach rechts, im Galopp
export const HORSE_SVG = `
<svg class="horse" viewBox="0 0 140 100" aria-hidden="true">
  <defs>
    <linearGradient id="hBody" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#5fe39a"/><stop offset="1" stop-color="#1a9a52"/>
    </linearGradient>
  </defs>
  <g stroke="#eafff2" stroke-width="1.6" stroke-linejoin="round">
    <g class="h-legs-far" fill="#14803f">
      <g class="leg lf2"><rect x="86" y="52" width="7" height="21" rx="3.5"/><rect x="86.5" y="69" width="6" height="16" rx="3"/><rect x="85" y="83" width="9" height="5" rx="2" fill="#0a3d22"/></g>
      <g class="leg lb2"><rect x="40" y="52" width="8" height="21" rx="4"/><rect x="41" y="69" width="6" height="16" rx="3"/><rect x="39.5" y="83" width="9" height="5" rx="2" fill="#0a3d22"/></g>
    </g>
    <path class="h-tail" d="M33 40 C 20 34, 10 44, 6 62 C 5 68, 9 70, 12 65 C 16 56, 22 50, 32 48 Z" fill="#1a9a52"/>
    <path d="M30 46 C 32 34, 52 31, 74 33 C 84 34, 92 36, 98 44 C 102 52, 98 62, 88 65 C 74 69, 52 68, 40 65 C 32 62, 29 54, 30 46 Z" fill="url(#hBody)"/>
    <path d="M80 42 C 86 30, 94 18, 102 10 L 114 18 C 108 30, 102 44, 98 56 Z" fill="url(#hBody)"/>
    <path d="M100 9 C 108 6, 122 12, 131 22 C 135 27, 132 33, 126 32 C 120 31, 113 29, 108 27 Z" fill="url(#hBody)"/>
    <path d="M103 9 L 105 -1 L 111 8 Z" fill="#1a9a52"/>
  </g>
  <path d="M98 10 C 92 18, 86 28, 81 40 L 87 42 C 92 31, 97 21, 104 13 Z" fill="#0f6b3a"/>
  <circle cx="114" cy="16" r="2.7" fill="#fff"/><circle cx="114.7" cy="16.3" r="1.5" fill="#0a2c18"/>
  <circle cx="128.2" cy="26.5" r="1.2" fill="#0a3d22"/>
  <g class="h-legs-near" fill="#2bb866" stroke="#eafff2" stroke-width="1.6">
    <g class="leg lf1"><rect x="90" y="54" width="8" height="21" rx="4"/><rect x="91" y="71" width="6" height="15" rx="3"/><rect x="89.5" y="84" width="9" height="5" rx="2" fill="#0a3d22"/></g>
    <g class="leg lb1"><rect x="34" y="54" width="9" height="21" rx="4.5"/><rect x="35.5" y="71" width="6" height="15" rx="3"/><rect x="34" y="84" width="9" height="5" rx="2" fill="#0a3d22"/></g>
  </g>
</svg>`;
