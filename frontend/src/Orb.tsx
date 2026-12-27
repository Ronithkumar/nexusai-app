import { memo } from 'react'

// A stack of fine, phase-shifted curves gives the little glass sphere its folded surface.
function weave(phase: number, width: number) {
  return Array.from({ length: 62 }, (_, i) => {
    const t = i / 61
    const d = [
      'M -20', 64 + 54 * t,
      'C', 37, -7 + 99 * t, 44, 190 - 123 * t, 101, 56 + 38 * t,
      'S', 145, -14 + 75 * t, 191, 80 + 20 * t,
    ].join(' ')
    return <path key={i} d={d} fill="none" stroke="url(#thread)" strokeWidth={width}
      transform={'rotate(' + phase + ' 80 80)'} />
  })
}

export const Orb = memo(function Orb() {
  return <svg className="orb" viewBox="0 0 160 160" aria-hidden="true">
    <defs>
      <clipPath id="sphere"><circle cx="80" cy="80" r="78" /></clipPath>
      <radialGradient id="core" cx=".35" cy=".19" r=".85">
        <stop stopColor="#ecffff"/><stop offset=".24" stopColor="#96e4ff"/>
        <stop offset=".5" stopColor="#459dff"/><stop offset=".79" stopColor="#1647fa"/>
        <stop offset=".95" stopColor="#3097ff"/><stop offset="1" stopColor="#a9eaff"/>
      </radialGradient>
      <linearGradient id="surf" x1=".27" y1="0" x2=".66" y2=".93">
        <stop stopColor="#c7fbff"/><stop offset=".2" stopColor="#47d7ff"/>
        <stop offset=".5" stopColor="#176afe"/><stop offset=".85" stopColor="#202ce9"/>
        <stop offset="1" stopColor="#9394ff"/>
      </linearGradient>
      <linearGradient id="thread">
        <stop stopColor="#fff" stopOpacity=".07"/><stop offset=".29" stopColor="#cefcff" stopOpacity=".7"/>
        <stop offset=".56" stopColor="#c3f9ff" stopOpacity=".13"/><stop offset=".8" stopColor="#fff" stopOpacity=".8"/>
        <stop offset="1" stopColor="#fff" stopOpacity=".15"/>
      </linearGradient>
      <radialGradient id="edge" r=".51">
        <stop offset=".79" stopColor="#8ceaff" stopOpacity="0"/><stop offset=".95" stopColor="#cafbff" stopOpacity=".32"/>
        <stop offset="1" stopColor="#fff" stopOpacity=".8"/>
      </radialGradient>
      <filter id="silk"><feGaussianBlur stdDeviation="4" /></filter>
    </defs>
    <g clipPath="url(#sphere)">
      <circle cx="80" cy="80" r="78" fill="url(#core)" />
      <g filter="url(#silk)">
        <path fill="url(#surf)" d="M-10 74C37 11 61 146 115 56S184 80 167 157L25 177Z"/>
        <path fill="#0942ef" d="M-18 44Q4 160 99 73T178 68Q150 8 96 55T-18 44" />
        <path fill="#82edff" d="M-10 107C51 177 86 55 159 79C76 77 60 202-10 107" />
        <path fill="#fff" d="M-8 67C47 45 62 119 125 60C69 133 35 46-8 67" />
        <path fill="#99ccff" d="M65 159Q153 125 140 15Q130 121 65 159" />
      </g>
      {weave(-21, .42)}
      {weave(134, .32)}
      <circle cx="80" cy="80" r="78" fill="url(#edge)" />
    </g>
  </svg>
})
