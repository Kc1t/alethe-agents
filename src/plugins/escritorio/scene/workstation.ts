import {
  AdditiveBlending,
  CanvasTexture,
  type Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  type Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  SRGBColorSpace,
  type Texture,
} from 'three'

import type { Mood } from '../officeState'
import type { OfficePalette } from '../palette'
import { approach, Pop } from './anim'
import { Character } from './character'
import type { Kit } from './kit'
import { css } from './textures'

// the worker faces local -z; the desk group is turned so that is world -x
export const DESK_ROTATION = Math.PI / 2
// in desk space the camera sits towards (-1, 0, 1): turning the swivel this far faces it
const FACE_CAMERA = (Math.PI * 3) / 4
export const DESK_TOP = 0.76
const CHAIR_Z = 0.68
const SCREEN_W = 320
const SCREEN_H = 140

type CodeLine = { indent: number; width: number; tone: number }

function seeded(seed: number) {
  let state = seed % 2147483647 || 1
  return () => {
    state = (state * 16807) % 2147483647
    return (state - 1) / 2147483646
  }
}

function hashKey(key: string): number {
  let hash = 7
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0
  return Math.abs(hash) + 1
}

/** One workstation: desk, curved monitor, tower, chair and the person working there. */
export class Workstation {
  readonly group = new Group()
  readonly hit: Mesh
  readonly anchor = new Object3D()
  readonly pop: Pop
  mood: Mood = 'idle'
  burst = false

  private moodSince = 0
  private readonly phase: number
  private readonly lines: CodeLine[]
  private readonly swivel = new Group()
  private readonly character: Character
  private readonly ctx: CanvasRenderingContext2D | null
  private readonly screen: CanvasTexture
  private readonly screenGlow: MeshBasicMaterial
  private readonly led: MeshStandardMaterial
  private readonly fans: MeshStandardMaterial
  private readonly pool: MeshBasicMaterial
  private lastDraw = -1
  private drawnMood: Mood | null = null
  private turn = 0
  private hovered = false
  private scale = 1

  constructor(
    kit: Kit,
    private readonly palette: OfficePalette,
    readonly accent: Color,
    key: string,
    spot: Texture,
  ) {
    const random = seeded(hashKey(key))
    this.phase = random() * Math.PI * 2
    this.lines = Array.from({ length: 48 }, () => ({
      indent: Math.floor(random() * 4),
      width: 0.18 + random() * 0.55,
      tone: Math.floor(random() * 4),
    }))
    const p = palette
    const dark = kit.mat(p.furnitureDark, { roughness: 0.42 })
    const light = kit.mat(p.furnitureLight, { roughness: 0.55 })
    const metal = kit.mat(p.metal, { roughness: 0.3, metalness: 0.7 })
    const rubber = kit.mat(p.ink, { roughness: 0.85 })
    const g = this.group

    // desk: black top, white drawer pedestal, metal leg panel
    const top = kit.mesh(kit.rbox(1.5, 0.035, 0.72, 0.01), dark)
    top.position.set(0, DESK_TOP - 0.0175, 0)
    g.add(top)
    const pedestal = kit.mesh(kit.rbox(0.42, DESK_TOP - 0.05, 0.66, 0.012), light)
    pedestal.position.set(-0.5, (DESK_TOP - 0.05) / 2 + 0.02, 0)
    g.add(pedestal)
    for (let i = 0; i < 3; i++) {
      const slit = kit.mesh(kit.box(0.4, 0.006, 0.004), dark, false, false)
      slit.position.set(-0.5, 0.26 + i * 0.16, 0.332)
      g.add(slit)
      const handle = kit.mesh(kit.rbox(0.1, 0.012, 0.02, 0.005), metal)
      handle.position.set(-0.5, 0.2 + i * 0.16, 0.34)
      g.add(handle)
    }
    const leg = kit.mesh(kit.rbox(0.035, DESK_TOP - 0.035, 0.66, 0.008), dark)
    leg.position.set(0.72, (DESK_TOP - 0.035) / 2, 0)
    g.add(leg)
    const modesty = kit.mesh(kit.rbox(0.9, 0.32, 0.02, 0.006), dark)
    modesty.position.set(0.2, 0.52, -0.32)
    g.add(modesty)
    const pad = kit.mesh(
      kit.rbox(0.82, 0.004, 0.34, 0.002),
      kit.mat(p.fabric, { roughness: 1 }),
      false,
      true,
    )
    pad.position.set(0.05, DESK_TOP + 0.002, 0.16)
    g.add(pad)

    // LED strip under the front edge, near the floor, and the pool of light it throws
    this.led = kit.own(
      new MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 3 }),
    )
    const strip = kit.mesh(kit.box(1.36, 0.012, 0.018), this.led, false, false)
    strip.position.set(0.1, 0.03, 0.31)
    g.add(strip)
    this.pool = kit.own(
      new MeshBasicMaterial({
        map: spot,
        color: accent,
        transparent: true,
        opacity: p.day ? 0.12 : 0.42,
        blending: AdditiveBlending,
        depthWrite: false,
      }),
    )
    const pool = kit.mesh(kit.plane(2.2, 1.3), this.pool, false, false)
    pool.rotation.x = -Math.PI / 2
    pool.position.set(0.1, 0.004, 0.5)
    g.add(pool)
    const contact = kit.own(
      new MeshBasicMaterial({
        map: spot,
        color: p.ink,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      }),
    )
    const shade = kit.mesh(kit.plane(2.0, 1.0), contact, false, false)
    shade.rotation.x = -Math.PI / 2
    shade.position.set(0, 0.003, 0)
    g.add(shade)

    // curved monitor on a stand
    const radius = 1.1
    const arc = 0.6
    const screenGeometry = kit.own(
      new CylinderGeometry(radius, radius, 0.34, 32, 1, true, Math.PI - arc / 2, arc),
    )
    const canvas = document.createElement('canvas')
    canvas.width = SCREEN_W
    canvas.height = SCREEN_H
    this.ctx = canvas.getContext('2d')
    this.screen = kit.own(new CanvasTexture(canvas))
    this.screen.colorSpace = SRGBColorSpace
    // seen from the inside of the arc, so the image is mirrored back
    this.screen.repeat.x = -1
    this.screen.offset.x = 1
    this.screenGlow = kit.own(
      new MeshBasicMaterial({ map: this.screen, side: DoubleSide, toneMapped: false }),
    )
    const screen = kit.mesh(screenGeometry, this.screenGlow, false, false)
    screen.position.set(0, DESK_TOP + 0.36, -0.18 + radius)
    g.add(screen)
    const shellGeometry = kit.own(
      new CylinderGeometry(
        radius + 0.012,
        radius + 0.012,
        0.36,
        32,
        1,
        true,
        Math.PI - arc / 2 - 0.006,
        arc + 0.012,
      ),
    )
    const shellMat = kit.own(
      new MeshStandardMaterial({ color: p.furnitureDark, roughness: 0.5, side: DoubleSide }),
    )
    const shell = kit.mesh(shellGeometry, shellMat)
    shell.position.copy(screen.position)
    g.add(shell)
    const neck = kit.mesh(kit.rbox(0.05, 0.3, 0.035, 0.01), metal)
    neck.position.set(0, DESK_TOP + 0.15, -0.21)
    g.add(neck)
    const foot = kit.mesh(kit.rbox(0.26, 0.012, 0.16, 0.006), metal)
    foot.position.set(0, DESK_TOP + 0.006, -0.2)
    g.add(foot)

    // keyboard, mouse, mug
    const keyboard = kit.mesh(kit.rbox(0.42, 0.018, 0.13, 0.006), rubber)
    keyboard.position.set(-0.02, DESK_TOP + 0.013, 0.2)
    g.add(keyboard)
    const keys = kit.mesh(
      kit.box(0.39, 0.004, 0.105),
      kit.mat(p.metal, { roughness: 0.6 }),
      false,
      false,
    )
    keys.position.set(-0.02, DESK_TOP + 0.024, 0.2)
    g.add(keys)
    const mouse = kit.mesh(kit.rbox(0.06, 0.028, 0.1, 0.014), light)
    mouse.position.set(0.32, DESK_TOP + 0.016, 0.2)
    g.add(mouse)
    const mug = kit.mesh(
      kit.cylinder(0.042, 0.038, 0.1, 16),
      kit.mat(p.furnitureLight, { roughness: 0.3 }),
    )
    mug.position.set(-0.6, DESK_TOP + 0.05, -0.12)
    g.add(mug)

    // white tower beside the desk, glass side lit by RGB fans in the agent's color
    const tower = kit.mesh(kit.rbox(0.22, 0.46, 0.46, 0.012), light)
    tower.position.set(0.98, 0.25, -0.05)
    g.add(tower)
    const glass = kit.mesh(
      kit.box(0.01, 0.38, 0.38),
      kit.mat(p.ink, { roughness: 0.1, metalness: 0.2 }),
      false,
      false,
    )
    glass.position.set(0.98, 0.26, 0.183)
    glass.rotation.y = Math.PI / 2
    g.add(glass)
    this.fans = kit.own(
      new MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 2.4 }),
    )
    for (const y of [0.15, 0.37]) {
      const fan = kit.mesh(
        kit.own(new CylinderGeometry(0.07, 0.07, 0.006, 20, 1, true)),
        this.fans,
        false,
        false,
      )
      fan.rotation.x = Math.PI / 2
      fan.position.set(0.98, y, 0.19)
      g.add(fan)
    }
    const towerFoot = kit.mesh(kit.box(0.2, 0.02, 0.44), rubber)
    towerFoot.position.set(0.98, 0.01, -0.05)
    g.add(towerFoot)

    // gaming chair; the swivel turns chair and person together
    this.swivel.position.set(0, 0, CHAIR_Z)
    g.add(this.swivel)
    const s = this.swivel
    const fabric = kit.mat(p.fabric, { roughness: 0.95 })
    const trim = kit.mat(accent.clone().lerp(p.ink, 0.25), { roughness: 0.8 })
    for (let i = 0; i < 5; i++) {
      const angle = (i / 5) * Math.PI * 2
      const spoke = kit.mesh(kit.rbox(0.035, 0.03, 0.3, 0.01), rubber)
      spoke.position.set(Math.sin(angle) * 0.15, 0.06, Math.cos(angle) * 0.15)
      spoke.rotation.y = angle
      s.add(spoke)
      const caster = kit.mesh(kit.sphere(0.025, 10), rubber)
      caster.position.set(Math.sin(angle) * 0.29, 0.025, Math.cos(angle) * 0.29)
      s.add(caster)
    }
    const gas = kit.mesh(kit.cylinder(0.025, 0.03, 0.28, 12), metal)
    gas.position.y = 0.2
    s.add(gas)
    const seat = kit.mesh(kit.rbox(0.5, 0.09, 0.5, 0.04), fabric)
    seat.position.y = 0.39
    s.add(seat)
    for (const x of [-0.23, 0.23]) {
      const bolster = kit.mesh(kit.rbox(0.06, 0.06, 0.48, 0.025), trim)
      bolster.position.set(x, 0.44, 0)
      s.add(bolster)
      const arm = kit.mesh(kit.rbox(0.06, 0.03, 0.26, 0.012), rubber)
      arm.position.set(x * 1.12, 0.62, 0.02)
      s.add(arm)
      const post = kit.mesh(kit.rbox(0.025, 0.2, 0.025, 0.008), rubber)
      post.position.set(x * 1.12, 0.52, 0.08)
      s.add(post)
    }
    const back = new Group()
    back.position.set(0, 0.42, 0.24)
    back.rotation.x = 0.12
    s.add(back)
    const backrest = kit.mesh(kit.rbox(0.48, 0.78, 0.09, 0.04), fabric)
    backrest.position.y = 0.42
    back.add(backrest)
    for (const x of [-0.17, 0.17]) {
      const stripe = kit.mesh(kit.rbox(0.07, 0.7, 0.092, 0.02), trim)
      stripe.position.set(x, 0.42, 0.002)
      back.add(stripe)
    }
    const pillow = kit.mesh(kit.rbox(0.24, 0.1, 0.06, 0.03), trim)
    pillow.position.set(0, 0.72, -0.06)
    back.add(pillow)

    this.character = new Character(kit, p, accent)
    s.add(this.character.group)

    this.anchor.position.set(0, 1.62, CHAIR_Z)
    g.add(this.anchor)

    this.hit = kit.mesh(
      kit.box(1.6, 1.6, 1.7),
      kit.own(new MeshBasicMaterial({ visible: false })),
      false,
      false,
    )
    this.hit.position.set(0.1, 0.8, 0.35)
    this.hit.userData.deskKey = key
    g.add(this.hit)

    this.group.rotation.y = DESK_ROTATION
    this.pop = new Pop(this.group)
  }

  setMood(mood: Mood, now: number) {
    if (mood === this.mood) return
    if (mood === 'celebrating') this.burst = true
    this.mood = mood
    this.moodSince = now
  }

  setHovered(hovered: boolean) {
    this.hovered = hovered
  }

  update(t: number, dt: number, motion: number) {
    this.pop.update(dt)
    const mood = this.mood
    const present = mood !== 'off'
    this.character.group.visible = present

    const wantTurn =
      mood === 'question' ? FACE_CAMERA * 0.8 : mood === 'celebrating' ? FACE_CAMERA * 0.5 : 0
    this.turn = approach(this.turn, wantTurn, 4, dt)
    this.swivel.rotation.y =
      this.turn + (mood === 'typing' ? Math.sin(t * 0.6 + this.phase) * 0.04 * motion : 0)
    if (present) this.character.update(mood, t, t - this.moodSince, this.phase, dt, motion)

    this.character.hoodie.emissive.copy(this.accent)
    this.character.hoodie.emissiveIntensity = this.hovered ? 0.25 : 0
    this.scale = approach(this.scale, this.hovered ? 1.03 : 1, 10, dt)
    if (this.pop.shown) this.group.scale.multiplyScalar(this.scale)

    const tone =
      mood === 'error'
        ? this.palette.offline
        : mood === 'question'
          ? this.palette.waiting
          : this.accent
    this.led.color.copy(tone)
    this.led.emissive.copy(tone)
    this.pool.color.copy(tone)
    const pulse =
      mood === 'typing'
        ? 3 + Math.sin(t * 7 + this.phase) * 0.8 * motion
        : mood === 'error'
          ? 1.5 + Math.abs(Math.sin(t * 5)) * 3
          : mood === 'off' || mood === 'sleeping'
            ? 0.7
            : 2.4
    this.led.emissiveIntensity = pulse
    this.pool.opacity = (this.palette.day ? 0.1 : 0.38) * Math.min(1, pulse / 2.4)
    this.fans.emissiveIntensity = mood === 'off' ? 0.1 : mood === 'typing' ? 3 : 1.8

    this.drawScreen(t)
  }

  private drawScreen(t: number) {
    const ctx = this.ctx
    if (!ctx) return
    const mood = this.mood
    const fps =
      mood === 'typing' ? 12 : mood === 'error' || mood === 'question' ? 6 : mood === 'off' ? 0 : 3
    if (mood === this.drawnMood && (fps === 0 || t - this.lastDraw < 1 / fps)) return
    this.lastDraw = t
    this.drawnMood = mood
    const { palette, accent } = this
    const w = SCREEN_W
    const h = SCREEN_H
    if (mood === 'off') {
      ctx.fillStyle = css(palette.ink)
      ctx.fillRect(0, 0, w, h)
      this.screen.needsUpdate = true
      return
    }
    const tint = mood === 'error' ? palette.offline : accent
    ctx.fillStyle = css(palette.ink.clone().lerp(tint, mood === 'sleeping' ? 0.05 : 0.14))
    ctx.fillRect(0, 0, w, h)
    // a sidebar and an editor pane, like an agent's terminal
    ctx.fillStyle = css(palette.paper, 0.06)
    ctx.fillRect(0, 0, 54, h)
    ctx.fillStyle = css(accent, 0.6)
    ctx.fillRect(10, 12, 34, 5)

    const scroll = mood === 'typing' ? Math.max(0, Math.floor(t * 9)) : 0
    const tones = [accent, palette.paper, palette.working, palette.waiting]
    const rows = 10
    const visibleRows = mood === 'typing' ? rows : 7
    const dim =
      mood === 'sleeping'
        ? 0.15
        : mood === 'question' || mood === 'error' || mood === 'celebrating'
          ? 0.22
          : 0.65
    for (let row = 0; row < visibleRows; row++) {
      const line = this.lines[(row + scroll) % this.lines.length]
      ctx.fillStyle = css(tones[line.tone], dim)
      const x = 66 + line.indent * 14
      ctx.fillRect(x, 12 + row * 12, line.width * (w - x - 16), 5)
    }
    if (mood === 'idle' && Math.floor(t * 2) % 2 === 0) {
      ctx.fillStyle = css(palette.paper, 0.8)
      ctx.fillRect(66, 12 + visibleRows * 12, 9, 8)
    }
    const center = (glyph: string, color: Color, alpha = 1) => {
      ctx.fillStyle = css(color, alpha)
      ctx.font = 'bold 84px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(glyph, w / 2 + 20, h / 2 + 4)
    }
    if (mood === 'question') center('?', palette.waiting, 0.6 + Math.abs(Math.sin(t * 4)) * 0.4)
    if (mood === 'error') center('!', palette.offline, Math.floor(t * 4) % 2 === 0 ? 1 : 0.55)
    if (mood === 'celebrating') {
      ctx.strokeStyle = css(palette.working)
      ctx.lineWidth = 13
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(w / 2 - 12, h / 2 + 2)
      ctx.lineTo(w / 2 + 10, h / 2 + 24)
      ctx.lineTo(w / 2 + 52, h / 2 - 22)
      ctx.stroke()
    }
    if (mood === 'sleeping') {
      const x = 60 + (Math.sin(t * 0.6 + this.phase) * 0.5 + 0.5) * (w - 90)
      const y = (Math.cos(t * 0.45 + this.phase) * 0.5 + 0.5) * (h - 26)
      ctx.fillStyle = css(accent, 0.5)
      ctx.fillRect(x, y, 26, 26)
    }
    this.screen.needsUpdate = true
  }
}

export function isDeskHit(object: Object3D | null): string | null {
  let current: Object3D | null = object
  while (current) {
    const key = current.userData.deskKey
    if (typeof key === 'string') return key
    current = current.parent
  }
  return null
}
