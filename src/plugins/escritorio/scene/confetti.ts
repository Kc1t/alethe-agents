import {
  Color,
  DoubleSide,
  DynamicDrawUsage,
  InstancedMesh,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  Vector3,
} from 'three'

const MAX = 360
const LIFE = 2.4
const GRAVITY = -6.5

type Piece = { position: Vector3; velocity: Vector3; spin: Vector3; age: number; alive: boolean }

/** Paper bits thrown when an agent finishes, drawn as one instanced mesh. */
export class Confetti {
  readonly mesh: InstancedMesh
  private readonly pieces: Piece[]
  private readonly dummy = new Object3D()
  private next = 0

  constructor() {
    const geometry = new PlaneGeometry(0.08, 0.05)
    const material = new MeshBasicMaterial({ side: DoubleSide, toneMapped: false })
    this.mesh = new InstancedMesh(geometry, material, MAX)
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.pieces = Array.from({ length: MAX }, () => ({
      position: new Vector3(),
      velocity: new Vector3(),
      spin: new Vector3(),
      age: 0,
      alive: false,
    }))
    this.dummy.scale.setScalar(0)
    this.dummy.updateMatrix()
    const blank = new Color()
    for (let i = 0; i < MAX; i++) {
      this.mesh.setMatrixAt(i, this.dummy.matrix)
      // creates the color attribute up front so the shader never has to recompile mid-burst
      this.mesh.setColorAt(i, blank)
    }
  }

  burst(origin: Vector3, colors: Color[], count = 46) {
    for (let n = 0; n < count; n++) {
      const index = this.next
      this.next = (this.next + 1) % MAX
      const piece = this.pieces[index]
      const angle = Math.random() * Math.PI * 2
      const speed = 1.2 + Math.random() * 1.8
      piece.position.copy(origin)
      piece.velocity.set(Math.cos(angle) * speed, 3 + Math.random() * 2.4, Math.sin(angle) * speed)
      piece.spin.set(Math.random() * 9, Math.random() * 9, Math.random() * 9)
      piece.age = 0
      piece.alive = true
      this.mesh.setColorAt(index, colors[n % colors.length])
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
  }

  update(dt: number) {
    let changed = false
    for (let i = 0; i < MAX; i++) {
      const piece = this.pieces[i]
      if (!piece.alive) continue
      changed = true
      piece.age += dt
      if (piece.age > LIFE || piece.position.y < 0.02) {
        piece.alive = false
        this.dummy.scale.setScalar(0)
      } else {
        piece.velocity.y += GRAVITY * dt
        piece.velocity.multiplyScalar(1 - 1.6 * dt)
        piece.position.addScaledVector(piece.velocity, dt)
        this.dummy.position.copy(piece.position)
        this.dummy.rotation.set(
          piece.spin.x * piece.age,
          piece.spin.y * piece.age,
          piece.spin.z * piece.age,
        )
        this.dummy.scale.setScalar(1)
      }
      this.dummy.updateMatrix()
      this.mesh.setMatrixAt(i, this.dummy.matrix)
    }
    if (changed) this.mesh.instanceMatrix.needsUpdate = true
  }

  dispose() {
    this.mesh.geometry.dispose()
    ;(this.mesh.material as MeshBasicMaterial).dispose()
    this.mesh.dispose()
  }
}
