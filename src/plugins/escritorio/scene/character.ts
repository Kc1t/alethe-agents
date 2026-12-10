import { type Color, Group, type Mesh, MeshStandardMaterial, SphereGeometry } from 'three'

import type { Mood } from '../officeState'
import type { OfficePalette } from '../palette'
import { approach } from './anim'
import type { Kit } from './kit'

/** Hip height when seated, in metres; the chair's cushion top sits just below. */
export const HIP_Y = 0.5

type Pose = {
  lean: number
  headPitch: number
  headRoll: number
  /** Shoulder pitch (0 hangs down, positive swings forward/up), elbow bend, sideways spread. */
  armL: [number, number, number]
  armR: [number, number, number]
  lift: number
  shake: number
  breathe: number
}

class Arm {
  readonly shoulder = new Group()
  private readonly elbow = new Group()

  constructor(kit: Kit, sleeve: MeshStandardMaterial, skin: MeshStandardMaterial, side: 1 | -1) {
    this.shoulder.position.set(0.2 * side, 0.55, 0)
    const upper = kit.mesh(kit.capsule(0.048, 0.19), sleeve)
    upper.position.y = -0.13
    this.shoulder.add(upper)
    this.elbow.position.y = -0.27
    this.shoulder.add(this.elbow)
    const fore = kit.mesh(kit.capsule(0.043, 0.17), sleeve)
    fore.position.y = -0.12
    this.elbow.add(fore)
    const cuff = kit.mesh(kit.cylinder(0.04, 0.04, 0.03, 12), skin)
    cuff.position.y = -0.225
    this.elbow.add(cuff)
    const hand = kit.mesh(kit.sphere(0.042, 12), skin)
    hand.scale.set(0.85, 1.15, 0.7)
    hand.position.y = -0.275
    this.elbow.add(hand)
  }

  pose([pitch, bend, spread]: [number, number, number], dt: number) {
    this.shoulder.rotation.x = approach(this.shoulder.rotation.x, pitch, 11, dt)
    this.shoulder.rotation.z = approach(this.shoulder.rotation.z, spread, 9, dt)
    this.elbow.rotation.x = approach(this.elbow.rotation.x, bend, 11, dt)
  }
}

/**
 * A seated person in a hoodie with headphones, facing -z, built to human proportions. Its origin
 * is the chair's centre on the floor.
 */
export class Character {
  readonly group = new Group()
  private readonly upper = new Group()
  private readonly head = new Group()
  private readonly torso: Mesh
  private readonly armL: Arm
  private readonly armR: Arm
  readonly hoodie: MeshStandardMaterial

  constructor(kit: Kit, palette: OfficePalette, accent: Color) {
    this.hoodie = kit.own(
      new MeshStandardMaterial({ color: accent.clone().lerp(palette.ink, 0.12), roughness: 0.92 }),
    )
    const skin = kit.mat(palette.skin, { roughness: 0.6 })
    const pants = kit.mat(palette.pants, { roughness: 0.95 })
    const shoe = kit.mat(palette.furnitureLight, { roughness: 0.5 })
    const sole = kit.mat(palette.ink, { roughness: 0.8 })
    const g = this.group

    // legs: thighs forward on the seat, shins down to the floor
    for (const x of [-0.1, 0.1]) {
      const thigh = kit.mesh(kit.capsule(0.068, 0.3), pants)
      thigh.rotation.x = Math.PI / 2
      thigh.position.set(x, HIP_Y, -0.19)
      g.add(thigh)
      const shin = kit.mesh(kit.capsule(0.056, 0.34), pants)
      shin.position.set(x, 0.27, -0.4)
      g.add(shin)
      const foot = kit.mesh(kit.rbox(0.09, 0.07, 0.24, 0.03), shoe)
      foot.position.set(x, 0.045, -0.45)
      g.add(foot)
      const tread = kit.mesh(kit.rbox(0.092, 0.015, 0.242, 0.006), sole)
      tread.position.set(x, 0.008, -0.45)
      g.add(tread)
    }
    const seatPad = kit.mesh(kit.capsule(0.11, 0.12), pants)
    seatPad.rotation.z = Math.PI / 2
    seatPad.position.set(0, HIP_Y, 0)
    g.add(seatPad)

    // everything above the hips leans as one
    this.upper.position.set(0, HIP_Y, 0.02)
    g.add(this.upper)
    this.torso = kit.mesh(kit.capsule(0.16, 0.28), this.hoodie)
    this.torso.scale.set(1.18, 1, 0.78)
    this.torso.position.y = 0.3
    this.upper.add(this.torso)
    const hood = kit.mesh(kit.sphere(0.12, 16), this.hoodie)
    hood.scale.set(1.2, 0.7, 0.8)
    hood.position.set(0, 0.58, 0.09)
    this.upper.add(hood)
    const pocket = kit.mesh(kit.rbox(0.2, 0.08, 0.02, 0.008), this.hoodie)
    pocket.position.set(0, 0.2, -0.125)
    this.upper.add(pocket)
    const neck = kit.mesh(kit.cylinder(0.045, 0.05, 0.08, 12), skin)
    neck.position.y = 0.64
    this.upper.add(neck)

    this.head.position.y = 0.68
    this.upper.add(this.head)
    const skull = kit.mesh(kit.sphere(0.1, 22), skin)
    skull.scale.set(0.92, 1.08, 1)
    skull.position.y = 0.11
    this.head.add(skull)
    const hairGeometry = kit.own(
      new SphereGeometry(0.107, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.58),
    )
    const hair = kit.mesh(hairGeometry, kit.mat(palette.hair, { roughness: 0.95 }))
    hair.scale.set(0.95, 1.08, 1.02)
    hair.rotation.x = 0.35
    hair.position.set(0, 0.125, 0.008)
    this.head.add(hair)
    for (const x of [-0.092, 0.092]) {
      const ear = kit.mesh(kit.sphere(0.022, 10), skin)
      ear.scale.set(0.5, 1, 0.8)
      ear.position.set(x, 0.1, 0.005)
      this.head.add(ear)
    }
    const eye = kit.mat(palette.ink, { roughness: 0.3 })
    for (const x of [-0.034, 0.034]) {
      const mesh = kit.mesh(kit.sphere(0.012, 8), eye, false, false)
      mesh.position.set(x, 0.12, -0.094)
      this.head.add(mesh)
    }
    const nose = kit.mesh(kit.sphere(0.014, 8), skin, false, false)
    nose.position.set(0, 0.095, -0.103)
    this.head.add(nose)

    // headphones in the agent's color
    const band = kit.mesh(kit.arc(0.112, 0.011), kit.mat(palette.furnitureDark, { roughness: 0.4 }))
    band.position.y = 0.12
    this.head.add(band)
    const cupMat = kit.mat(accent, { roughness: 0.35 })
    for (const x of [-0.108, 0.108]) {
      const cup = kit.mesh(kit.cylinder(0.042, 0.042, 0.03, 16), cupMat)
      cup.rotation.z = Math.PI / 2
      cup.position.set(x, 0.1, 0)
      this.head.add(cup)
    }

    this.armL = new Arm(kit, this.hoodie, skin, -1)
    this.armR = new Arm(kit, this.hoodie, skin, 1)
    this.upper.add(this.armL.shoulder, this.armR.shoulder)
  }

  update(mood: Mood, t: number, since: number, phase: number, dt: number, motion: number) {
    const m = motion
    const pose: Pose = {
      lean: 0.05,
      headPitch: 0,
      headRoll: 0,
      armL: [0.3, 1.2, 0],
      armR: [0.3, 1.2, 0],
      lift: 0,
      shake: 0,
      breathe: Math.sin(t * 1.6 + phase) * 0.01 * m,
    }
    switch (mood) {
      case 'typing':
        pose.lean = 0.14
        pose.headPitch = 0.12 + Math.sin(t * 2.6 + phase) * 0.03 * m
        pose.armL = [0.36 + Math.sin(t * 19 + phase) * 0.05 * m, 1.26, 0.05]
        pose.armR = [0.36 + Math.sin(t * 17 + phase + 1.7) * 0.05 * m, 1.26, -0.05]
        break
      case 'question':
        pose.lean = -0.04
        pose.headRoll = 0.2 + Math.sin(t * 2.2 + phase) * 0.05 * m
        pose.armL = [0.25, 1.3, 0.05]
        pose.armR = [2.75 + Math.sin(t * 6 + phase) * 0.1 * m, 0.35, 0.18]
        pose.lift = Math.abs(Math.sin(t * 3)) * 0.015 * m
        break
      case 'celebrating':
        pose.lean = -0.1
        pose.headPitch = -0.2
        pose.armL = [2.85 + Math.sin(t * 10) * 0.12 * m, 0.25, -0.32]
        pose.armR = [2.85 + Math.sin(t * 10 + 1.4) * 0.12 * m, 0.25, 0.32]
        pose.lift = Math.abs(Math.sin(since * 6.5)) * 0.22 * m
        break
      case 'sleeping':
        pose.lean = 0.42
        pose.headPitch = 0.6 + Math.sin(t * 0.9 + phase) * 0.03 * m
        pose.headRoll = 0.25
        pose.armL = [0.95, 1.55, 0.25]
        pose.armR = [0.95, 1.55, -0.25]
        pose.breathe = Math.sin(t * 0.9 + phase) * 0.025 * m
        break
      case 'error':
        pose.lean = -0.06
        pose.headPitch = 0.1
        pose.armL = [2.5, 1.7, 0.45]
        pose.armR = [2.5, 1.7, -0.45]
        pose.shake = Math.sin(t * 36) * 0.02 * m
        break
      case 'idle':
        pose.lean = -0.14
        pose.headPitch = -0.06 + Math.sin(t * 0.5 + phase) * 0.05 * m
        pose.headRoll = Math.sin(t * 0.37 + phase) * 0.06 * m
        pose.armL = [0.42, 1.15, 0.05]
        pose.armR = [0.15, 0.9, -0.12]
        break
      default:
        break
    }
    this.group.position.set(pose.shake, pose.lift, 0)
    this.upper.rotation.x = approach(this.upper.rotation.x, -pose.lean, 6, dt)
    this.torso.scale.set(1.18 + pose.breathe, 1 - pose.breathe * 0.5, 0.78 + pose.breathe)
    this.head.rotation.x = approach(this.head.rotation.x, -pose.headPitch, 7, dt)
    this.head.rotation.z = approach(this.head.rotation.z, pose.headRoll, 7, dt)
    this.armL.pose(pose.armL, dt)
    this.armR.pose(pose.armR, dt)
  }
}
